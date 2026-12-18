<?php
// full backup as one .zip, super admin only:
//   database.sql          whole db dump (restore with phpMyAdmin -> Import)
//   uploads/submissions/  files students attached to classroom work
//   uploads/avatars/      profile photos
//   uploads/.htaccess     keeps the folder private after a restore
//   README.txt            restore steps
// the db rows point at the uploaded files by name, so both halves are needed for a full restore.
// it has everything incl. password hashes, so every download gets logged.
// POST only so a link preview/prefetch can't trigger it

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/zip_writer.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    api_refuse(405, 'Use the Download button on the Settings page.', 'method');
}

$user = api_user();
$reason = permission_denied($user, 'backup.full');
if ($reason !== null) {
    log_security_event('PERMISSION_DENIED', $user['id'], null, "backup.full: $reason");
    api_refuse(403, $reason, 'forbidden');
}

@set_time_limit(0);

$database = mysqli_fetch_row(mysqli_query($conn, 'SELECT DATABASE()'))[0];
$tables = array_column(
    mysqli_fetch_all(mysqli_query($conn, "SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'"), MYSQLI_NUM),
    0
);

// ---------- database dump, built in a temp stream first ----------

$sql = fopen('php://temp/maxmemory:8388608', 'w+');
$quoteValue = function ($value) use ($conn) {
    return $value === null ? 'NULL' : "'" . mysqli_real_escape_string($conn, (string) $value) . "'";
};

fwrite($sql, "-- StudyHub full database backup\n");
fwrite($sql, "-- Database: $database\n");
fwrite($sql, '-- Created:  ' . date('Y-m-d H:i:s') . " by {$user['username']}\n");
fwrite($sql, "-- Contains password hashes and logs: keep this file private.\n");
fwrite($sql, "-- Restore: phpMyAdmin -> select the database -> Import this file. See README.txt for the uploads.\n\n");
fwrite($sql, "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n\n");

foreach ($tables as $table) {
    $safe = str_replace('`', '``', $table);
    $create = mysqli_fetch_row(mysqli_query($conn, "SHOW CREATE TABLE `$safe`"))[1];

    fwrite($sql, "-- ----------------------------------------\n-- Table `$safe`\n-- ----------------------------------------\n");
    fwrite($sql, "DROP TABLE IF EXISTS `$safe`;\n$create;\n\n");

    // 100 rows per INSERT
    $result = mysqli_query($conn, "SELECT * FROM `$safe`", MYSQLI_USE_RESULT);
    $columns = null;
    $batch = [];
    while ($row = mysqli_fetch_assoc($result)) {
        if ($columns === null) {
            $columns = '(`' . implode('`, `', array_map(fn ($c) => str_replace('`', '``', $c), array_keys($row))) . '`)';
        }
        $batch[] = '(' . implode(', ', array_map($quoteValue, array_values($row))) . ')';
        if (count($batch) === 100) {
            fwrite($sql, "INSERT INTO `$safe` $columns VALUES\n  " . implode(",\n  ", $batch) . ";\n");
            $batch = [];
        }
    }
    if ($batch) {
        fwrite($sql, "INSERT INTO `$safe` $columns VALUES\n  " . implode(",\n  ", $batch) . ";\n");
    }
    mysqli_free_result($result);
    fwrite($sql, "\n");
}
fwrite($sql, "SET FOREIGN_KEY_CHECKS = 1;\n-- End of backup\n");
rewind($sql);

// ---------- uploaded files ----------

$uploadsRoot = realpath(__DIR__ . '/../uploads');
$uploads = [];
if ($uploadsRoot !== false) {
    if (is_file("$uploadsRoot/.htaccess")) {
        $uploads['uploads/.htaccess'] = "$uploadsRoot/.htaccess";
    }
    foreach (['submissions', 'avatars'] as $dir) {
        foreach (glob("$uploadsRoot/$dir/*") ?: [] as $path) {
            if (is_file($path)) {
                $uploads["uploads/$dir/" . basename($path)] = $path;
            }
        }
    }
}
$fileCount = count($uploads) - (isset($uploads['uploads/.htaccess']) ? 1 : 0);

$readme = "StudyHub full backup\r\n"
    . 'Created ' . date('Y-m-d H:i:s') . " by {$user['username']}\r\n"
    . count($tables) . " tables, $fileCount uploaded files.\r\n"
    . "Contains password hashes, logs and students' work: keep it private.\r\n\r\n"
    . "To restore:\r\n"
    . "1. Unzip this file.\r\n"
    . "2. phpMyAdmin -> select the StudyHub database -> Import -> choose database.sql.\r\n"
    . "3. Copy the uploads folder into the StudyHub folder (next to index.php),\r\n"
    . "   replacing the existing one. Keep uploads/.htaccess: it stops the files\r\n"
    . "   being opened directly from the web.\r\n";

log_security_event('BACKUP_DOWNLOADED', $user['id'], null,
    'Full backup (' . count($tables) . " tables, $fileCount uploaded files)");
mysqli_query($conn, "INSERT INTO app_settings (setting_key, setting_value) VALUES ('last_backup_at', NOW()) ON DUPLICATE KEY UPDATE setting_value = NOW()");

// ---------- send ----------

while (ob_get_level()) {
    ob_end_clean();
}
$filename = 'studyhub-backup-' . date('Ymd-His') . '.zip';
header('Content-Type: application/zip');
header('Content-Disposition: attachment; filename="' . $filename . '"');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

$zip = new ZipWriter();
$zip->addFile('README.txt', $readme);
$zip->addFile('database.sql', stream_get_contents($sql));
fclose($sql);
foreach ($uploads as $name => $path) {
    $data = @file_get_contents($path);
    if ($data !== false) {
        $zip->addFile($name, $data, filemtime($path) ?: null);
    }
}
$zip->finish();
