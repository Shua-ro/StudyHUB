<?php
// ---------- the deadline sweep: what the system does when a deadline passes ----------
// nobody clicks anything for this. for every assignment whose deadline has passed and that
// isn't closed yet, the sweep:
//   1. marks work that was never turned in as Missing and closes the assignment
//   2. tells each missing student, and tells the teacher how many turned in / are missing
//   3. recomputes standing in that class and warns the teacher (and student) about anyone
//      who is now at risk (rules: includes/assignment_rules.php)
//   4. writes it to the audit log as an AUTO_ action
// and, before a deadline, reminds each student who hasn't turned the work in (notify_due_soon).
//
// it is safe to run any number of times: a closed assignment is never touched again,
// and a database lock stops two sweeps from running at once.
//
// three things start it:
//   - jobs/close_deadlines.php, on a schedule (Windows Task Scheduler / cron)
//   - maybe_run_deadline_sweep(), at most once a minute when someone uses the class pages,
//     so deadlines still close on hosting without a scheduler
//   - the admin's "Run deadline check now" button

require_once __DIR__ . '/class_work.php';
require_once __DIR__ . '/notifications.php';

const SWEEP_LOCK_NAME      = 'studyhub_deadline_sweep';
const SWEEP_EVERY_SECONDS  = 60;

function sweep_audit($conn, int $userId, string $action, string $entityId, string $details): void
{
    try {
        $stmt = mysqli_prepare($conn,
            "INSERT INTO audit_log (user_id, action, entity_type, entity_id, details)
             VALUES (?, ?, 'classroom_task', ?, ?)");
        mysqli_stmt_bind_param($stmt, 'isss', $userId, $action, $entityId, $details);
        mysqli_stmt_execute($stmt);
    } catch (Throwable $e) {
        error_log('deadline sweep audit failed: ' . $e->getMessage());
    }
}

// returns what it did: closed assignments, work marked missing, students newly flagged at risk
function run_deadline_sweep($conn): array
{
    $summary = ['closed' => 0, 'missing' => 0, 'at_risk' => 0, 'due_soon' => 0, 'skipped' => false];

    ensure_class_rules_schema($conn);
    $lock = mysqli_fetch_row(mysqli_query($conn, "SELECT GET_LOCK('" . SWEEP_LOCK_NAME . "', 0)"))[0];
    if ((string) $lock !== '1') {
        $summary['skipped'] = true;   // another sweep is running right now
        return $summary;
    }

    try {
        $due = mysqli_fetch_all(mysqli_query($conn,
            'SELECT ct.id, ct.title, ct.classroom_id, c.title AS class_title, c.teacher_id
             FROM classroom_tasks ct
             INNER JOIN classrooms c ON c.id = ct.classroom_id
             WHERE ct.closed_at IS NULL AND ct.due_at IS NOT NULL AND ct.due_at <= NOW()
             ORDER BY ct.due_at'), MYSQLI_ASSOC);

        $touchedClasses = [];
        foreach ($due as $task) {
            $taskId = (int) $task['id'];

            mysqli_begin_transaction($conn);
            try {
                $stmt = mysqli_prepare($conn,
                    'SELECT id FROM classroom_tasks WHERE id = ? AND closed_at IS NULL FOR UPDATE');
                mysqli_stmt_bind_param($stmt, 'i', $taskId);
                mysqli_stmt_execute($stmt);
                if (!mysqli_fetch_row(mysqli_stmt_get_result($stmt))) {
                    mysqli_rollback($conn);   // closed in the meantime
                    continue;
                }

                $stmt = mysqli_prepare($conn,
                    "SELECT student_id FROM classroom_submissions WHERE task_id = ? AND status = 'assigned'");
                mysqli_stmt_bind_param($stmt, 'i', $taskId);
                mysqli_stmt_execute($stmt);
                $missingIds = array_map('intval',
                    array_column(mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_NUM), 0));

                $stmt = mysqli_prepare($conn,
                    "UPDATE classroom_submissions SET status = 'missing' WHERE task_id = ? AND status = 'assigned'");
                mysqli_stmt_bind_param($stmt, 'i', $taskId);
                mysqli_stmt_execute($stmt);

                $stmt = mysqli_prepare($conn, 'UPDATE classroom_tasks SET closed_at = NOW() WHERE id = ?');
                mysqli_stmt_bind_param($stmt, 'i', $taskId);
                mysqli_stmt_execute($stmt);

                $stmt = mysqli_prepare($conn,
                    "SELECT COUNT(*) FROM classroom_submissions WHERE task_id = ? AND status IN ('submitted','graded')");
                mysqli_stmt_bind_param($stmt, 'i', $taskId);
                mysqli_stmt_execute($stmt);
                $turnedIn = (int) mysqli_fetch_row(mysqli_stmt_get_result($stmt))[0];

                mysqli_commit($conn);
            } catch (Throwable $e) {
                mysqli_rollback($conn);
                error_log("deadline sweep failed on task $taskId: " . $e->getMessage());
                continue;
            }

            $summary['closed']++;
            $summary['missing'] += count($missingIds);
            $touchedClasses[(int) $task['classroom_id']] = $task;
            $entity = 'CTASK-' . $taskId;

            notify_users($conn, $missingIds, 'work_missing',
                'Missing: ' . $task['title'],
                $task['class_title'] . ' · the deadline passed and nothing was turned in',
                'student-classroom/class/' . (int) $task['classroom_id'] . '/task/' . $taskId, null, 'classroom_task', $entity);
            notify_users($conn, [(int) $task['teacher_id']], 'deadline_closed',
                'Deadline passed: ' . $task['title'],
                $task['class_title'] . ' · ' . $turnedIn . ' turned in, ' . count($missingIds) . ' missing',
                'teacher-classroom/class/' . (int) $task['classroom_id'] . '/tab/classwork', null, 'classroom_task', $entity);
            sweep_audit($conn, (int) $task['teacher_id'], 'AUTO_CLOSE', $entity,
                'Deadline passed: ' . count($missingIds) . ' marked missing, ' . $turnedIn . ' turned in');
        }

        try {
            $summary['due_soon'] = notify_due_soon($conn);
        } catch (Throwable $e) {
            error_log('due-soon reminders failed: ' . $e->getMessage());   // never blocks closing deadlines
        }

        // standings only change in classes where something was just marked missing
        foreach ($touchedClasses as $classroomId => $task) {
            $summary['at_risk'] += flag_at_risk_students($conn, $classroomId, $task['class_title'], (int) $task['teacher_id']);
        }
    } finally {
        mysqli_query($conn, "SELECT RELEASE_LOCK('" . SWEEP_LOCK_NAME . "')");
    }

    return $summary;
}

// "due tomorrow": every student with open, unsubmitted work due within the next 24 hours
// gets one reminder per assignment (type work_due_soon). a student who already has one for
// the assignment, read or not, isn't reminded again. returns how many reminders went out
function notify_due_soon($conn): int
{
    ensure_notifications_table($conn);
    $rows = mysqli_fetch_all(mysqli_query($conn,
        "SELECT cs.student_id, ct.id, ct.title, ct.classroom_id, c.title AS class_title, ct.due_at,
                TIMESTAMPDIFF(MINUTE, NOW(), ct.due_at) AS minutes_left
         FROM classroom_tasks ct
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         INNER JOIN classroom_submissions cs ON cs.task_id = ct.id AND cs.status = 'assigned'
         WHERE ct.closed_at IS NULL AND ct.due_at IS NOT NULL
           AND ct.due_at > NOW() AND ct.due_at <= NOW() + INTERVAL 24 HOUR
           AND NOT EXISTS (SELECT 1 FROM notifications n
                           WHERE n.user_id = cs.student_id AND n.type = 'work_due_soon'
                             AND n.entity_type = 'classroom_task' AND n.entity_id = CONCAT('CTASK-', ct.id))
         ORDER BY ct.due_at"), MYSQLI_ASSOC);

    foreach ($rows as $row) {
        $hours = (int) ceil(((int) $row['minutes_left']) / 60);
        $left  = $hours <= 1 ? 'in under an hour' : 'in about ' . $hours . ' hours';
        notify_users($conn, [(int) $row['student_id']], 'work_due_soon',
            'Due soon: ' . $row['title'],
            $row['class_title'] . ' · due ' . $left . ' (' . date('D g:i A', strtotime($row['due_at'])) . ') and not turned in yet',
            'student-classroom/class/' . (int) $row['classroom_id'] . '/task/' . (int) $row['id'],
            null, 'classroom_task', 'CTASK-' . (int) $row['id']);
    }
    return count($rows);
}

// warns the teacher and the student about every at-risk student in a class
// (or only $onlyStudentId, after one grade changed).
// one unread warning per student per class (notify_users updates it instead of stacking)
function flag_at_risk_students($conn, int $classroomId, string $classTitle, int $teacherId, ?int $onlyStudentId = null): int
{
    $count = 0;
    foreach (class_standings($conn, $classroomId) as $standing) {
        if (!$standing['at_risk'] || ($onlyStudentId !== null && $standing['student_id'] !== $onlyStudentId)) {
            continue;
        }
        $count++;
        $why = implode(' · ', $standing['at_risk']);
        $entity = 'CLASS-' . $classroomId . '-STUDENT-' . $standing['student_id'];
        notify_users($conn, [$teacherId], 'student_at_risk',
            $standing['name'] . ' is at risk in ' . $classTitle, $why,
            'teacher-classroom/class/' . $classroomId . '/tab/gradebook', null, 'class_student', $entity);
        notify_users($conn, [(int) $standing['student_id']], 'student_at_risk',
            'You are at risk in ' . $classTitle, $why,
            'student-classroom/class/' . $classroomId, null, 'class_student', $entity);
    }
    return $count;
}

// the on-request fallback: runs the sweep if no sweep has started in the last minute.
// the claim is one atomic statement, so two requests at the same moment can't both run it.
// it never breaks the request that triggered it.
function maybe_run_deadline_sweep($conn): void
{
    try {
        ensure_class_rules_schema($conn);
        // a deadline that has passed is closed right away, on the first request after it: one indexed
        // lookup per request, so nobody ever sees work still open after its deadline
        $due = mysqli_query($conn,
            'SELECT 1 FROM classroom_tasks WHERE closed_at IS NULL AND due_at IS NOT NULL AND due_at <= NOW() LIMIT 1');
        if ($due && mysqli_num_rows($due) > 0) {
            run_deadline_sweep($conn);
            return;
        }
        // otherwise a full check at most once a minute (catches anything the lookup can't see)
        mysqli_query($conn,
            "INSERT INTO app_settings (setting_key, setting_value) VALUES ('last_sweep_at', NOW())
             ON DUPLICATE KEY UPDATE setting_value =
               IF(setting_value < NOW() - INTERVAL " . SWEEP_EVERY_SECONDS . " SECOND, NOW(), setting_value)");
        if (mysqli_affected_rows($conn) > 0) {
            run_deadline_sweep($conn);
        }
    } catch (Throwable $e) {
        error_log('deadline sweep on request failed: ' . $e->getMessage());
    }
}
