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

-- a super admin's grade corrections. rows are only ever added, never changed or removed by the app,
-- so the original grade and every change to it stay on record
CREATE TABLE IF NOT EXISTS grade_corrections (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  submission_id BIGINT UNSIGNED NOT NULL,
  old_score     DECIMAL(6,2)    NULL,
  new_score     DECIMAL(6,2)    NOT NULL,
  reason        VARCHAR(255)    NOT NULL,
  corrected_by  BIGINT UNSIGNED NULL,
  corrected_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_gc_submission (submission_id, corrected_at),
  CONSTRAINT fk_gc_submission FOREIGN KEY (submission_id)
    REFERENCES classroom_submissions (id) ON DELETE CASCADE,
  CONSTRAINT fk_gc_user FOREIGN KEY (corrected_by)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- a student asking to join a class with its code. the teacher (or an admin) approves it, which
-- makes them a member, or declines it. approved requests are deleted: membership is the record
CREATE TABLE IF NOT EXISTS class_join_requests (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  classroom_id  BIGINT UNSIGNED NOT NULL,
  student_id    BIGINT UNSIGNED NOT NULL,
  status        ENUM('pending','declined') NOT NULL DEFAULT 'pending',
  requested_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at    DATETIME        NULL,
  decided_by    BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_join_request (classroom_id, student_id),
  KEY idx_join_student (student_id),
  CONSTRAINT fk_join_classroom FOREIGN KEY (classroom_id)
    REFERENCES classrooms (id) ON DELETE CASCADE,
  CONSTRAINT fk_join_student FOREIGN KEY (student_id)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_join_decider FOREIGN KEY (decided_by)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT INTO app_settings (setting_key, setting_value) VALUES ('schema_class_rules', '3')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);
