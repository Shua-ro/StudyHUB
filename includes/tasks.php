<?php

require_once __DIR__ . '/db.php';

// a student's own to-do list. class work is not in here: it lives in classroom_submissions
// and its status is set by the class rules (includes/class_work.php), never by the student.

require_once __DIR__ . '/class_work.php';

// older databases were created before field edits were kept in the history
function ensure_task_history_details($conn)
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    $res = mysqli_query($conn, "SHOW COLUMNS FROM task_history LIKE 'details'");
    $exists = $res && mysqli_num_rows($res) > 0;
    if ($res instanceof mysqli_result) {
        mysqli_free_result($res);
    }
    if (!$exists) {
        mysqli_query($conn, 'ALTER TABLE task_history ADD COLUMN details VARCHAR(500) NULL AFTER action_label');
    }
}

// all of a user's tasks incl. archived, shaped like app.js expects
function get_tasks_for_user($conn, $userId, $role = null)
{
    ensure_task_history_details($conn);
    ensure_class_rules_schema($conn);   // also moves old class copies out of personal lists

    $sql = 'SELECT t.id, t.title, t.subject, t.description, t.due_date, t.priority,
                   t.status, t.estimated_minutes, t.tags, t.reminder_date, t.created_at
            FROM tasks t
            WHERE t.user_id = ? AND t.classroom_assignment_id IS NULL
            ORDER BY t.created_at DESC';
    $stmt = mysqli_prepare($conn, $sql);
    mysqli_stmt_bind_param($stmt, 'i', $userId);
    mysqli_stmt_execute($stmt);
    $result = mysqli_stmt_get_result($stmt);
    $rows = mysqli_fetch_all($result, MYSQLI_ASSOC);

    // status history for those tasks
    $sql = 'SELECT h.task_id, h.previous_status, h.next_status,
                   h.action_label, h.details, h.changed_at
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
            'details'        => $h['details'] ?? '',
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
        ];
    }

    return $tasks;
}

// escape % and _ for LIKE
function like_escape($value)
{
    return addcslashes($value, '%_\\');
}

// search the user's tasks. every word has to show up somewhere (title, subject, desc, tags, etc).
// ranking: title starts with > title word > title anywhere > subject > rest, then due date.
// returns ['ids' => [...], 'archived' => count]
function search_tasks($conn, $userId, $query)
{
    $query  = str_replace(['-', '_'], ' ', $query);
    $tokens = array_slice(preg_split('/\s+/u', trim($query), -1, PREG_SPLIT_NO_EMPTY), 0, 8);
    if (!$tokens) {
        return ['ids' => [], 'archived' => 0];
    }

    $scoreParts = [];
    $scoreParams = [];
    $where = ['user_id = ?'];
    $whereParams = [$userId];

    foreach ($tokens as $token) {
        $safe = like_escape($token);
        $anywhere = '%' . $safe . '%';

        $scoreParts[] = 'CASE WHEN title LIKE ? THEN 100 WHEN title LIKE ? THEN 80
                              WHEN title LIKE ? THEN 60 WHEN subject LIKE ? THEN 30 ELSE 10 END';
        array_push($scoreParams, $safe . '%', '% ' . $safe . '%', $anywhere, $anywhere);

        $where[] = "(title LIKE ? OR subject LIKE ? OR description LIKE ? OR tags LIKE ?
                     OR priority LIKE ? OR status LIKE ? OR CAST(due_date AS CHAR) LIKE ?
                     OR CONCAT('TASK ', id) LIKE ?)";
        array_push($whereParams, ...array_fill(0, 8, $anywhere));
    }

    $sql = 'SELECT id, status, (' . implode(' + ', $scoreParts) . ') AS score
            FROM tasks
            WHERE ' . implode(' AND ', $where) . '
            ORDER BY score DESC, due_date IS NULL, due_date ASC, id ASC
            LIMIT 500';

    $params = array_merge($scoreParams, $whereParams);
    $types  = str_repeat('s', count($scoreParams)) . 'i' . str_repeat('s', count($whereParams) - 1);

    $stmt = mysqli_prepare($conn, $sql);
    mysqli_stmt_bind_param($stmt, $types, ...$params);
    mysqli_stmt_execute($stmt);
    $rows = mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);

    $ids = [];
    $archived = 0;
    foreach ($rows as $row) {
        if ($row['status'] === 'Archived') {
            $archived++;
        } else {
            $ids[] = 'TASK-' . $row['id'];
        }
    }
    return ['ids' => $ids, 'archived' => $archived];
}
