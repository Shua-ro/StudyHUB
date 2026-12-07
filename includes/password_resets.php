<?php
// forgot-password requests. there's no email on a local XAMPP install, so instead of a reset link:
//   1. the user asks on the login page and gets a pickup code (only its hash is stored)
//   2. an admin who may reset that account checks it's really them and approves or declines
//   3. the user comes back with email + code and chooses a new password themselves
// the code is what stops someone asking in a classmate's name: approving only helps whoever holds it.
// asking again replaces the earlier request, so a lost code is never a dead end.
//
// statuses: pending -> approved -> used
//                   -> declined
//           pending/approved -> replaced (asked again) | expired (too old)

const RESET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I/L
const RESET_PICKUP_HOURS  = 24;   // how long an approved code works
const RESET_PENDING_DAYS  = 7;    // unanswered requests lapse after this

// older databases were created before this table existed
function ensure_reset_table($conn): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    mysqli_query($conn,
        "CREATE TABLE IF NOT EXISTS password_reset_requests (
           id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
           user_id        BIGINT UNSIGNED NOT NULL,
           code_hash      VARCHAR(255)    NOT NULL,
           note           VARCHAR(300)    NULL,
           status         ENUM('pending','approved','declined','used','replaced','expired') NOT NULL DEFAULT 'pending',
           replaces_id    BIGINT UNSIGNED NULL,
           ip             VARCHAR(45)     NULL,
           decided_by     BIGINT UNSIGNED NULL,
           decided_at     DATETIME        NULL,
           decline_reason VARCHAR(255)    NULL,
           expires_at     DATETIME        NULL,
           created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
           PRIMARY KEY (id),
           KEY idx_reset_user (user_id, status),
           KEY idx_reset_status (status, created_at),
           CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
           CONSTRAINT fk_reset_decider FOREIGN KEY (decided_by) REFERENCES users (id) ON DELETE SET NULL
         ) ENGINE=InnoDB");
}

// "K7QM-3XPD"
function new_reset_code(): string
{
    $code = '';
    for ($i = 0; $i < 8; $i++) {
        $code .= RESET_CODE_ALPHABET[random_int(0, strlen(RESET_CODE_ALPHABET) - 1)];
    }
    return substr($code, 0, 4) . '-' . substr($code, 4);
}

// people type codes however they like: "k7qm 3xpd" -> "K7QM-3XPD"
function normalize_reset_code(string $code): string
{
    $clean = preg_replace('/[^A-Z0-9]/', '', strtoupper($code));
    return strlen($clean) === 8 ? substr($clean, 0, 4) . '-' . substr($clean, 4) : '';
}

// lapse old requests. cheap enough to run before every read
function expire_reset_requests($conn): void
{
    ensure_reset_table($conn);
    $days = (int) RESET_PENDING_DAYS;
    mysqli_query($conn,
        "UPDATE password_reset_requests SET status = 'expired'
         WHERE (status = 'pending' AND created_at < NOW() - INTERVAL $days DAY)
            OR (status = 'approved' AND expires_at < NOW())");
}

// the request this email + code belong to, or null. checks the newest few so an
// old code still gets a useful answer ("replaced", "expired") instead of "not found"
function find_reset_request($conn, string $email, string $code): ?array
{
    $code = normalize_reset_code($code);
    if ($code === '') {
        return null;
    }
    expire_reset_requests($conn);
    $stmt = mysqli_prepare($conn,
        'SELECT r.*, u.display_name, u.status AS account_status
         FROM password_reset_requests r JOIN users u ON u.id = r.user_id
         WHERE u.username = ? ORDER BY r.id DESC LIMIT 5');
    mysqli_stmt_bind_param($stmt, 's', $email);
    mysqli_stmt_execute($stmt);
    foreach (mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC) as $row) {
        if (password_verify($code, $row['code_hash'])) {
            return $row;
        }
    }
    return null;
}

// throttle on the login_attempts table (same one login uses), keyed by a prefix
function reset_attempts($conn, string $identifier, int $windowSeconds): int
{
    $stmt = mysqli_prepare($conn,
        "SELECT COUNT(*) FROM login_attempts
         WHERE identifier = ? AND attempted_at > DATE_SUB(NOW(), INTERVAL $windowSeconds SECOND)");
    mysqli_stmt_bind_param($stmt, 's', $identifier);
    mysqli_stmt_execute($stmt);
    return (int) mysqli_fetch_row(mysqli_stmt_get_result($stmt))[0];
}

function record_reset_attempt($conn, string $identifier): void
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    $stmt = mysqli_prepare($conn, 'INSERT INTO login_attempts (identifier, ip) VALUES (?, ?)');
    mysqli_stmt_bind_param($stmt, 'ss', $identifier, $ip);
    mysqli_stmt_execute($stmt);
}
