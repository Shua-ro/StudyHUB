-- StudyHub: foreign keys from user-owned tables to users (ON DELETE CASCADE).
-- The app applies this by itself on first use (ensure_integrity_schema() in includes/integrity.php).
-- This file is the same change for a manual import in phpMyAdmin. Run it once, on MariaDB (XAMPP).
-- Deleting a user now removes their tasks (and task history), notes, schedules and preferences in the database itself.
-- audit_log is left out on purpose: user_id is NOT NULL and the history has to outlive the account.
USE studyhub;

-- 1. rows that point at a user who no longer exists would block the constraints
DELETE t FROM tasks t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL;
DELETE t FROM notes t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL;
DELETE t FROM schedules t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL;
DELETE t FROM user_preferences t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL;
DELETE t FROM user_pomodoro_preferences t LEFT JOIN users u ON u.id = t.user_id WHERE u.id IS NULL;

-- 2. the constraints. MariaDB has no ADD CONSTRAINT IF NOT EXISTS: if one of these fails with
-- 'Duplicate key on write or constraint already exists', that constraint is already there.
ALTER TABLE tasks
  ADD CONSTRAINT fk_tasks_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE notes
  ADD CONSTRAINT fk_notes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE schedules
  ADD CONSTRAINT fk_schedules_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE user_preferences
  ADD CONSTRAINT fk_userprefs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE user_pomodoro_preferences
  ADD CONSTRAINT fk_pomodoroprefs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

-- 3. remember that it is done, so the app skips it
INSERT INTO app_settings (setting_key, setting_value) VALUES ('schema_integrity', '1')
  ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);
