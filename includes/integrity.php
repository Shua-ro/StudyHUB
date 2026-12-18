<?php
// ---------- referential integrity for user-owned data ----------
// tasks, schedules, notes and the two preference tables belong to one user, so the database
// itself now refuses rows for a user that doesn't exist and removes them when the user is deleted.
// db/migrate_integrity.sql does the same for a manual import. runs once, then remembers it in app_settings.
//
// audit_log is left alone on purpose: user_id is NOT NULL (a log line always names who did it) and
// the history has to outlive the account, so it can't cascade, and it can't be SET NULL either.

require_once __DIR__ . '/db.php';

const INTEGRITY_SCHEMA_VERSION = '1';

// table => constraint name. all of them: user_id -> users.id ON DELETE CASCADE
const INTEGRITY_USER_FKS = [
    'tasks'                     => 'fk_tasks_user',
    'notes'                     => 'fk_notes_user',
    'schedules'                 => 'fk_schedules_user',
    'user_preferences'          => 'fk_userprefs_user',
    'user_pomodoro_preferences' => 'fk_pomodoroprefs_user',
];

function ensure_integrity_schema($conn): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;

    try {
        $row = mysqli_fetch_row(mysqli_query($conn,
            "SELECT setting_value FROM app_settings WHERE setting_key = 'schema_integrity'"));
        if ($row && $row[0] === INTEGRITY_SCHEMA_VERSION) {
            return;
        }

        foreach (INTEGRITY_USER_FKS as $table => $constraint) {
            $has = mysqli_query($conn, "SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
                 WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = '$table'
                   AND CONSTRAINT_NAME = '$constraint' AND CONSTRAINT_TYPE = 'FOREIGN KEY'");
            if (mysqli_num_rows($has) > 0) {
                continue;
            }
            // rows whose user is gone would block the constraint (task_history goes with its tasks)
            mysqli_query($conn, "DELETE t FROM `$table` t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL");
            mysqli_query($conn, "ALTER TABLE `$table` ADD CONSTRAINT `$constraint`
                 FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE");
        }

        mysqli_query($conn,
            "INSERT INTO app_settings (setting_key, setting_value) VALUES ('schema_integrity', '" . INTEGRITY_SCHEMA_VERSION . "')
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)");
    } catch (Throwable $e) {
        // never stop a sign-in because a maintenance step failed; it is tried again next request
        error_log('ensure_integrity_schema: ' . $e->getMessage());
    }
}
