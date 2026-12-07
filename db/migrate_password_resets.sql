-- forgot-password requests. run in phpMyAdmin inside studyhub, safe to re-run.
-- fresh install? import studyhub.sql instead. (the app also creates this table by itself if it's missing)

USE studyhub;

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
  expires_at     DATETIME        NULL,
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_reset_user (user_id, status),
  KEY idx_reset_status (status, created_at),
  CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_reset_decider FOREIGN KEY (decided_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

SELECT 'Password reset migration done.' AS result;
