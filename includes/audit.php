<?php

require_once __DIR__ . '/db.php';

// names for audit_log targets, so people see "Midterm & Finals System" instead of "TASK-12".
// takes rows with entity_type + entity_id, returns ["type|ID" => name]. rows whose item was
// deleted since just get no name (the caller falls back to the kind of item)
function audit_target_names($conn, array $rows)
{
    // entity_type => [id prefix, SQL that maps numeric ids to a name]
    $sources = [
        'task'                 => ['TASK-',  'SELECT id, title AS name FROM tasks WHERE id IN (%s)'],
        'classroom_task'       => ['CTASK-', 'SELECT id, title AS name FROM classroom_tasks WHERE id IN (%s)'],
        'classroom'            => ['CLASS-', 'SELECT id, title AS name FROM classrooms WHERE id IN (%s)'],
        'classroom_post'       => ['POST-',  'SELECT id, title AS name FROM classroom_posts WHERE id IN (%s)'],
        'classroom_submission' => ['CSUB-',  'SELECT s.id, t.title AS name FROM classroom_submissions s
                                              JOIN classroom_tasks t ON t.id = s.task_id WHERE s.id IN (%s)'],
        'file'                 => ['FILE-',  'SELECT id, file_name AS name FROM classroom_submission_files WHERE id IN (%s)'],
    ];

    $wanted = [];
    foreach ($rows as $r) {
        $type = (string) ($r['entity_type'] ?? '');
        $id = (string) ($r['entity_id'] ?? '');
        if (!isset($sources[$type]) || strpos($id, $sources[$type][0]) !== 0) {
            continue;
        }
        $num = (int) substr($id, strlen($sources[$type][0]));
        if ($num > 0) {
            $wanted[$type][$num] = true;
        }
    }

    $names = [];
    foreach ($wanted as $type => $ids) {
        [$prefix, $sql] = $sources[$type];
        $list = implode(',', array_map('intval', array_keys($ids)));   // ints only, safe to inline
        try {
            $result = mysqli_query($conn, sprintf($sql, $list));
            while ($result && ($row = mysqli_fetch_assoc($result))) {
                $names[$type . '|' . $prefix . $row['id']] = $row['name'];
            }
        } catch (Throwable $e) {
            // a missing table on an old database shouldn't break the log page
        }
    }
    return $names;
}

// user's audit log, newest first, max 200
function get_audit_for_user($conn, $userId, $limit = 200)
{
    $sql = 'SELECT id, action, entity_type, entity_id, details, created_at
            FROM audit_log
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT ?';
    $stmt = mysqli_prepare($conn, $sql);
    mysqli_stmt_bind_param($stmt, 'ii', $userId, $limit);
    mysqli_stmt_execute($stmt);
    $result = mysqli_stmt_get_result($stmt);
    $rows = mysqli_fetch_all($result, MYSQLI_ASSOC);

    $names = audit_target_names($conn, $rows);
    $audit = [];
    foreach ($rows as $row) {
        $audit[] = [
            'id'        => (int) $row['id'],
            'timestamp' => str_replace(' ', 'T', $row['created_at']),
            // everything in your own trail is you, except moderation stuff
            'actor'     => $row['action'] === 'MODERATION_DELETE' ? 'An administrator' : 'You',
            'action'    => $row['action'],
            'targetId'  => $row['entity_id'],
            'targetType' => $row['entity_type'],
            'targetName' => $names[$row['entity_type'] . '|' . $row['entity_id']] ?? null,
            'details'   => $row['details'] ?? '',
        ];
    }

    return $audit;
}