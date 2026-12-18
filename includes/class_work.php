<?php
// ---------- class work: the database side of the assignment rules ----------
// keeps one classroom_submissions row per (assignment, enrolled student) from the moment
// work is assigned, so "Assigned" and "Missing" are real states the system can see and act on.
// the decisions themselves (late, penalty, standing, at risk) are in includes/assignment_rules.php.

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/assignment_rules.php';

const CLASS_RULES_SCHEMA_VERSION = '4';   // 2: grade_corrections, 3: class_join_requests, 4: weighted grade categories

// the database's clock. every deadline comparison uses this, never PHP's time()
function db_now($conn): string
{
    return (string) mysqli_fetch_row(mysqli_query($conn, 'SELECT NOW()'))[0];
}

function class_rules_column_exists($conn, string $table, string $column): bool
{
    $result = mysqli_query($conn,
        "SHOW COLUMNS FROM `$table` LIKE '" . mysqli_real_escape_string($conn, $column) . "'");
    return mysqli_num_rows($result) > 0;
}

// brings an older database up to the class-rules schema (see db/migrate_class_rules.sql,
// which does the same for a manual import). runs once, then remembers it in app_settings.
function ensure_class_rules_schema($conn): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;

    $row = mysqli_fetch_row(mysqli_query($conn,
        "SELECT setting_value FROM app_settings WHERE setting_key = 'schema_class_rules'"));
    if ($row && $row[0] === CLASS_RULES_SCHEMA_VERSION) {
        return;
    }

    $add = [
        ['classroom_tasks', 'due_at',           'DATETIME NULL AFTER due_date'],
        ['classroom_tasks', 'late_policy',      "ENUM('accept','penalty','reject') NOT NULL DEFAULT 'penalty' AFTER due_at"],
        ['classroom_tasks', 'late_penalty_pct', 'TINYINT UNSIGNED NOT NULL DEFAULT 10 AFTER late_policy'],
        ['classroom_tasks', 'closed_at',        'DATETIME NULL AFTER late_penalty_pct'],
        ['classroom_submissions', 'is_late',     'TINYINT(1) NOT NULL DEFAULT 0 AFTER status'],
        ['classroom_submissions', 'days_late',   'SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER is_late'],
        ['classroom_submissions', 'raw_score',   'DECIMAL(6,2) NULL AFTER days_late'],
        ['classroom_submissions', 'penalty_pct', 'DECIMAL(5,2) NOT NULL DEFAULT 0 AFTER raw_score'],
        ['classrooms', 'term',       'VARCHAR(40) NULL AFTER section'],
        ['classrooms', 'created_by', 'BIGINT UNSIGNED NULL AFTER term'],
        ['classrooms', 'grading_mode', "ENUM('average','weighted') NOT NULL DEFAULT 'average'"],
        ['classrooms', 'grade_scale',  "ENUM('percent','college') NOT NULL DEFAULT 'percent'"],
    ];
    foreach ($add as [$table, $column, $definition]) {
        if (!class_rules_column_exists($conn, $table, $column)) {
            mysqli_query($conn, "ALTER TABLE `$table` ADD COLUMN `$column` $definition");
        }
    }

    // every state a piece of work can be in; work that hasn't been turned in has no text or time yet
    mysqli_query($conn,
        "ALTER TABLE classroom_submissions
           MODIFY status ENUM('assigned','submitted','graded','missing','excused') NOT NULL DEFAULT 'assigned',
           MODIFY submission_text TEXT NULL,
           MODIFY submitted_at DATETIME NULL DEFAULT NULL");

    $has = mysqli_query($conn, "SHOW INDEX FROM classroom_tasks WHERE Key_name = 'idx_ctasks_open_due'");
    if (mysqli_num_rows($has) === 0) {
        mysqli_query($conn, 'ALTER TABLE classroom_tasks ADD KEY idx_ctasks_open_due (closed_at, due_at)');
    }

    // old deadlines were whole days: they end at the last second of that day
    mysqli_query($conn,
        "UPDATE classroom_tasks SET due_at = TIMESTAMP(due_date, '23:59:59')
         WHERE due_at IS NULL AND due_date IS NOT NULL");
    // grades given before penalties existed: what the teacher typed is the raw score too
    mysqli_query($conn,
        "UPDATE classroom_submissions SET raw_score = score
         WHERE status = 'graded' AND raw_score IS NULL AND score IS NOT NULL");

    // everyone enrolled gets a row for every assignment (the sweep marks past-due ones missing)
    mysqli_query($conn,
        "INSERT IGNORE INTO classroom_submissions (task_id, student_id, status)
         SELECT ct.id, cm.student_id, 'assigned'
         FROM classroom_tasks ct
         INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id");

    // a super admin's grade corrections: rows are only ever added, so the original grade stays on record
    mysqli_query($conn, "CREATE TABLE IF NOT EXISTS grade_corrections (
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
) ENGINE=InnoDB");

    // students ask to join; the teacher approves before they become members
    mysqli_query($conn, "CREATE TABLE IF NOT EXISTS class_join_requests (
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
) ENGINE=InnoDB");

    // weighted grading: a class's grade categories, and which one each assignment belongs to
    // (see db/migrate_grading.sql, the same change for a manual import)
    mysqli_query($conn, "CREATE TABLE IF NOT EXISTS grade_categories (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  classroom_id  BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(40)     NOT NULL,
  weight        TINYINT UNSIGNED NOT NULL,
  position      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_gcat_class_name (classroom_id, name),
  CONSTRAINT fk_gcat_classroom FOREIGN KEY (classroom_id)
    REFERENCES classrooms (id) ON DELETE CASCADE
) ENGINE=InnoDB");
    if (!class_rules_column_exists($conn, 'classroom_tasks', 'category_id')) {
        mysqli_query($conn, 'ALTER TABLE classroom_tasks ADD COLUMN category_id BIGINT UNSIGNED NULL AFTER classroom_id');
    }
    $has = mysqli_query($conn, "SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'classroom_tasks' AND CONSTRAINT_NAME = 'fk_ctasks_category'");
    if (mysqli_num_rows($has) === 0) {
        mysqli_query($conn, 'ALTER TABLE classroom_tasks ADD KEY idx_ctasks_category (category_id),
            ADD CONSTRAINT fk_ctasks_category FOREIGN KEY (category_id) REFERENCES grade_categories (id) ON DELETE SET NULL');
    }

    // class work no longer lives in students' personal task lists
    mysqli_query($conn, 'DELETE FROM tasks WHERE classroom_assignment_id IS NOT NULL');

    mysqli_query($conn,
        "INSERT INTO app_settings (setting_key, setting_value) VALUES ('schema_class_rules', '" . CLASS_RULES_SCHEMA_VERSION . "')
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)");
}

// a new assignment: every enrolled student has it as 'assigned'
function create_assignment_rows($conn, int $taskId): void
{
    $stmt = mysqli_prepare($conn,
        "INSERT IGNORE INTO classroom_submissions (task_id, student_id, status)
         SELECT ct.id, cm.student_id, 'assigned'
         FROM classroom_tasks ct
         INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id
         WHERE ct.id = ?");
    mysqli_stmt_bind_param($stmt, 'i', $taskId);
    mysqli_stmt_execute($stmt);
}

// a student joined: open assignments are theirs to do, ones already past due are excused
// (they weren't in the class when that work was due)
function create_rows_for_new_member($conn, int $classroomId, int $studentId): void
{
    ensure_class_rules_schema($conn);
    $stmt = mysqli_prepare($conn,
        "INSERT IGNORE INTO classroom_submissions (task_id, student_id, status)
         SELECT ct.id, ?,
                IF(ct.closed_at IS NOT NULL OR (ct.due_at IS NOT NULL AND ct.due_at < NOW()), 'excused', 'assigned')
         FROM classroom_tasks ct
         WHERE ct.classroom_id = ?");
    mysqli_stmt_bind_param($stmt, 'ii', $studentId, $classroomId);
    mysqli_stmt_execute($stmt);
}

// the teacher moved a deadline. a later deadline reopens the assignment: work the sweep
// marked missing goes back to assigned, and the sweep closes it again at the new time
function reopen_if_deadline_extended($conn, int $taskId, ?string $newDueAt): bool
{
    if ($newDueAt !== null && $newDueAt <= db_now($conn)) {
        return false;
    }
    $stmt = mysqli_prepare($conn,
        'UPDATE classroom_tasks SET closed_at = NULL WHERE id = ? AND closed_at IS NOT NULL');
    mysqli_stmt_bind_param($stmt, 'i', $taskId);
    mysqli_stmt_execute($stmt);
    if (mysqli_stmt_affected_rows($stmt) === 0) {
        return false;
    }
    $stmt = mysqli_prepare($conn,
        "UPDATE classroom_submissions SET status = 'assigned' WHERE task_id = ? AND status = 'missing'");
    mysqli_stmt_bind_param($stmt, 'i', $taskId);
    mysqli_stmt_execute($stmt);
    return true;
}

// how each of these classes is graded, keyed by class id:
//   ['mode' => 'average'|'weighted', 'scale' => 'percent'|'college',
//    'categories' => [['id', 'name', 'weight', 'task_count'], ...]]
function class_grading($conn, array $classIds): array
{
    $out = [];
    $classIds = array_values(array_unique(array_map('intval', $classIds)));
    if (!$classIds) {
        return $out;
    }
    $in = implode(',', $classIds);   // integers only
    foreach (mysqli_fetch_all(mysqli_query($conn,
        "SELECT id, grading_mode, grade_scale FROM classrooms WHERE id IN ($in)"), MYSQLI_ASSOC) as $c) {
        $out[(int) $c['id']] = ['mode' => $c['grading_mode'], 'scale' => $c['grade_scale'], 'categories' => []];
    }
    foreach (mysqli_fetch_all(mysqli_query($conn,
        "SELECT g.id, g.classroom_id, g.name, g.weight,
                (SELECT COUNT(*) FROM classroom_tasks ct WHERE ct.category_id = g.id) AS task_count
         FROM grade_categories g WHERE g.classroom_id IN ($in) ORDER BY g.position, g.id"), MYSQLI_ASSOC) as $g) {
        $out[(int) $g['classroom_id']]['categories'][] = ['id' => (int) $g['id'], 'name' => $g['name'],
            'weight' => (int) $g['weight'], 'task_count' => (int) $g['task_count']];
    }
    return $out;
}

// a class's standing for one student: the rules' standing_from_rows() with the class's categories
// when it is weighted, plus how to show it (scale, and the college 1.0-5.0 grade when that is on)
function class_standing_for(array $rows, array $grading): array
{
    $categories = $grading['mode'] === 'weighted'
        ? array_map(fn ($c) => ['id' => $c['id'], 'name' => $c['name'], 'weight' => $c['weight']], $grading['categories'])
        : null;
    $standing = standing_from_rows($rows, $categories);
    return $standing + ['scale' => $grading['scale'],
        'college' => $grading['scale'] === 'college' ? college_grade($standing['average']) : null];
}

// every enrolled student's standing in one class, keyed by student id:
//   name, average, graded, missing, late, pending, at_risk (list of reasons), and the weighted
//   and scale keys of class_standing_for()
function class_standings($conn, int $classroomId): array
{
    $grading = class_grading($conn, [$classroomId])[$classroomId] ?? ['mode' => 'average', 'scale' => 'percent', 'categories' => []];
    $stmt = mysqli_prepare($conn,
        'SELECT cm.student_id, u.display_name AS name,
                cs.status, cs.score, cs.is_late, ct.max_score, ct.category_id
         FROM classroom_members cm
         INNER JOIN users u ON u.id = cm.student_id
         LEFT JOIN classroom_tasks ct ON ct.classroom_id = cm.classroom_id
         LEFT JOIN classroom_submissions cs ON cs.task_id = ct.id AND cs.student_id = cm.student_id
         WHERE cm.classroom_id = ?
         ORDER BY u.display_name');
    mysqli_stmt_bind_param($stmt, 'i', $classroomId);
    mysqli_stmt_execute($stmt);

    $rowsByStudent = [];
    $names = [];
    foreach (mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC) as $row) {
        $id = (int) $row['student_id'];
        $names[$id] = $row['name'];
        $rowsByStudent[$id] = $rowsByStudent[$id] ?? [];
        if ($row['status'] !== null) {
            $rowsByStudent[$id][] = $row;
        }
    }

    $standings = [];
    foreach ($rowsByStudent as $id => $rows) {
        $standing = class_standing_for($rows, $grading);
        $standings[$id] = ['student_id' => $id, 'name' => $names[$id]] + $standing
            + ['at_risk' => at_risk_reasons($standing)];
    }
    return $standings;
}
