<?php
// the signed-in user's own notifications (nobody can read or change anyone else's)
//   GET  ?count=1                         just the unread count (the bell polls this)
//   GET  ?page=N                          newest first, NOTIFICATIONS_PAGE_SIZE per page
//   POST {action: 'read', id}             mark one as read
//   POST {action: 'read_all'}             mark every one as read
// notifications are created by the other APIs through includes/notifications.php
ob_start();
ini_set('display_errors', '0');

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/avatars.php';
require __DIR__ . '/../includes/notifications.php';
require_once __DIR__ . '/../includes/deadline_sweep.php';   // close deadlines that just passed

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function reply($data, $code = 200)
{
    if (ob_get_length()) {
        ob_clean();
    }
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function unread_count($conn, int $userId): int
{
    $stmt = mysqli_prepare($conn, 'SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL');
    mysqli_stmt_bind_param($stmt, 'i', $userId);
    mysqli_stmt_execute($stmt);
    return (int) mysqli_fetch_row(mysqli_stmt_get_result($stmt))[0];
}

try {
    $user = api_user();
    maybe_run_deadline_sweep($conn);
    $userId = (int) $user['id'];
    ensure_notifications_table($conn);
    ensure_avatar_column($conn);

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        if (!empty($_GET['count'])) {
            reply(['ok' => true, 'unread' => unread_count($conn, $userId)]);
        }

        // keep the table small: old read notifications go
        $stmt = mysqli_prepare($conn,
            'DELETE FROM notifications WHERE user_id = ? AND read_at IS NOT NULL
             AND created_at < DATE_SUB(NOW(), INTERVAL ' . NOTIFICATIONS_KEEP_DAYS . ' DAY)');
        mysqli_stmt_bind_param($stmt, 'i', $userId);
        mysqli_stmt_execute($stmt);

        $stmt = mysqli_prepare($conn, 'SELECT COUNT(*) FROM notifications WHERE user_id = ?');
        mysqli_stmt_bind_param($stmt, 'i', $userId);
        mysqli_stmt_execute($stmt);
        $total = (int) mysqli_fetch_row(mysqli_stmt_get_result($stmt))[0];
        $pages = max(1, (int) ceil($total / NOTIFICATIONS_PAGE_SIZE));
        $page = min($pages, max(1, (int) ($_GET['page'] ?? 1)));
        $offset = ($page - 1) * NOTIFICATIONS_PAGE_SIZE;

        $stmt = mysqli_prepare($conn,
            'SELECT n.id, n.type, n.title, n.body, n.link, n.read_at, n.created_at,
                    a.id AS actor_id, a.display_name AS actor_name, a.avatar_path AS actor_avatar
             FROM notifications n LEFT JOIN users a ON a.id = n.actor_id
             WHERE n.user_id = ?
             ORDER BY n.read_at IS NULL DESC, n.created_at DESC, n.id DESC
             LIMIT ' . NOTIFICATIONS_PAGE_SIZE . " OFFSET $offset");
        mysqli_stmt_bind_param($stmt, 'i', $userId);
        mysqli_stmt_execute($stmt);
        $rows = mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);

        reply([
            'ok'     => true,
            'unread' => unread_count($conn, $userId),
            'page'   => $page,
            'pages'  => $pages,
            'total'  => $total,
            'items'  => array_map(fn ($r) => [
                'id'        => (int) $r['id'],
                'type'      => $r['type'],
                'title'     => $r['title'],
                'body'      => $r['body'],
                'link'      => $r['link'],
                'read'      => $r['read_at'] !== null,
                'createdAt' => $r['created_at'],
                // admins acting as moderators stay anonymous, like in the audit trail
                'actor'     => $r['actor_id'] === null || $r['type'] === 'content_removed' ? null : [
                    'name'      => $r['actor_name'],
                    'avatarUrl' => avatar_url($r['actor_id'], $r['actor_avatar']),
                ],
            ], $rows),
        ]);
    }

    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $in = json_decode(file_get_contents('php://input'), true);
        $action = is_array($in) ? (string) ($in['action'] ?? '') : '';

        if ($action === 'read') {
            $id = (int) ($in['id'] ?? 0);
            // user_id in the WHERE: you can only touch your own
            $stmt = mysqli_prepare($conn,
                'UPDATE notifications SET read_at = NOW() WHERE id = ? AND user_id = ? AND read_at IS NULL');
            mysqli_stmt_bind_param($stmt, 'ii', $id, $userId);
            mysqli_stmt_execute($stmt);
            reply(['ok' => true, 'unread' => unread_count($conn, $userId)]);
        }

        if ($action === 'read_all') {
            $stmt = mysqli_prepare($conn, 'UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL');
            mysqli_stmt_bind_param($stmt, 'i', $userId);
            mysqli_stmt_execute($stmt);
            reply(['ok' => true, 'unread' => 0]);
        }

        reply(['ok' => false, 'message' => 'Unknown action.'], 400);
    }

    reply(['ok' => false, 'message' => 'Method not allowed.'], 405);
} catch (Throwable $e) {
    error_log('api/notifications.php error: ' . $e->getMessage());
    reply(['ok' => false, 'message' => 'Something went wrong. Try again.'], 500);
}
