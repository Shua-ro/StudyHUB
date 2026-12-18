-- StudyHub v2: weighted grade categories (Canvas-style assignment groups).
-- The app applies this by itself on first use (ensure_class_rules_schema() in includes/class_work.php).
-- This file is the same change for a manual import in phpMyAdmin. Run it once, on MariaDB (XAMPP).
USE studyhub;

ALTER TABLE classrooms
  ADD COLUMN IF NOT EXISTS grading_mode ENUM('average','weighted') NOT NULL DEFAULT 'average',
  ADD COLUMN IF NOT EXISTS grade_scale  ENUM('percent','college') NOT NULL DEFAULT 'percent';

CREATE TABLE IF NOT EXISTS grade_categories (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  classroom_id  BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(40)     NOT NULL,
  weight        TINYINT UNSIGNED NOT NULL,   -- 1-100
  position      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_gcat_class_name (classroom_id, name),
  CONSTRAINT fk_gcat_classroom FOREIGN KEY (classroom_id)
    REFERENCES classrooms (id) ON DELETE CASCADE
) ENGINE=InnoDB;

ALTER TABLE classroom_tasks
  ADD COLUMN IF NOT EXISTS category_id BIGINT UNSIGNED NULL AFTER classroom_id,
  ADD KEY IF NOT EXISTS idx_ctasks_category (category_id);

-- MariaDB has no ADD CONSTRAINT IF NOT EXISTS: if this fails with 'Duplicate key on write or
-- constraint already exists', the constraint is already there and nothing more is needed.
ALTER TABLE classroom_tasks
  ADD CONSTRAINT fk_ctasks_category FOREIGN KEY (category_id)
    REFERENCES grade_categories (id) ON DELETE SET NULL;

INSERT INTO app_settings (setting_key, setting_value) VALUES ('schema_class_rules', '4')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);
