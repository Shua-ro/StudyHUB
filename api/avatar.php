<?php
// profile photos
//   GET  ?id=<user id>                     the photo (any signed-in user can see profile photos)
//   POST multipart action=upload, photo    replace your own photo (already cropped to a square)
//   POST action=remove                     go back to initials

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/avatars.php';

function reply_json($data, $code = 200)
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data);
    exit;
}

$user = current_user();
if (!$user) {
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        http_response_code(401);
        exit;
    }
    reply_json(['ok' => false, 'message' => 'You are not logged in.'], 401);
}
ensure_avatar_column($conn);
$userId = (int) $user['id'];

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $path = get_avatar_path($conn, (int) ($_GET['id'] ?? 0));
    $full = $path ? avatar_dir() . '/' . basename($path) : '';
    if (!$full || !is_file($full)) {
        http_response_code(404);
        exit;
    }
    $mime = array_search(strtolower(pathinfo($full, PATHINFO_EXTENSION)), AVATAR_TYPES, true) ?: 'application/octet-stream';
    header('Content-Type: ' . $mime);
    header('Content-Length: ' . filesize($full));
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; sandbox");
    // the URL has ?v=<stored name>, which changes on every upload
    header('Cache-Control: private, max-age=86400');
    readfile($full);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    reply_json(['ok' => false, 'message' => 'Method not allowed.'], 405);
}

// a body bigger than post_max_size arrives empty
if (empty($_POST) && empty($_FILES) && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
    reply_json(['ok' => false, 'message' => 'That photo is too big. Try a smaller one.'], 413);
}

$action = (string) ($_POST['action'] ?? '');
$oldPath = get_avatar_path($conn, $userId);

if ($action === 'upload') {
    try {
        [$tmp, $ext] = check_avatar_upload($_FILES['photo'] ?? []);
    } catch (InvalidArgumentException $e) {
        reply_json(['ok' => false, 'message' => $e->getMessage()], 400);
    }

    $stored = bin2hex(random_bytes(12)) . '.' . $ext;
    if (!move_uploaded_file($tmp, avatar_dir() . '/' . $stored)) {
        reply_json(['ok' => false, 'message' => 'Could not save the photo. Try again.'], 500);
    }

    $stmt = mysqli_prepare($conn, 'UPDATE users SET avatar_path = ? WHERE id = ?');
    mysqli_stmt_bind_param($stmt, 'si', $stored, $userId);
    if (!mysqli_stmt_execute($stmt)) {
        delete_avatar_file($stored);
        reply_json(['ok' => false, 'message' => 'Could not save the photo. Try again.'], 500);
    }
    if ($oldPath) {
        delete_avatar_file($oldPath);
    }
    log_security_event('PHOTO_CHANGED', $userId, $userId, 'Updated profile photo');
    reply_json(['ok' => true, 'message' => 'Photo updated', 'avatarUrl' => avatar_url($userId, $stored)]);
}

if ($action === 'remove') {
    if (!$oldPath) {
        reply_json(['ok' => true, 'message' => 'No photo to remove', 'avatarUrl' => null]);
    }
    $stmt = mysqli_prepare($conn, 'UPDATE users SET avatar_path = NULL WHERE id = ?');
    mysqli_stmt_bind_param($stmt, 'i', $userId);
    mysqli_stmt_execute($stmt);
    delete_avatar_file($oldPath);
    log_security_event('PHOTO_REMOVED', $userId, $userId, 'Removed profile photo');
    reply_json(['ok' => true, 'message' => 'Photo removed', 'avatarUrl' => null]);
}

reply_json(['ok' => false, 'message' => 'Unknown action.'], 400);
