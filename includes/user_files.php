<?php
// the files on disk that belong to a user: their profile photo, the files they turned in, and (for a
// teacher) the files in their classes. deleting the account removes the rows (cascade), so collect the
// file names first and delete the files once the delete went through.

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/avatars.php';
require_once __DIR__ . '/submission_files.php';

// ['avatar' => stored name or null, 'submissions' => [stored names]]
function collect_user_files($conn, int $userId): array
{
    $files = ['avatar' => get_avatar_path($conn, $userId), 'submissions' => []];

    ensure_submission_files_table($conn);
    $stmt = mysqli_prepare($conn,
        'SELECT f.file_path FROM classroom_submission_files f
         INNER JOIN classroom_submissions cs ON cs.id = f.submission_id
         WHERE cs.student_id = ?');
    mysqli_stmt_bind_param($stmt, 'i', $userId);
    mysqli_stmt_execute($stmt);
    $res = mysqli_stmt_get_result($stmt);
    while ($res && ($row = mysqli_fetch_assoc($res))) {
        $files['submissions'][] = $row['file_path'];
    }
    mysqli_stmt_close($stmt);

    // a teacher's classes go with them: task attachments and every student's files in those classes
    $files['submissions'] = array_values(array_unique(array_merge(
        $files['submissions'],
        collect_submission_files($conn, 'c.teacher_id = ?', 'i', [$userId])
    )));
    return $files;
}

function delete_user_files(array $files): void
{
    if (!empty($files['avatar'])) {
        delete_avatar_file($files['avatar']);
    }
    foreach ($files['submissions'] ?? [] as $stored) {
        delete_submission_file($stored);
    }
}
