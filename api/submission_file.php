<?php
// download a file attached to a classroom submission, or one a teacher attached to a task
//   GET ?id=<file id from classroom_submission_files>             download
//   GET ?task_file=<file id from classroom_task_files>            download
//   add &inline=1 to show it in the page, if it's previewable
// submission files: the student who submitted it, the class's teacher, admins
// task files: everyone in the class, the class's teacher, admins

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/submission_files.php';

function deny($code, $message)
{
    http_response_code($code);
    header('Content-Type: text/plain; charset=utf-8');
    echo $message;
    exit;
}

$user = current_user();
if (!$user) {
    deny(401, 'You are not logged in.');
}

$userId = (int) $user['id'];
$taskFileId = (int) ($_GET['task_file'] ?? 0);
$id = (int) ($_GET['id'] ?? 0);
if ($id <= 0 && $taskFileId <= 0) {
    deny(400, 'Invalid file ID.');
}

if ($taskFileId > 0) {
    ensure_task_files_table($conn);
    $stmt = mysqli_prepare(
        $conn,
        'SELECT f.file_path, f.file_name, c.teacher_id, u.role AS owner_role,
                EXISTS(SELECT 1 FROM classroom_members m WHERE m.classroom_id = c.id AND m.student_id = ?) AS is_member
         FROM classroom_task_files f
         INNER JOIN classroom_tasks ct ON ct.id = f.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         INNER JOIN users u ON u.id = c.teacher_id
         WHERE f.id = ?
         LIMIT 1'
    );
    mysqli_stmt_bind_param($stmt, 'ii', $userId, $taskFileId);
    mysqli_stmt_execute($stmt);
    $row = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));
    mysqli_stmt_close($stmt);

    $isAdmin = $row && permission_denied($user, 'content.view', ['id' => (int) $row['teacher_id'], 'role' => $row['owner_role']]) === null;
    if (!$row || !($isAdmin || (int) $row['is_member'] === 1 || (int) $row['teacher_id'] === $userId)) {
        deny(404, 'File not found.');
    }
    send_file($row);
}

ensure_submission_files_table($conn);

$stmt = mysqli_prepare(
    $conn,
    'SELECT cs.student_id, f.file_path, f.file_name, c.teacher_id, u.role AS owner_role
     FROM classroom_submission_files f
     INNER JOIN classroom_submissions cs ON cs.id = f.submission_id
     INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
     INNER JOIN classrooms c ON c.id = ct.classroom_id
     INNER JOIN users u ON u.id = cs.student_id
     WHERE f.id = ?
     LIMIT 1'
);
mysqli_stmt_bind_param($stmt, 'i', $id);
mysqli_stmt_execute($stmt);
$row = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));
mysqli_stmt_close($stmt);

// moderators: whatever the permission matrix allows (content.view, lower-ranked owners only)
$isAdmin = $row && permission_denied($user, 'content.view', ['id' => (int) $row['student_id'], 'role' => $row['owner_role']]) === null;

if (!$row || !($isAdmin ||(int) $row['student_id'] === $userId || (int) $row['teacher_id'] === $userId)) {
    deny(404, 'File not found.');
}
send_file($row);

// $row: file_path (stored name), file_name (what to call it)
function send_file(array $row)
{
    $path = submission_upload_dir() . '/' . basename($row['file_path']);
    if (!is_file($path)) {
        deny(404, 'The file is missing from the server.');
    }

    $name = $row['file_name'] ?: basename($path);
    $asciiName = preg_replace('/[^A-Za-z0-9._ -]/', '_', $name);
    $dispositionName = 'filename="' . $asciiName . '"; filename*=UTF-8\'\'' . rawurlencode($name);

    // ?inline=1 is for the in-page preview. only images, PDFs and plain text are shown inline,
    // and only when the file's real contents match its extension. everything else downloads
    $previewType = !empty($_GET['inline']) ? submission_preview_type($path) : null;

    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . filesize($path));

    if ($previewType) {
        header('Content-Type: ' . $previewType);
        header('Content-Disposition: inline; ' . $dispositionName);
        // file ids never change content (a new upload is a new id), so the browser may keep it briefly
        header('Cache-Control: private, max-age=600');
        if ($previewType !== 'application/pdf') {
            // nothing in an image or text file gets to run, even if opened in its own tab.
            // (left off PDFs: the browser's built-in viewer doesn't load under a sandbox)
            header("Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
        }
    } else {
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; ' . $dispositionName);
        header('Cache-Control: private, no-store');
    }
    readfile($path);
    exit;
}
