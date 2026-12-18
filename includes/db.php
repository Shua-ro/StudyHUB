<?php
// mysqli connection. require this and use $conn

$config = require __DIR__ . '/config.php';

try {
    $conn = mysqli_connect(
        $config['host'],
        $config['user'],
        $config['pass'],
        $config['name'],
        $config['port']
    );
    mysqli_set_charset($conn, $config['charset']);
} catch (Exception $e) {
    die('Cannot connect to the database. Is MySQL running? Check includes/config.php.');
}

// PHP's clock follows the database's. the app dates everything with NOW(), so backups, the
// assistant and every date() call have to read the same time. (php.ini may say another zone.)
if (!function_exists('sync_php_timezone')) {
function sync_php_timezone($conn): void
{
    $minutes = (int) mysqli_fetch_row(mysqli_query($conn, 'SELECT TIMESTAMPDIFF(MINUTE, UTC_TIMESTAMP(), NOW())'))[0];
    if ($minutes % 60 === 0) {
        // Etc/GMT-8 is UTC+8 (the sign is reversed in these names)
        $zone = $minutes === 0 ? 'UTC' : 'Etc/GMT' . ($minutes > 0 ? '-' : '+') . abs(intdiv($minutes, 60));
    } else {
        $zone = timezone_name_from_abbr('', $minutes * 60, 0);
    }
    if ($zone) {
        @date_default_timezone_set($zone);
    }
}
}   // function_exists: two api files load this file with plain require

sync_php_timezone($conn);
