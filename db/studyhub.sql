CREATE DATABASE IF NOT EXISTS studyhub
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE studyhub;

CREATE TABLE IF NOT EXISTS users (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username             VARCHAR(190)    NOT NULL,
  display_name         VARCHAR(100)    NOT NULL,
  role                 ENUM('student','teacher','admin','super_admin') NOT NULL DEFAULT 'student',
  status               ENUM('active','pending','suspended','banned') NOT NULL DEFAULT 'active',
  status_reason        VARCHAR(255)    NULL,
  password_hash        VARCHAR(255)    NOT NULL,
  must_change_password TINYINT(1)      NOT NULL DEFAULT 0,
  session_version      INT UNSIGNED    NOT NULL DEFAULT 0,
  avatar_path          VARCHAR(64)     DEFAULT NULL,   -- profile photo in uploads/avatars/
  created_at           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS login_attempts (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  identifier   VARCHAR(190)    NOT NULL,
  ip           VARCHAR(45)     NOT NULL,
  attempted_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_attempts_identifier_time (identifier, attempted_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS security_log (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_id       BIGINT UNSIGNED NULL,
  target_user_id BIGINT UNSIGNED NULL,
  event          VARCHAR(40)     NOT NULL,
  details        VARCHAR(500)    NULL,
  ip             VARCHAR(45)     NULL,
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_security_time (created_at),
  KEY idx_security_target (target_user_id, created_at),
  KEY idx_security_event (event, created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key   VARCHAR(60)     NOT NULL,
  setting_value VARCHAR(255)    NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB;

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('allow_signups', '1'),
  ('allow_teacher_signups', '1'),
  ('schema_class_rules', '3'),
  ('schema_integrity', '1');

CREATE TABLE IF NOT EXISTS announcements (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title       VARCHAR(120)    NOT NULL,
  body        TEXT            NOT NULL,
  audience    ENUM('all','student','teacher') NOT NULL DEFAULT 'all',
  importance  ENUM('info','important') NOT NULL DEFAULT 'info',
  starts_at   DATETIME        NULL,
  ends_at     DATETIME        NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_announcements_window (starts_at, ends_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tasks (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id                 BIGINT UNSIGNED NOT NULL,
  title                   VARCHAR(100)    NOT NULL,
  subject                 VARCHAR(80)     NOT NULL,
  description             TEXT            NULL,
  due_date                DATE            NULL,
  priority                ENUM('Low','Medium','High') NOT NULL DEFAULT 'Medium',
  status                  ENUM('To do','In progress','In review','Done','Archived') NOT NULL DEFAULT 'To do',
  estimated_minutes       INT UNSIGNED    NOT NULL DEFAULT 60,
  tags                    VARCHAR(255)    NULL,
  reminder_date           DATE            NULL,
  classroom_assignment_id VARCHAR(64)     NULL,
  created_at              DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_tasks_user_status (user_id, status),
  KEY idx_tasks_user_due    (user_id, due_date),
  -- a classroom task copied into a student's list ("CTASK-<classroom_tasks.id>"), once per student
  UNIQUE KEY uq_tasks_class_link (user_id, classroom_assignment_id),
  CONSTRAINT fk_tasks_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS task_history (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  task_id         BIGINT UNSIGNED NOT NULL,
  previous_status ENUM('To do','In progress','In review','Done','Archived') NOT NULL,
  next_status     ENUM('To do','In progress','In review','Done','Archived') NOT NULL,
  action_label    VARCHAR(60)     NULL,
  details         VARCHAR(500)    NULL,   -- what a field edit changed (status rows leave it empty)
  changed_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_history_task (task_id),
  CONSTRAINT fk_history_task FOREIGN KEY (task_id)
    REFERENCES tasks (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS schedules (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  day         ENUM('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday') NOT NULL,
  start_time  TIME            NOT NULL,
  end_time    TIME            NOT NULL,
  class_name  VARCHAR(120)    NOT NULL,
  course_code VARCHAR(40)     NOT NULL,
  instructor  VARCHAR(100)    NOT NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_schedules_user (user_id),
  KEY idx_schedules_user_day (user_id, day),
  CONSTRAINT fk_schedules_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notes (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  title       VARCHAR(150)    NOT NULL,
  body        TEXT            NOT NULL,
  remark      VARCHAR(255)    NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_notes_user (user_id),
  CONSTRAINT fk_notes_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id         BIGINT UNSIGNED NOT NULL,
  theme           ENUM('dark','light','system') NOT NULL DEFAULT 'system',
  filter_status   ENUM('ALL','To do','In progress','In review','Done','Archived') NOT NULL DEFAULT 'ALL',
  filter_priority ENUM('ALL','High','Medium','Low') NOT NULL DEFAULT 'ALL',
  sort_key        ENUM('title','subject','dueDate','createdAt','priority','status') NOT NULL DEFAULT 'dueDate',
  sort_direction  ENUM('asc','desc') NOT NULL DEFAULT 'asc',
  page_size       ENUM('5','10','15') NOT NULL DEFAULT '5',
  updated_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_userprefs_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_pomodoro_preferences (
  user_id        BIGINT UNSIGNED NOT NULL,
  focus_duration INT UNSIGNED    NOT NULL DEFAULT 1500,
  short_duration INT UNSIGNED    NOT NULL DEFAULT 300,
  long_duration  INT UNSIGNED    NOT NULL DEFAULT 900,
  updated_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_pomodoroprefs_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  action      VARCHAR(50)     NOT NULL,
  entity_type VARCHAR(30)     NOT NULL,
  entity_id   VARCHAR(64)     NOT NULL,
  details     TEXT            NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_audit_user (user_id, created_at),
  KEY idx_audit_entity (entity_type, entity_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS classrooms (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  teacher_id  BIGINT UNSIGNED NOT NULL,
  class_code  VARCHAR(20)     NOT NULL,
  title       VARCHAR(150)    NOT NULL,
  subject     VARCHAR(100)    NOT NULL DEFAULT 'General',
  section     VARCHAR(60)     NULL,
  term        VARCHAR(40)     NULL,
  created_by  BIGINT UNSIGNED NULL,   -- the admin who set the class up
  grading_mode ENUM('average','weighted') NOT NULL DEFAULT 'average',   -- simple average, or weighted by category
  grade_scale  ENUM('percent','college') NOT NULL DEFAULT 'percent',    -- 'college' also shows the 1.0-5.0 equivalent
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_classrooms_code (class_code),
  KEY idx_classrooms_teacher (teacher_id),
  CONSTRAINT fk_classrooms_teacher FOREIGN KEY (teacher_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- a weighted class's grade categories (Labs 60, Quizzes 40, ...); a weighted class's weights total 100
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

CREATE TABLE IF NOT EXISTS classroom_members (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  classroom_id  BIGINT UNSIGNED NOT NULL,
  student_id    BIGINT UNSIGNED NOT NULL,
  joined_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_classroom_student (classroom_id, student_id),
  KEY idx_member_student (student_id),
  CONSTRAINT fk_member_classroom FOREIGN KEY (classroom_id)
    REFERENCES classrooms (id) ON DELETE CASCADE,
  CONSTRAINT fk_member_student FOREIGN KEY (student_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS classroom_posts (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  classroom_id  BIGINT UNSIGNED NOT NULL,
  author_id     BIGINT UNSIGNED NULL,
  title         VARCHAR(150)    NOT NULL,
  content       TEXT            NOT NULL,
  resource_link VARCHAR(255)    NULL,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_posts_classroom (classroom_id, created_at),
  CONSTRAINT fk_posts_classroom FOREIGN KEY (classroom_id)
    REFERENCES classrooms (id) ON DELETE CASCADE,
  CONSTRAINT fk_posts_author FOREIGN KEY (author_id)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS classroom_tasks (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  classroom_id  BIGINT UNSIGNED NOT NULL,
  category_id   BIGINT UNSIGNED NULL,       -- the grade category it counts in (weighted classes)
  teacher_id    BIGINT UNSIGNED NOT NULL,
  title         VARCHAR(150)    NOT NULL,
  description   TEXT            NOT NULL,
  due_date      DATE            DEFAULT NULL,   -- old whole-day deadline, kept for compatibility; due_at is the real one
  due_at        DATETIME        DEFAULT NULL,
  late_policy   ENUM('accept','penalty','reject') NOT NULL DEFAULT 'penalty',
  late_penalty_pct TINYINT UNSIGNED NOT NULL DEFAULT 10,   -- percent of the raw score per day late
  closed_at     DATETIME        DEFAULT NULL,   -- set by the deadline sweep (includes/deadline_sweep.php)
  max_score     DECIMAL(6,2)    NOT NULL DEFAULT 100.00,
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_ctasks_classroom (classroom_id),
  KEY idx_ctasks_teacher (teacher_id),
  KEY idx_ctasks_open_due (closed_at, due_at),
  KEY idx_ctasks_category (category_id),
  CONSTRAINT fk_ctasks_classroom FOREIGN KEY (classroom_id)
    REFERENCES classrooms (id) ON DELETE CASCADE,
  CONSTRAINT fk_ctasks_category FOREIGN KEY (category_id)
    REFERENCES grade_categories (id) ON DELETE SET NULL,
  CONSTRAINT fk_ctasks_teacher FOREIGN KEY (teacher_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS classroom_submissions (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  task_id         BIGINT UNSIGNED NOT NULL,
  student_id      BIGINT UNSIGNED NOT NULL,
  submission_text TEXT            NULL,
  status          ENUM('assigned','submitted','graded','missing','excused') NOT NULL DEFAULT 'assigned',
  is_late         TINYINT(1)      NOT NULL DEFAULT 0,
  days_late       SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  raw_score       DECIMAL(6,2)    DEFAULT NULL,   -- what the teacher gave the work
  penalty_pct     DECIMAL(5,2)    NOT NULL DEFAULT 0,
  score           DECIMAL(6,2)    DEFAULT NULL,   -- final score after the late penalty
  feedback        TEXT            DEFAULT NULL,
  submitted_at    DATETIME        DEFAULT NULL,
  graded_at       DATETIME        DEFAULT NULL,
  graded_by       BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_submission_task_student (task_id, student_id),
  KEY idx_sub_student (student_id),
  KEY idx_sub_status (status),
  CONSTRAINT fk_sub_task FOREIGN KEY (task_id)
    REFERENCES classroom_tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_sub_student FOREIGN KEY (student_id)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_sub_grader FOREIGN KEY (graded_by)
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

-- files attached to a submission; the files themselves are in uploads/submissions/
CREATE TABLE IF NOT EXISTS classroom_submission_files (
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
) ENGINE=InnoDB;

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

-- files a teacher attaches to a classroom task (instructions, worksheets, slides);
-- stored next to the submission files in uploads/submissions/
CREATE TABLE IF NOT EXISTS classroom_task_files (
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
) ENGINE=InnoDB;

-- the bell in the header. link = the page section the notification opens.
-- (user, type, entity) keeps one unread notification per thing: see includes/notifications.php
CREATE TABLE IF NOT EXISTS notifications (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  type        VARCHAR(40)     NOT NULL,
  title       VARCHAR(200)    NOT NULL,
  body        VARCHAR(500)    NULL,
  link        VARCHAR(60)     NULL,
  entity_type VARCHAR(30)     NULL,
  entity_id   VARCHAR(64)     NULL,
  actor_id    BIGINT UNSIGNED NULL,
  read_at     DATETIME        NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_notif_inbox (user_id, read_at, created_at),
  KEY idx_notif_thing (user_id, type, entity_type, entity_id),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_notif_actor FOREIGN KEY (actor_id)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- forgot password: asked on the login page, approved by an admin, finished with the pickup code.
-- only the code's hash is kept. see includes/password_resets.php
CREATE TABLE IF NOT EXISTS password_reset_requests (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  code_hash      VARCHAR(255)    NOT NULL,
  note           VARCHAR(300)    NULL,
  status         ENUM('pending','approved','declined','used','replaced','expired') NOT NULL DEFAULT 'pending',
  replaces_id    BIGINT UNSIGNED NULL,
  ip             VARCHAR(45)     NULL,
  decided_by     BIGINT UNSIGNED NULL,
  decided_at     DATETIME        NULL,
  decline_reason VARCHAR(255)    NULL,
  expires_at     DATETIME        NULL,   -- pickup deadline once approved
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_reset_user (user_id, status),
  KEY idx_reset_status (status, created_at),
  CONSTRAINT fk_reset_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_reset_decider FOREIGN KEY (decided_by)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT IGNORE INTO users (username, display_name, role, status, password_hash) VALUES
  ('superadmin@studyhub.local', 'Super Admin', 'super_admin', 'active', '$2y$12$iQNNZgUVyl3X2bTwJZU0BO3pTmfxQEmUTiBuawg9rdqZ3EVx0pb4.'),
  ('admin@studyhub.local',      'Admin',       'admin',       'active', '$2y$12$KqHHsXV1fd4n8/Ic7jkHo.Ah2pTCsJD4h6JBjFXhib6uSHlKb0zr.');

SELECT 'StudyHub ready: 19 tables + admin accounts. Sign in as superadmin@studyhub.local / superadmin123' AS result;
