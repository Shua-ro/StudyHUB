<?php
// task create/update/status/delete (delete = archived only). JSON in, JSON out

require __DIR__ . '/../includes/auth.php';
require_once __DIR__ . '/../includes/db.php';
require_once __DIR__ . '/../includes/tasks.php';   // search_tasks()
require_once __DIR__ . '/../includes/task_rules.php';   // validation, status workflow, audit text

header('Content-Type: application/json; charset=utf-8');

function reply($data, $code = 200)
{
    http_response_code($code);
    echo json_encode($data);
    exit;
}

// "TASK-12" -> 12
function task_number($id)
{
    return (int) str_replace('TASK-', '', (string) $id);
}

// only returns it if it's theirs, otherwise null
function find_task($conn, $taskId, $userId)
{
    $stmt = mysqli_prepare($conn,
        'SELECT id, title, subject, description, due_date, priority, status, classroom_assignment_id
         FROM tasks WHERE id = ? AND user_id = ?');
    mysqli_stmt_bind_param($stmt, 'ii', $taskId, $userId);
    mysqli_stmt_execute($stmt);
    $result = mysqli_stmt_get_result($stmt);
    return mysqli_fetch_assoc($result);
}

function write_audit($conn, $userId, $action, $entityType, $entityId, $details = '')
{
    $stmt = mysqli_prepare($conn,
        'INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)');
    mysqli_stmt_bind_param($stmt, 'issss', $userId, $action, $entityType, $entityId, $details);
    mysqli_stmt_execute($stmt);
}

$user = api_user();
$userId = (int) $user['id'];

// search (GET ?q=...)
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $q = mb_substr(trim((string) ($_GET['q'] ?? '')), 0, 100);
    try {
        $found = search_tasks($conn, $userId, $q);
    } catch (Throwable $e) {
        error_log('api/tasks.php search: ' . $e->getMessage());
        reply(['ok' => false, 'message' => 'Search failed.'], 500);
    }
    reply(['ok' => true, 'query' => $q, 'ids' => $found['ids'], 'archived' => $found['archived']]);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    reply(['ok' => false, 'message' => 'Use GET to search or POST to save.'], 405);
}

$input = json_decode(file_get_contents('php://input'), true);
if (!is_array($input)) {
    reply(['ok' => false, 'message' => 'Bad data.'], 400);
}

$action     = $input['action'] ?? '';
$priorities = TASK_PRIORITIES;
$statuses   = TASK_STATUSES;

try {

    // create
    if ($action === 'create') {
        $t = $input['task'] ?? [];

        $title   = mb_substr(trim($t['title'] ?? ''), 0, 100);
        $subject = mb_substr(trim($t['subject'] ?? ''), 0, 80);
        if ($title === '' || $subject === '') {
            reply(['ok' => false, 'message' => 'Title and subject are required.'], 400);
        }

        $description = (string) ($t['description'] ?? '');
        try {
            $dueDate  = clean_task_date($t['dueDate'] ?? null, 'The due date');
            $reminder = clean_task_date($t['reminderDate'] ?? null, 'The reminder date');
            $minutes  = clean_task_minutes($t['estimatedMinutes'] ?? null);
        } catch (InvalidArgumentException $e) {
            reply(['ok' => false, 'message' => $e->getMessage()], 400);
        }
        $priority    = in_array($t['priority'] ?? '', $priorities, true) ? $t['priority'] : 'Medium';
        $tags        = is_array($t['tags'] ?? null) ? mb_substr(implode(',', $t['tags']), 0, 255) : null;

        $sql = 'INSERT INTO tasks
                  (user_id, title, subject, description, due_date, priority, estimated_minutes, tags, reminder_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
        $stmt = mysqli_prepare($conn, $sql);
        mysqli_stmt_bind_param($stmt, 'isssssiss',
            $userId, $title, $subject, $description, $dueDate, $priority, $minutes, $tags, $reminder);
        mysqli_stmt_execute($stmt);

        $newId = 'TASK-' . mysqli_insert_id($conn);
        write_audit($conn, $userId, 'CREATE', 'task', $newId, $title);
        reply(['ok' => true, 'id' => $newId]);
    }

    // update details
    if ($action === 'update') {
        $taskId = task_number($input['id'] ?? '');
        $task = find_task($conn, $taskId, $userId);
        if (!$task) {
            reply(['ok' => false, 'message' => 'Task not found.'], 404);
        }

        $u = $input['updates'] ?? [];

        // a classroom task: the teacher owns the rest, the student only sets priority
        if ($task['classroom_assignment_id'] !== null) {
            $priority = in_array($u['priority'] ?? '', $priorities, true) ? $u['priority'] : 'Medium';
            $stmt = mysqli_prepare($conn, 'UPDATE tasks SET priority = ? WHERE id = ? AND user_id = ?');
            mysqli_stmt_bind_param($stmt, 'sii', $priority, $taskId, $userId);
            mysqli_stmt_execute($stmt);
            write_audit($conn, $userId, 'UPDATE', 'task', 'TASK-' . $taskId,
                describe_task_changes(['priority' => $task['priority']], ['priority' => $priority]));
            reply(['ok' => true]);
        }

        $title   = mb_substr(trim($u['title'] ?? ''), 0, 100);
        $subject = mb_substr(trim($u['subject'] ?? ''), 0, 80);
        if ($title === '' || $subject === '') {
            reply(['ok' => false, 'message' => 'Title and subject are required.'], 400);
        }
        $description = (string) ($u['description'] ?? '');
        try {
            $dueDate = clean_task_date($u['dueDate'] ?? null, 'The due date');
            if (array_key_exists('estimatedMinutes', $u)) {
                clean_task_minutes($u['estimatedMinutes']);   // not stored on edit, but a bad value is still a bad request
            }
        } catch (InvalidArgumentException $e) {
            reply(['ok' => false, 'message' => $e->getMessage()], 400);
        }
        $priority    = in_array($u['priority'] ?? '', $priorities, true) ? $u['priority'] : 'Medium';

        $sql = 'UPDATE tasks
                SET title = ?, subject = ?, description = ?, due_date = ?, priority = ?
                WHERE id = ? AND user_id = ?';
        $stmt = mysqli_prepare($conn, $sql);
        mysqli_stmt_bind_param($stmt, 'sssssii',
            $title, $subject, $description, $dueDate, $priority, $taskId, $userId);
        mysqli_stmt_execute($stmt);

        $entityId = 'TASK-' . $taskId;
        $changes = describe_task_changes(
            ['title' => $task['title'], 'subject' => $task['subject'], 'description' => $task['description'],
             'due' => $task['due_date'], 'priority' => $task['priority']],
            ['title' => $title, 'subject' => $subject, 'description' => $description,
             'due' => $dueDate, 'priority' => $priority]
        );
        write_audit($conn, $userId, 'UPDATE', 'task', $entityId, $changes);

        // one history row per save that changed something (the status stays as it is)
        if ($changes !== 'No changes') {
            ensure_task_history_details($conn);
            $details = mb_substr($changes, 0, 500);
            $stmt = mysqli_prepare($conn,
                "INSERT INTO task_history (task_id, previous_status, next_status, action_label, details)
                 VALUES (?, ?, ?, 'Edited', ?)");
            mysqli_stmt_bind_param($stmt, 'isss', $taskId, $task['status'], $task['status'], $details);
            mysqli_stmt_execute($stmt);
        }
        reply(['ok' => true]);
    }

    // change status
    if ($action === 'status') {
        $taskId = task_number($input['id'] ?? '');
        $task = find_task($conn, $taskId, $userId);
        if (!$task) {
            reply(['ok' => false, 'message' => 'Task not found.'], 404);
        }

        $next = $input['status'] ?? '';
        if (!in_array($next, $statuses, true)) {
            reply(['ok' => false, 'message' => 'Bad status.'], 400);
        }
        $previous = $task['status'];
        $label    = mb_substr((string) ($input['actionLabel'] ?? ''), 0, 60);

        // a classroom task moves to In review / Done when work is turned in / graded.
        // by hand the student can only start it, put it back, or archive it once graded
        $classMoves = ['To do>In progress', 'In progress>To do', 'Done>Archived'];
        if ($task['classroom_assignment_id'] !== null && !in_array("$previous>$next", $classMoves, true)) {
            reply(['ok' => false, 'message' => 'Turn in your work in Classroom; this task moves on its own when you do.'], 409);
        }

        // a personal task follows the same workflow as the checklist screen (TRANSITION_MATRIX in js/app.js)
        if ($task['classroom_assignment_id'] === null && !allowed_task_transition($previous, $next)) {
            reply(['ok' => false, 'message' => "A task can't go from \"$previous\" to \"$next\"."], 409);
        }

        $stmt = mysqli_prepare($conn, 'UPDATE tasks SET status = ? WHERE id = ? AND user_id = ?');
        mysqli_stmt_bind_param($stmt, 'sii', $next, $taskId, $userId);
        mysqli_stmt_execute($stmt);

        // history entry
        $stmt = mysqli_prepare($conn,
            'INSERT INTO task_history (task_id, previous_status, next_status, action_label) VALUES (?, ?, ?, ?)');
        mysqli_stmt_bind_param($stmt, 'isss', $taskId, $previous, $next, $label);
        mysqli_stmt_execute($stmt);

        $entityId = 'TASK-' . $taskId;
        $auditAction = ($next === 'Archived') ? 'ARCHIVE' : 'STATUS_CHANGE';
        write_audit($conn, $userId, $auditAction, 'task', $entityId, "$previous → $next ($label)");

        reply(['ok' => true]);
    }

    // delete an archived task (permanent)
    if ($action === 'delete') {
        $taskId = task_number($input['id'] ?? '');
        $task = find_task($conn, $taskId, $userId);
        if (!$task) {
            reply(['ok' => false, 'message' => 'Task not found.'], 404);
        }
        // only archived stuff can be deleted, active tasks have to be done + archived first
        if ($task['status'] !== 'Archived') {
            reply(['ok' => false, 'message' => 'Only archived tasks can be deleted.'], 409);
        }
        // it would come straight back while the class still has it
        if ($task['classroom_assignment_id'] !== null) {
            reply(['ok' => false, 'message' => "Classroom tasks stay while they're in your class."], 409);
        }

        // history rows get cascaded
        $stmt = mysqli_prepare($conn, 'DELETE FROM tasks WHERE id = ? AND user_id = ?');
        mysqli_stmt_bind_param($stmt, 'ii', $taskId, $userId);
        mysqli_stmt_execute($stmt);

        $entityId = 'TASK-' . $taskId;
        write_audit($conn, $userId, 'DELETE', 'task', $entityId, 'Deleted archived task: ' . $task['title']);
        reply(['ok' => true]);
    }

    reply(['ok' => false, 'message' => 'Unknown action.'], 400);

} catch (Exception $e) {
    error_log('api/tasks.php error: ' . $e->getMessage());
    reply(['ok' => false, 'message' => 'Database error.'], 500);
}
