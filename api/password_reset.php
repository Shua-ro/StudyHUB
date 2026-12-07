<?php
// forgot password, used from the login page (nobody is signed in here). how it fits together:
// includes/password_resets.php. three actions:
//   request   email (+ note)            -> always "sent" + a pickup code, even for unknown emails,
//                                         so this can't be used to find out who has an account
//   check     email + code              -> pending | approved | declined | used | replaced | expired
//   complete  email + code + password   -> sets the new password (approved requests only)

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/notifications.php';
require __DIR__ . '/../includes/password_resets.php';

header('Content-Type: application/json; charset=utf-8');

const RESET_REQUESTS_PER_EMAIL = 3;    // per hour
const RESET_REQUESTS_PER_IP    = 10;   // per hour
const RESET_WRONG_CODES        = 5;    // per 15 min, per email

function reply($data, $code = 200)
{
    http_response_code($code);
    echo json_encode($data);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    reply(['error' => 'Use POST.'], 405);
}

$in     = json_decode(file_get_contents('php://input'), true) ?: [];
$action = (string) ($in['action'] ?? '');
$email  = strtolower(trim((string) ($in['email'] ?? '')));
$ip     = $_SERVER['REMOTE_ADDR'] ?? '';

if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 190) {
    reply(['error' => 'Enter the email you sign in with.', 'field' => 'email'], 422);
}

try {
    ensure_reset_table($conn);

    if ($action === 'request') {
        if (reset_attempts($conn, "reset:$email", 3600) >= RESET_REQUESTS_PER_EMAIL
            || reset_attempts($conn, "reset-ip:$ip", 3600) >= RESET_REQUESTS_PER_IP) {
            reply(['error' => 'Too many requests. Please wait an hour and try again.'], 429);
        }
        record_reset_attempt($conn, "reset:$email");
        record_reset_attempt($conn, "reset-ip:$ip");

        $note = trim((string) ($in['note'] ?? ''));
        $note = $note === '' ? null : mb_substr($note, 0, 300);
        $code = new_reset_code();

        $stmt = mysqli_prepare($conn, 'SELECT id, display_name, role, status FROM users WHERE username = ?');
        mysqli_stmt_bind_param($stmt, 's', $email);
        mysqli_stmt_execute($stmt);
        $account = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));

        // only active accounts that someone is allowed to reset (a super admin has nobody above them)
        $approvers = $account && $account['status'] === 'active'
            ? users_allowed_to($conn, 'user.reset_password', $account['role'])
            : [];

        if ($approvers) {
            $userId = (int) $account['id'];
            expire_reset_requests($conn);

            mysqli_begin_transaction($conn);
            // asking again replaces whatever was still open, and its code stops working
            $stmt = mysqli_prepare($conn,
                "SELECT id FROM password_reset_requests
                 WHERE user_id = ? AND status IN ('pending','approved') ORDER BY id DESC");
            mysqli_stmt_bind_param($stmt, 'i', $userId);
            mysqli_stmt_execute($stmt);
            $open = array_map('intval', array_column(mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_NUM), 0));
            if ($open) {
                mysqli_query($conn, "UPDATE password_reset_requests SET status = 'replaced'
                                     WHERE id IN (" . implode(',', $open) . ')');
            }
            $replaces = $open[0] ?? null;
            $hash = password_hash($code, PASSWORD_DEFAULT);
            $stmt = mysqli_prepare($conn,
                'INSERT INTO password_reset_requests (user_id, code_hash, note, replaces_id, ip) VALUES (?, ?, ?, ?, ?)');
            mysqli_stmt_bind_param($stmt, 'issis', $userId, $hash, $note, $replaces, $ip);
            mysqli_stmt_execute($stmt);
            $requestId = (int) mysqli_insert_id($conn);
            mysqli_commit($conn);

            log_security_event('RESET_REQUESTED', null, $userId,
                "Asked for a password reset (request #$requestId" . ($replaces ? ", replaces #$replaces" : '') . ')');
            foreach ($open as $oldId) {
                resolve_notifications($conn, 'reset_requested', 'reset', "RESET-$oldId");
            }
            notify_users($conn, $approvers, 'reset_requested',
                "{$account['display_name']} forgot their password",
                $note !== null ? "\"$note\"" : "Check it's really them, then approve on the Users page.",
                'users', null, 'reset', "RESET-$requestId");
        } else {
            // same answer as a real request, the code just never matches anything
            log_security_event('RESET_REQUESTED', null, $account ? (int) $account['id'] : null,
                $account ? 'Reset asked for a ' . role_label($account['role']) . " account ({$account['status']}), ignored"
                         : "Reset asked for unknown email $email, ignored");
        }

        reply([
            'ok'      => true,
            'code'    => $code,
            'message' => 'Request sent. An administrator will check it.',
        ]);
    }

    if ($action === 'check' || $action === 'complete') {
        if (reset_attempts($conn, "pickup:$email", 900) >= RESET_WRONG_CODES) {
            reply(['error' => 'Too many wrong codes. Please try again in 15 minutes.'], 429);
        }
        $request = find_reset_request($conn, $email, (string) ($in['code'] ?? ''));
        if (!$request) {
            record_reset_attempt($conn, "pickup:$email");
            reply(['error' => "That email and code don't match a request. Check both, or ask again for a new code.",
                   'field' => 'code'], 404);
        }

        $state = $request['status'];
        if ($state === 'approved' && $request['account_status'] !== 'active') {
            $state = 'blocked';   // suspended/banned since asking
        }

        if ($action === 'check' || $state !== 'approved') {
            reply([
                'ok'          => true,
                'state'       => $state,
                'requestedAt' => $request['created_at'],
                'expiresAt'   => $request['expires_at'],
                'reason'      => $state === 'declined' ? $request['decline_reason'] : null,
            ]);
        }

        // complete
        $password = (string) ($in['password'] ?? '');
        if (strlen($password) < 8) {
            reply(['error' => 'Your new password must be at least 8 characters.', 'field' => 'password'], 422);
        }
        $userId    = (int) $request['user_id'];
        $requestId = (int) $request['id'];
        $hash      = password_hash($password, PASSWORD_DEFAULT);

        mysqli_begin_transaction($conn);
        // must_change_password off: they just chose it. session_version up: signs out anyone still in
        $stmt = mysqli_prepare($conn,
            'UPDATE users SET password_hash = ?, must_change_password = 0, session_version = session_version + 1 WHERE id = ?');
        mysqli_stmt_bind_param($stmt, 'si', $hash, $userId);
        mysqli_stmt_execute($stmt);
        $stmt = mysqli_prepare($conn,
            "UPDATE password_reset_requests SET status = 'used' WHERE id = ? AND status = 'approved'");
        mysqli_stmt_bind_param($stmt, 'i', $requestId);
        mysqli_stmt_execute($stmt);
        // a forgotten password probably came with a few lockouts, clear them
        $stmt = mysqli_prepare($conn, 'DELETE FROM login_attempts WHERE identifier IN (?, ?)');
        $pickupKey = "pickup:$email";
        mysqli_stmt_bind_param($stmt, 'ss', $email, $pickupKey);
        mysqli_stmt_execute($stmt);
        mysqli_commit($conn);

        log_security_event('RESET_COMPLETED', $userId, $userId, "New password set with pickup code (request #$requestId)");
        reply(['ok' => true, 'message' => 'Password changed. Log in with your new password.']);
    }

    reply(['error' => 'Unknown action.'], 400);
} catch (mysqli_sql_exception $e) {
    reply(['error' => 'Database error. Did you import db/studyhub.sql (or run the db/migrate_*.sql files on an older database)?'], 500);
}
