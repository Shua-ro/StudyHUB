<?php
// file attachments for classroom task submissions (several per submission), and the files a
// teacher attaches to the task itself (instructions, worksheets, slides).
// rows live in classroom_submission_files / classroom_task_files, the files in uploads/submissions/
// under random names (the folder is blocked by .htaccess) and are only served through
// api/submission_file.php, which checks who is asking

const SUBMISSION_MAX_BYTES = 10 * 1024 * 1024; // per file, 10 MB
const SUBMISSION_MAX_FILES = 10;               // per submission

// code a web server would run if it found it by URL. these are stored with .txt added, so a host that
// ignores uploads/.htaccess still can't run them. the student sees (and downloads) the name they sent
const SUBMISSION_UNSAFE_STORED_EXT = ['php', 'phtml', 'phar', 'pht'];

const SUBMISSION_ALLOWED_EXT = [
    'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'odt', 'ods', 'odp', 'rtf',
    'txt', 'md', 'csv',
    'png', 'jpg', 'jpeg', 'gif', 'webp',
    'zip', 'rar', '7z',
    'py', 'java', 'c', 'cpp', 'h', 'cs', 'js', 'ts', 'html', 'css', 'php', 'sql', 'json',
];

function submission_upload_dir()
{
    $dir = __DIR__ . '/../uploads/submissions';
    if (!is_dir($dir)) {
        mkdir($dir, 0775, true);
    }
    return $dir;
}

// older databases were created before attachments existed, so create the table once.
// an earlier version kept a single file in columns on classroom_submissions: move those over
function ensure_submission_files_table($conn)
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;

    mysqli_query(
        $conn,
        'CREATE TABLE IF NOT EXISTS classroom_submission_files (
           id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
           submission_id BIGINT UNSIGNED NOT NULL,
           file_path     VARCHAR(255)    NOT NULL,
           file_name     VARCHAR(255)    NOT NULL,
           file_size     INT UNSIGNED    NOT NULL DEFAULT 0,
           uploaded_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
           PRIMARY KEY (id),
           KEY idx_subfile_submission (submission_id),
           CONSTRAINT fk_subfile_submission FOREIGN KEY (submission_id)
             REFERENCES classroom_submissions (id) ON DELETE CASCADE
         ) ENGINE=InnoDB'
    );

    $res = mysqli_query($conn, "SHOW COLUMNS FROM classroom_submissions LIKE 'file_path'");
    $hasOldColumns = $res && mysqli_num_rows($res) > 0;
    if ($res instanceof mysqli_result) {
        mysqli_free_result($res);
    }
    if ($hasOldColumns) {
        mysqli_query(
            $conn,
            'INSERT INTO classroom_submission_files (submission_id, file_path, file_name, file_size)
             SELECT id, file_path, COALESCE(file_name, file_path), COALESCE(file_size, 0)
             FROM classroom_submissions WHERE file_path IS NOT NULL'
        );
        mysqli_query(
            $conn,
            'ALTER TABLE classroom_submissions DROP COLUMN file_path, DROP COLUMN file_name, DROP COLUMN file_size'
        );
    }
}

// files a teacher attached to a classroom task (older databases don't have the table yet)
function ensure_task_files_table($conn)
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    mysqli_query(
        $conn,
        'CREATE TABLE IF NOT EXISTS classroom_task_files (
           id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
           task_id     BIGINT UNSIGNED NOT NULL,
           file_path   VARCHAR(255)    NOT NULL,
           file_name   VARCHAR(255)    NOT NULL,
           file_size   INT UNSIGNED    NOT NULL DEFAULT 0,
           uploaded_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
           PRIMARY KEY (id),
           KEY idx_taskfile_task (task_id),
           CONSTRAINT fk_taskfile_task FOREIGN KEY (task_id)
             REFERENCES classroom_tasks (id) ON DELETE CASCADE
         ) ENGINE=InnoDB'
    );
}

// file lists (id, file_name, file_size) keyed by classroom task id
function files_for_tasks($conn, array $taskIds)
{
    ensure_task_files_table($conn);
    $ids = array_values(array_unique(array_filter(array_map('intval', $taskIds))));
    if (!$ids) {
        return [];
    }
    $res = mysqli_query(
        $conn,
        'SELECT id, task_id, file_name, file_size FROM classroom_task_files
         WHERE task_id IN (' . implode(',', $ids) . ')
         ORDER BY id ASC'
    );
    $out = [];
    while ($res && ($row = mysqli_fetch_assoc($res))) {
        $out[(int) $row['task_id']][] = [
            'id'        => (int) $row['id'],
            'file_name' => $row['file_name'],
            'file_size' => (int) $row['file_size'],
        ];
    }
    return $out;
}

// $_FILES['files'] as sent by <input multiple> / FormData 'files[]', flattened to a list
function uploaded_files_list($field)
{
    if (!isset($_FILES[$field])) {
        return [];
    }
    $f = $_FILES[$field];
    if (!is_array($f['name'])) {
        $f = array_map(function ($v) { return [$v]; }, $f);
    }
    $list = [];
    foreach ($f['name'] as $i => $name) {
        if (($f['error'][$i] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) {
            continue;
        }
        $list[] = [
            'name'     => $name,
            'tmp_name' => $f['tmp_name'][$i] ?? '',
            'size'     => $f['size'][$i] ?? 0,
            'error'    => $f['error'][$i],
        ];
    }
    return $list;
}

// throws InvalidArgumentException with a user-facing message if the upload is not acceptable
function check_submission_upload(array $file)
{
    $label = '"' . basename(str_replace('\\', '/', (string) ($file['name'] ?? 'file'))) . '"';
    $err = $file['error'] ?? UPLOAD_ERR_NO_FILE;
    if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) {
        throw new InvalidArgumentException($label . ' is too big. The limit is 10 MB per file.');
    }
    if ($err !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'] ?? '')) {
        throw new InvalidArgumentException($label . ' did not upload correctly. Please try again.');
    }
    $size = (int) ($file['size'] ?? 0);
    if ($size <= 0) {
        throw new InvalidArgumentException($label . ' is empty.');
    }
    if ($size > SUBMISSION_MAX_BYTES) {
        throw new InvalidArgumentException($label . ' is too big. The limit is 10 MB per file.');
    }
    $ext = strtolower(pathinfo((string) $file['name'], PATHINFO_EXTENSION));
    if (!in_array($ext, SUBMISSION_ALLOWED_EXT, true)) {
        throw new InvalidArgumentException($label . ' is a file type that is not allowed. Try PDF, Word, PowerPoint, Excel, images, text/code or a ZIP.');
    }
}

// moves an already-checked upload into storage. returns [stored_name, original_name, size]
function store_submission_upload(array $file)
{
    $original = basename(str_replace('\\', '/', (string) ($file['name'] ?? 'file')));
    $original = preg_replace('/[\x00-\x1F\x7F]/u', '', $original);
    $original = mb_substr($original !== '' ? $original : 'file', 0, 200);
    $ext = strtolower(pathinfo($original, PATHINFO_EXTENSION));

    $stored = bin2hex(random_bytes(16)) . '.' . $ext;
    if (in_array($ext, SUBMISSION_UNSAFE_STORED_EXT, true)) {
        $stored .= '.txt';
    }
    if (!move_uploaded_file($file['tmp_name'], submission_upload_dir() . '/' . $stored)) {
        throw new RuntimeException('Could not save the uploaded file.');
    }
    return [$stored, $original, (int) $file['size']];
}

// extensions the in-page preview can show, by kind. keep in sync with PREVIEW_KINDS in js/classroom_tasks.js
const SUBMISSION_PREVIEW_IMAGE = ['png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
                                  'gif' => 'image/gif', 'webp' => 'image/webp'];
const SUBMISSION_PREVIEW_TEXT  = ['txt', 'md', 'csv', 'json', 'py', 'java', 'c', 'cpp', 'h', 'cs',
                                  'js', 'ts', 'html', 'css', 'php', 'sql'];

// Content-Type to show a stored file inline with, or null if it should only be downloaded.
// the extension comes from the stored name (which we generated), and the real contents have
// to agree, so a renamed file can't sneak through as an image or PDF
function submission_preview_type($path)
{
    $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
    $sniffed = function_exists('finfo_open')
        ? (string) finfo_file(finfo_open(FILEINFO_MIME_TYPE), $path)
        : '';

    if (isset(SUBMISSION_PREVIEW_IMAGE[$ext])) {
        $mime = SUBMISSION_PREVIEW_IMAGE[$ext];
        return $sniffed === $mime ? $mime : null;
    }
    if ($ext === 'pdf') {
        return $sniffed === 'application/pdf' ? 'application/pdf' : null;
    }
    if (in_array($ext, SUBMISSION_PREVIEW_TEXT, true)) {
        // code and html are shown as plain text, never run or rendered
        return 'text/plain; charset=utf-8';
    }
    return null;
}

function delete_submission_file($storedName)
{
    $storedName = basename((string) $storedName);
    if ($storedName === '') {
        return;
    }
    $path = submission_upload_dir() . '/' . $storedName;
    if (is_file($path)) {
        @unlink($path);
    }
}

// call before deleting rows that cascade to submission files or the teacher's task files, then
// pass the result to delete_submission_file() once the delete went through.
// $whereSql filters classroom_tasks ct / classrooms c, e.g. 'ct.id = ?'
function collect_submission_files($conn, $whereSql, $types, $params)
{
    ensure_submission_files_table($conn);
    ensure_task_files_table($conn);
    $stmt = mysqli_prepare(
        $conn,
        'SELECT f.file_path FROM classroom_submission_files f
         INNER JOIN classroom_submissions cs ON cs.id = f.submission_id
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         WHERE ' . $whereSql . '
         UNION ALL
         SELECT tf.file_path FROM classroom_task_files tf
         INNER JOIN classroom_tasks ct ON ct.id = tf.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         WHERE ' . $whereSql
    );
    // the filter appears twice, so its values do too
    $params = array_merge($params, $params);
    $types .= $types;
    mysqli_stmt_bind_param($stmt, $types, ...$params);
    mysqli_stmt_execute($stmt);
    $res = mysqli_stmt_get_result($stmt);
    $paths = [];
    while ($res && ($row = mysqli_fetch_assoc($res))) {
        $paths[] = $row['file_path'];
    }
    mysqli_stmt_close($stmt);
    return $paths;
}

// file lists (id, file_name, file_size) keyed by submission id
function files_for_submissions($conn, array $submissionIds)
{
    $ids = array_values(array_unique(array_filter(array_map('intval', $submissionIds))));
    if (!$ids) {
        return [];
    }
    $res = mysqli_query(
        $conn,
        'SELECT id, submission_id, file_name, file_size FROM classroom_submission_files
         WHERE submission_id IN (' . implode(',', $ids) . ')
         ORDER BY id ASC'
    );
    $out = [];
    while ($res && ($row = mysqli_fetch_assoc($res))) {
        $out[(int) $row['submission_id']][] = [
            'id'        => (int) $row['id'],
            'file_name' => $row['file_name'],
            'file_size' => (int) $row['file_size'],
        ];
    }
    return $out;
}
