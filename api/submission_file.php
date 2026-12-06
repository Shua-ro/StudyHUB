<?php
// download a file attached to a classroom submission
//   GET ?id=<file id from classroom_submission_files>
// allowed: the student who submitted it, the class's teacher, admins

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

$id = (int) ($_GET['id'] ?? 0);
if ($id <= 0) {
    deny(400, 'Invalid file ID.');
}

ensure_submission_files_table($conn);

$stmt = mysqli_prepare(
    $conn,
    'SELECT cs.student_id, f.file_path, f.file_name, c.teacher_id
     FROM classroom_submission_files f
     INNER JOIN classroom_submissions cs ON cs.id = f.submission_id
     INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
     INNER JOIN classrooms c ON c.id = ct.classroom_id
     WHERE f.id = ?
     LIMIT 1'
);
mysqli_stmt_bind_param($stmt, 'i', $id);
mysqli_stmt_execute($stmt);
$row = mysqli_fetch_assoc(mysqli_stmt_get_result($stmt));
mysqli_stmt_close($stmt);

$userId  = (int) $user['id'];
$isAdmin = in_array($user['role'] ?? '', ['admin', 'super_admin'], true);

if (!$row || !($isAdmin || (int) $row['student_id'] === $userId || (int) $row['teacher_id'] === $userId)) {
    deny(404, 'File not found.');
}
$path = submission_upload_dir() . '/' . basename($row['file_path']);
if (!is_file($path)) {
    deny(404, 'The file is missing from the server.');
}

// always a download, never rendered in the page
$name = $row['file_name'] ?: basename($path);
$asciiName = preg_replace('/[^A-Za-z0-9._ -]/', '_', $name);
header('Content-Type: application/octet-stream');
header('X-Content-Type-Options: nosniff');
header('Content-Disposition: attachment; filename="' . $asciiName . '"; filename*=UTF-8\'\'' . rawurlencode($name));
header('Content-Length: ' . filesize($path));
header('Cache-Control: private, no-store');
readfile($path);
