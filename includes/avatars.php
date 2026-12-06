<?php
// profile photos. the browser crops + resizes to a square before upload (GD is off on XAMPP),
// the server only accepts a real, square, small JPEG/PNG/WebP. files live in uploads/avatars/
// (blocked by .htaccess) and are served by api/avatar.php to signed-in users

const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_MIN_SIDE  = 128;
const AVATAR_MAX_SIDE  = 1024;
const AVATAR_TYPES     = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];

function avatar_dir()
{
    $dir = __DIR__ . '/../uploads/avatars';
    if (!is_dir($dir)) {
        mkdir($dir, 0775, true);
    }
    return $dir;
}

// older databases were created before photos existed
function ensure_avatar_column($conn)
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    $res = mysqli_query($conn, "SHOW COLUMNS FROM users LIKE 'avatar_path'");
    $exists = $res && mysqli_num_rows($res) > 0;
    if ($res instanceof mysqli_result) {
        mysqli_free_result($res);
    }
    if (!$exists) {
        mysqli_query($conn, 'ALTER TABLE users ADD COLUMN avatar_path VARCHAR(64) DEFAULT NULL');
    }
}

// URL for a user's photo, or null. the stored name changes on every upload, so it doubles
// as a cache buster and the browser can keep the image
function avatar_url($userId, $avatarPath)
{
    if (!$avatarPath) {
        return null;
    }
    return 'api/avatar.php?id=' . (int) $userId . '&v=' . rawurlencode(substr(basename($avatarPath), 0, 12));
}

function get_avatar_path($conn, $userId)
{
    ensure_avatar_column($conn);
    $stmt = mysqli_prepare($conn, 'SELECT avatar_path FROM users WHERE id = ?');
    $id = (int) $userId;
    mysqli_stmt_bind_param($stmt, 'i', $id);
    mysqli_stmt_execute($stmt);
    $row = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));
    mysqli_stmt_close($stmt);
    return $row['avatar_path'] ?? null;
}

function delete_avatar_file($storedName)
{
    $storedName = basename((string) $storedName);
    if ($storedName !== '' && is_file(avatar_dir() . '/' . $storedName)) {
        @unlink(avatar_dir() . '/' . $storedName);
    }
}

// checks one $_FILES entry. returns [tmp_path, extension] or throws with a user-facing message
function check_avatar_upload(array $file)
{
    $err = $file['error'] ?? UPLOAD_ERR_NO_FILE;
    if ($err === UPLOAD_ERR_NO_FILE) {
        throw new InvalidArgumentException('Choose a photo first.');
    }
    if ($err !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'] ?? '')) {
        throw new InvalidArgumentException('The photo did not upload correctly. Try again.');
    }
    if ((int) $file['size'] <= 0 || (int) $file['size'] > AVATAR_MAX_BYTES) {
        throw new InvalidArgumentException('That photo is too big. Try a smaller one.');
    }

    $mime = function_exists('finfo_open')
        ? (string) finfo_file(finfo_open(FILEINFO_MIME_TYPE), $file['tmp_name'])
        : '';
    if (!isset(AVATAR_TYPES[$mime])) {
        throw new InvalidArgumentException('Use a JPG, PNG or WebP photo.');
    }

    // getimagesize is part of core PHP, no GD needed
    $info = @getimagesize($file['tmp_name']);
    if (!$info || $info[0] !== $info[1] || $info[0] < AVATAR_MIN_SIDE || $info[0] > AVATAR_MAX_SIDE) {
        throw new InvalidArgumentException('The photo has to be a square between ' . AVATAR_MIN_SIDE . ' and ' . AVATAR_MAX_SIDE . ' pixels.');
    }

    return [$file['tmp_name'], AVATAR_TYPES[$mime]];
}
