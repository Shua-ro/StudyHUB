<?php

require_once __DIR__ . '/db.php';

// ---------- classroom tasks in the student's own Tasks list ----------
// every classroom task a student has gets one row in their tasks table, linked by
// classroom_assignment_id = "CTASK-<classroom_tasks.id>". the teacher owns title, instructions,
// due date and class; the student owns priority and moving it between To do and In progress.
// turning work in moves it to In review, a grade moves it to Done.
// sync_class_tasks() makes a student's rows match their classes. it's safe to run any time
// (page load, after a submission, after the teacher changes something) and never throws.

const CLASS_TASK_PREFIX = 'CTASK-';

// one linked row per student per classroom task (older databases don't have the key yet)
function ensure_class_task_links($conn)
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    $has = mysqli_query($conn, "SHOW INDEX FROM tasks WHERE Key_name = 'uq_tasks_class_link'");
    if ($has && mysqli_num_rows($has) === 0) {
        mysqli_query($conn, 'ALTER TABLE tasks ADD UNIQUE KEY uq_tasks_class_link (user_id, classroom_assignment_id)');
    }
}

// status the classroom decides; null = not turned in, so the student's own status stands
function class_task_status($submissionStatus)
{
    if ($submissionStatus === 'graded') {
        return 'Done';
    }
    if ($submissionStatus === 'submitted') {
        return 'In review';
    }
    return null;
}

function sync_class_tasks($conn, int $studentId): void
{
    try {
        ensure_class_task_links($conn);

        // what the student's classes have, with how far the student got
        $stmt = mysqli_prepare($conn,
            'SELECT ct.id, ct.title, ct.description, ct.due_date, ct.created_at,
                    c.title AS class_title, cs.status AS sub_status
             FROM classroom_tasks ct
             INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id AND cm.student_id = ?
             INNER JOIN classrooms c ON c.id = ct.classroom_id
             LEFT JOIN classroom_submissions cs ON cs.task_id = ct.id AND cs.student_id = ?');
        mysqli_stmt_bind_param($stmt, 'ii', $studentId, $studentId);
        mysqli_stmt_execute($stmt);
        $classTasks = mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);

        // what the student's list has now
        $stmt = mysqli_prepare($conn,
            'SELECT id, classroom_assignment_id, title, subject, description, due_date, status
             FROM tasks WHERE user_id = ? AND classroom_assignment_id IS NOT NULL');
        mysqli_stmt_bind_param($stmt, 'i', $studentId);
        mysqli_stmt_execute($stmt);
        $mine = [];
        foreach (mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC) as $row) {
            $mine[$row['classroom_assignment_id']] = $row;
        }

        $insert = mysqli_prepare($conn,
            "INSERT IGNORE INTO tasks (user_id, title, subject, description, due_date, priority, status,
                                       estimated_minutes, classroom_assignment_id, created_at)
             VALUES (?, ?, ?, ?, ?, 'Medium', ?, 60, ?, ?)");
        $details = mysqli_prepare($conn,
            'UPDATE tasks SET title = ?, subject = ?, description = ?, due_date = ? WHERE id = ?');
        $status = mysqli_prepare($conn, 'UPDATE tasks SET status = ? WHERE id = ?');
        $history = mysqli_prepare($conn,
            'INSERT INTO task_history (task_id, previous_status, next_status, action_label) VALUES (?, ?, ?, ?)');

        foreach ($classTasks as $ct) {
            $key     = CLASS_TASK_PREFIX . $ct['id'];
            $title   = mb_substr($ct['title'], 0, 100);
            $subject = mb_substr($ct['class_title'], 0, 80);
            $desc    = (string) $ct['description'];
            $due     = $ct['due_date'];
            $wanted  = class_task_status($ct['sub_status']);
            $have    = $mine[$key] ?? null;
            unset($mine[$key]);

            if (!$have) {
                $start = $wanted ?? 'To do';
                mysqli_stmt_bind_param($insert, 'isssssss',
                    $studentId, $title, $subject, $desc, $due, $start, $key, $ct['created_at']);
                mysqli_stmt_execute($insert);
                continue;
            }

            $taskId = (int) $have['id'];
            if ($have['title'] !== $title || $have['subject'] !== $subject
                || (string) $have['description'] !== $desc || $have['due_date'] !== $due) {
                mysqli_stmt_bind_param($details, 'ssssi', $title, $subject, $desc, $due, $taskId);
                mysqli_stmt_execute($details);
            }

            // archived is the student's choice and final; otherwise follow the submission
            $current = $have['status'];
            if ($current === 'Archived') {
                continue;
            }
            $next = $wanted ?? (in_array($current, ['In review', 'Done'], true) ? 'To do' : $current);
            if ($next !== $current) {
                $label = ['Done' => 'Graded', 'In review' => 'Turned in', 'To do' => 'Submission removed'][$next];
                mysqli_stmt_bind_param($status, 'si', $next, $taskId);
                mysqli_stmt_execute($status);
                mysqli_stmt_bind_param($history, 'isss', $taskId, $current, $next, $label);
                mysqli_stmt_execute($history);
            }
        }

        // left over: the teacher deleted the task or the student left the class.
        // archived ones stay as the student's own record, the rest go
        foreach ($mine as $row) {
            $taskId = (int) $row['id'];
            $sql = $row['status'] === 'Archived'
                ? 'UPDATE tasks SET classroom_assignment_id = NULL WHERE id = ?'
                : 'DELETE FROM tasks WHERE id = ?';
            $stmt = mysqli_prepare($conn, $sql);
            mysqli_stmt_bind_param($stmt, 'i', $taskId);
            mysqli_stmt_execute($stmt);
        }
    } catch (Throwable $e) {
        error_log("sync_class_tasks($studentId) failed: " . $e->getMessage());
    }
}

// sync several students (e.g. everyone in a class after the teacher posts a task)
function sync_class_tasks_for($conn, array $studentIds): void
{
    foreach (array_unique(array_map('intval', $studentIds)) as $id) {
        if ($id > 0) {
            sync_class_tasks($conn, $id);
        }
    }
}

// all of a user's tasks incl. archived, shaped like app.js expects.
// students' classroom tasks are brought up to date first
function get_tasks_for_user($conn, $userId, $role = null)
{
    if ($role === 'student') {
        sync_class_tasks($conn, (int) $userId);
    }

    $sql = 'SELECT t.id, t.title, t.subject, t.description, t.due_date, t.priority,
                   t.status, t.estimated_minutes, t.tags, t.reminder_date, t.created_at,
                   t.classroom_assignment_id, ct.classroom_id
            FROM tasks t
            LEFT JOIN classroom_tasks ct
              ON t.classroom_assignment_id IS NOT NULL
             AND ct.id = CAST(SUBSTRING(t.classroom_assignment_id, ' . (strlen(CLASS_TASK_PREFIX) + 1) . ') AS UNSIGNED)
            WHERE t.user_id = ?
            ORDER BY t.created_at DESC';
    $stmt = mysqli_prepare($conn, $sql);
    mysqli_stmt_bind_param($stmt, 'i', $userId);
    mysqli_stmt_execute($stmt);
    $result = mysqli_stmt_get_result($stmt);
    $rows = mysqli_fetch_all($result, MYSQLI_ASSOC);

    // status history for those tasks
    $sql = 'SELECT h.task_id, h.previous_status, h.next_status,
                   h.action_label, h.changed_at
            FROM task_history h
            JOIN tasks t ON t.id = h.task_id
            WHERE t.user_id = ?
            ORDER BY h.changed_at ASC';
    $stmt = mysqli_prepare($conn, $sql);
    mysqli_stmt_bind_param($stmt, 'i', $userId);
    mysqli_stmt_execute($stmt);
    $result = mysqli_stmt_get_result($stmt);
    $historyRows = mysqli_fetch_all($result, MYSQLI_ASSOC);

    // group history by task
    $historyByTask = [];
    foreach ($historyRows as $h) {
        $historyByTask[$h['task_id']][] = [
            'timestamp'      => str_replace(' ', 'T', $h['changed_at']),
            'previousStatus' => $h['previous_status'],
            'nextStatus'     => $h['next_status'],
            'actionLabel'    => $h['action_label'] ?? '',
        ];
    }

    // build what app.js needs
    $tasks = [];
    foreach ($rows as $row) {
        $tasks[] = [
            'id'               => 'TASK-' . $row['id'],
            'title'            => $row['title'],
            'subject'          => $row['subject'],
            'description'      => $row['description'] ?? '',
            'dueDate'          => $row['due_date'] ?? '',
            'priority'         => $row['priority'],
            'status'           => $row['status'],
            'createdAt'        => str_replace(' ', 'T', $row['created_at']),
            'estimatedMinutes' => (int) $row['estimated_minutes'],
            'tags'             => ($row['tags'] ?? '') === '' ? [] : explode(',', $row['tags']),
            'hasReminder'      => $row['reminder_date'] !== null,
            'reminderDate'     => $row['reminder_date'],
            'workflowHistory'  => $historyByTask[$row['id']] ?? [],
        ] + ($row['classroom_assignment_id'] === null ? [] : [
            // a classroom task: the teacher's details are read-only here
            'classroomAssignmentId' => $row['classroom_assignment_id'],
            'classroomId'           => $row['classroom_id'] === null ? null : (int) $row['classroom_id'],
        ]);
    }

    return $tasks;
}
