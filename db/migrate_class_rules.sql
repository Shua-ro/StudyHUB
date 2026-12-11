-- StudyHub v2: class assignment rules (deadlines with a time, late policy, Missing, standing).
-- The app applies this by itself on first use (ensure_class_rules_schema() in includes/class_work.php).
-- This file is the same change for a manual import in phpMyAdmin. Run it once, on MariaDB (XAMPP).
USE studyhub;

ALTER TABLE classroom_tasks
  ADD COLUMN IF NOT EXISTS due_at           DATETIME NULL AFTER due_date,
  ADD COLUMN IF NOT EXISTS late_policy      ENUM('accept','penalty','reject') NOT NULL DEFAULT 'penalty' AFTER due_at,
  ADD COLUMN IF NOT EXISTS late_penalty_pct TINYINT UNSIGNED NOT NULL DEFAULT 10 AFTER late_policy,
  ADD COLUMN IF NOT EXISTS closed_at        DATETIME NULL AFTER late_penalty_pct,
  ADD KEY IF NOT EXISTS idx_ctasks_open_due (closed_at, due_at);

ALTER TABLE classroom_submissions
  ADD COLUMN IF NOT EXISTS is_late     TINYINT(1) NOT NULL DEFAULT 0 AFTER status,
  ADD COLUMN IF NOT EXISTS days_late   SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER is_late,
  ADD COLUMN IF NOT EXISTS raw_score   DECIMAL(6,2) NULL AFTER days_late,
  ADD COLUMN IF NOT EXISTS penalty_pct DECIMAL(5,2) NOT NULL DEFAULT 0 AFTER raw_score,
  MODIFY status ENUM('assigned','submitted','graded','missing','excused') NOT NULL DEFAULT 'assigned',
  MODIFY submission_text TEXT NULL,
  MODIFY submitted_at DATETIME NULL DEFAULT NULL;

ALTER TABLE classrooms
  ADD COLUMN IF NOT EXISTS term       VARCHAR(40) NULL AFTER section,
  ADD COLUMN IF NOT EXISTS created_by BIGINT UNSIGNED NULL AFTER term;

UPDATE classroom_tasks SET due_at = TIMESTAMP(due_date, '23:59:59')
WHERE due_at IS NULL AND due_date IS NOT NULL;

UPDATE classroom_submissions SET raw_score = score
WHERE status = 'graded' AND raw_score IS NULL AND score IS NOT NULL;

INSERT IGNORE INTO classroom_submissions (task_id, student_id, status)
SELECT ct.id, cm.student_id, 'assigned'
FROM classroom_tasks ct
INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id;

DELETE FROM tasks WHERE classroom_assignment_id IS NOT NULL;

INSERT INTO app_settings (setting_key, setting_value) VALUES ('schema_class_rules', '1')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);
