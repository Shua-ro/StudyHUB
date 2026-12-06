<?php
// Files page: every submission attachment the signed-in user is allowed to see.
//   GET  ?q=&type=&class_id=&sort=&page=     list (student: own, teacher: their classes, admin: all)
//   POST {action: 'delete', id, reason}      student: own file before grading
//                                            admin: any student's file, with a reason (moderation)
// downloads and previews go through api/submission_file.php
ob_start();
ini_set('display_errors', '0');

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/submission_files.php';
require __DIR__ . '/../includes/avatars.php';
require __DIR__ . '/../includes/notifications.php';

header('Content-Type: application/json; charset=utf-8');

const FILES_PAGE_SIZE = 24;

// file type groups for the filter chips, by extension
const FILE_TYPE_GROUPS = [
    'image' => ['png', 'jpg', 'jpeg', 'gif', 'webp'],
    'pdf'   => ['pdf'],
    'doc'   => ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'md'],
    'code'  => ['py', 'java', 'c', 'cpp', 'h', 'cs', 'js', 'ts', 'html', 'css', 'php', 'sql', 'json', 'csv'],
    'zip'   => ['zip', 'rar', '7z'],
];

function reply($data, $code = 200)
{
    if (ob_get_length()) {
        ob_clean();
    }
    http_response_code($code);
    echo json_encode($data);
    exit;
}

// a refused permission check: logged like admin.php's require_permission
function refuse_permission(array $user, string $action, ?int $targetId, string $reason): void
{
    log_security_event('PERMISSION_DENIED', (int) $user['id'], $targetId, "$action: $reason");
    reply(['ok' => false, 'message' => $reason], 403);
}

function file_type_of($name)
{
    $ext = strtolower(pathinfo((string) $name, PATHINFO_EXTENSION));
    foreach (FILE_TYPE_GROUPS as $type => $exts) {
        if (in_array($ext, $exts, true)) {
            return $type;
        }
    }
    return 'other';
}

function rows_of($conn, $sql, $types = '', $params = [])
{
    $stmt = mysqli_prepare($conn, $sql);
    if ($types !== '') {
        mysqli_stmt_bind_param($stmt, $types, ...$params);
    }
    mysqli_stmt_execute($stmt);
    $rows = mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);
    mysqli_stmt_close($stmt);
    return $rows;
}

try {
    $user = current_user();
    if (!$user) {
        reply(['ok' => false, 'message' => 'You are not logged in.'], 401);
    }
    ensure_submission_files_table($conn);
    ensure_avatar_column($conn);

    $userId  = (int) $user['id'];
    $role    = (string) ($user['role'] ?? 'student');

    // moderators see the content of the roles the matrix lets them view (content.view:
    // lower rank only). change the matrix in includes/permissions.php and this follows
    $viewRoles = array_values(array_filter(
        array_keys(ROLE_RANK),
        fn ($r) => permission_denied($user, 'content.view', ['id' => 0, 'role' => $r]) === null
    ));
    $isAdmin = $viewRoles !== [];

    // which files this person may see at all
    if ($isAdmin) {
        $scopeSql = 'u.role IN (' . implode(',', array_fill(0, count($viewRoles), '?')) . ')';
        $scopeTypes = str_repeat('s', count($viewRoles));
        $scopeParams = $viewRoles;
    } elseif ($role === 'teacher') {
        $scopeSql = 'c.teacher_id = ?';
        $scopeTypes = 'i';
        $scopeParams = [$userId];
    } else {
        $scopeSql = 'cs.student_id = ?';
        $scopeTypes = 'i';
        $scopeParams = [$userId];
    }

    $from = 'FROM classroom_submission_files f
             INNER JOIN classroom_submissions cs ON cs.id = f.submission_id
             INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
             INNER JOIN classrooms c ON c.id = ct.classroom_id
             INNER JOIN users u ON u.id = cs.student_id';

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $q       = mb_substr(trim((string) ($_GET['q'] ?? '')), 0, 100);
        $type    = (string) ($_GET['type'] ?? '');
        $classId = (int) ($_GET['class_id'] ?? 0);
        $sort    = (string) ($_GET['sort'] ?? 'new');
        $page    = max(1, (int) ($_GET['page'] ?? 1));

        $where = [$scopeSql];
        $types = $scopeTypes;
        $params = $scopeParams;

        if ($q !== '') {
            $like = '%' . addcslashes($q, '%_\\') . '%';
            // students only search their own stuff, so no need to match on the student's name
            if ($role === 'student') {
                $where[] = '(f.file_name LIKE ? OR ct.title LIKE ?)';
                $types .= 'ss';
                array_push($params, $like, $like);
            } else {
                $where[] = '(f.file_name LIKE ? OR ct.title LIKE ? OR u.display_name LIKE ?)';
                $types .= 'sss';
                array_push($params, $like, $like, $like);
            }
        }
        if (isset(FILE_TYPE_GROUPS[$type])) {
            $exts = FILE_TYPE_GROUPS[$type];
            $where[] = "LOWER(SUBSTRING_INDEX(f.file_name, '.', -1)) IN (" . implode(',', array_fill(0, count($exts), '?')) . ')';
            $types .= str_repeat('s', count($exts));
            array_push($params, ...$exts);
        }
        if ($classId > 0) {
            $where[] = 'c.id = ?';
            $types .= 'i';
            $params[] = $classId;
        }
        $whereSql = 'WHERE ' . implode(' AND ', $where);

        $orders = [
            'new'  => 'f.uploaded_at DESC, f.id DESC',
            'old'  => 'f.uploaded_at ASC, f.id ASC',
            'name' => 'f.file_name ASC, f.id ASC',
            'size' => 'f.file_size DESC, f.id DESC',
        ];
        $order = $orders[$sort] ?? $orders['new'];

        $total = (int) rows_of($conn, "SELECT COUNT(*) AS n $from $whereSql", $types, $params)[0]['n'];
        $pages = max(1, (int) ceil($total / FILES_PAGE_SIZE));
        $page  = min($page, $pages);
        $offset = ($page - 1) * FILES_PAGE_SIZE;

        $rows = rows_of(
            $conn,
            "SELECT f.id, f.file_name, f.file_size, f.uploaded_at,
                    cs.id AS submission_id, cs.status, cs.student_id,
                    u.display_name AS student_name, u.avatar_path, u.role AS owner_role,
                    ct.title AS task_title, c.id AS class_id, c.title AS class_title, c.class_code
             $from $whereSql
             ORDER BY $order
             LIMIT " . FILES_PAGE_SIZE . " OFFSET $offset",
            $types,
            $params
        );

        $files = array_map(function ($r) use ($role, $isAdmin, $userId, $user) {
            $graded = $r['status'] === 'graded';
            $own = (int) $r['student_id'] === $userId;
            return [
                'id'           => (int) $r['id'],
                'name'         => $r['file_name'],
                'size'         => (int) $r['file_size'],
                'type'         => file_type_of($r['file_name']),
                'uploadedAt'   => $r['uploaded_at'],
                'graded'       => $graded,
                'task'         => $r['task_title'],
                'classId'      => (int) $r['class_id'],
                'className'    => $r['class_title'],
                'classCode'    => $r['class_code'],
                'student'      => $role === 'student' ? null : [
                    'name'      => $r['student_name'],
                    'avatarUrl' => avatar_url($r['student_id'], $r['avatar_path']),
                ],
                // what the buttons should offer. the POST checks again
                'canDelete'    => $isAdmin
                    ? permission_denied($user, 'content.delete', ['id' => (int) $r['student_id'], 'role' => $r['owner_role']]) === null
                    : ($role === 'student' && $own && !$graded),
                'deleteNeedsReason' => $isAdmin,
            ];
        }, $rows);

        // totals for everything this person can see, ignoring the filters
        $byType = ['image' => [0, 0], 'pdf' => [0, 0], 'doc' => [0, 0], 'code' => [0, 0], 'zip' => [0, 0], 'other' => [0, 0]];
        foreach (rows_of($conn, "SELECT f.file_name, f.file_size $from WHERE $scopeSql", $scopeTypes, $scopeParams) as $r) {
            $t = file_type_of($r['file_name']);
            $byType[$t][0]++;
            $byType[$t][1] += (int) $r['file_size'];
        }
        $totalFiles = array_sum(array_column($byType, 0));
        $totalBytes = array_sum(array_column($byType, 1));

        // classes for the class filter
        if ($isAdmin) {
            $classes = rows_of($conn, 'SELECT id, title, class_code FROM classrooms ORDER BY title');
        } elseif ($role === 'teacher') {
            $classes = rows_of($conn, 'SELECT id, title, class_code FROM classrooms WHERE teacher_id = ? ORDER BY title', 'i', [$userId]);
        } else {
            $classes = rows_of(
                $conn,
                'SELECT c.id, c.title, c.class_code FROM classrooms c
                 INNER JOIN classroom_members cm ON cm.classroom_id = c.id
                 WHERE cm.student_id = ? ORDER BY c.title',
                'i',
                [$userId]
            );
        }

        $stats = [
            'files'  => $totalFiles,
            'bytes'  => $totalBytes,
            'byType' => array_map(fn ($v) => ['files' => $v[0], 'bytes' => $v[1]], $byType),
        ];
        if ($isAdmin) {
            $avatarBytes = 0;
            $avatarCount = 0;
            foreach (glob(avatar_dir() . '/*') ?: [] as $p) {
                if (is_file($p)) {
                    $avatarCount++;
                    $avatarBytes += filesize($p);
                }
            }
            $stats['avatars'] = ['files' => $avatarCount, 'bytes' => $avatarBytes];
            $free = @disk_free_space(submission_upload_dir());
            $stats['diskFree'] = $free === false ? null : (int) $free;
        }

        reply([
            'ok'      => true,
            'role'    => $role,
            'files'   => $files,
            'page'    => $page,
            'pages'   => $pages,
            'total'   => $total,
            'perPage' => FILES_PAGE_SIZE,
            'stats'   => $stats,
            'classes' => array_map(fn ($c) => ['id' => (int) $c['id'], 'title' => $c['title'], 'code' => $c['class_code']], $classes),
        ]);
    }

    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $in = json_decode(file_get_contents('php://input'), true);
        if (!is_array($in) || ($in['action'] ?? '') !== 'delete') {
            reply(['ok' => false, 'message' => 'Unknown action.'], 400);
        }
        $fileId = (int) ($in['id'] ?? 0);

        $found = rows_of(
            $conn,
            "SELECT f.id, f.file_path, f.file_name, f.submission_id, cs.status, cs.submission_text,
                    cs.student_id, ct.title AS task_title,
                    u.id AS owner_id, u.role AS owner_role, u.display_name AS owner_name
             $from WHERE f.id = ? AND $scopeSql LIMIT 1",
            'i' . $scopeTypes,
            array_merge([$fileId], $scopeParams)
        );
        if (!$found) {
            reply(['ok' => false, 'message' => 'That file no longer exists.'], 404);
        }
        $file = $found[0];
        $owner = ['id' => (int) $file['owner_id'], 'role' => $file['owner_role']];

        if ($isAdmin) {
            // same rule as admin.php moderation: lower-ranked accounts only, and a reason
            $denied = permission_denied($user, 'content.delete', $owner);
            if ($denied !== null) {
                refuse_permission($user, 'content.delete', $owner['id'], $denied);
            }
            $reason = trim((string) ($in['reason'] ?? ''));
            if (mb_strlen($reason) < 3) {
                reply(['ok' => false, 'message' => 'Give a reason of at least 3 characters.', 'field' => 'reason'], 400);
            }
            $reason = mb_substr($reason, 0, 300);
        } elseif ($role === 'student' && (int) $file['student_id'] === $userId) {
            if ($file['status'] === 'graded') {
                reply(['ok' => false, 'message' => 'This work is graded, so its files can\'t be removed.'], 403);
            }
            // a submission can't end up empty: it needs an answer or at least one file
            $others = (int) rows_of(
                $conn,
                'SELECT COUNT(*) AS n FROM classroom_submission_files WHERE submission_id = ? AND id <> ?',
                'ii',
                [(int) $file['submission_id'], $fileId]
            )[0]['n'];
            if ($others === 0 && trim((string) $file['submission_text']) === '') {
                reply(['ok' => false, 'message' => 'This is the only thing in your submission. Open the task and replace it instead.'], 409);
            }
        } else {
            // e.g. a teacher: they can see their classes' files but not remove them
            refuse_permission($user, 'content.delete', $owner['id'], 'You can\'t remove this file.');
        }

        mysqli_begin_transaction($conn);
        $stmt = mysqli_prepare($conn, 'DELETE FROM classroom_submission_files WHERE id = ?');
        mysqli_stmt_bind_param($stmt, 'i', $fileId);
        mysqli_stmt_execute($stmt);

        $entityId = 'FILE-' . $fileId;
        $stmt = mysqli_prepare($conn,
            'INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)');
        if ($isAdmin) {
            // shows in the student's own activity, so they know what happened
            $action = 'MODERATION_DELETE';
            $details = "Removed by an administrator: \"{$file['file_name']}\" from \"{$file['task_title']}\" (reason: $reason)";
            $ownerId = (int) $file['owner_id'];
            $entityType = 'file';
            mysqli_stmt_bind_param($stmt, 'issss', $ownerId, $action, $entityType, $entityId, $details);
        } else {
            $action = 'DELETE';
            $details = "Removed file \"{$file['file_name']}\" from \"{$file['task_title']}\"";
            $entityType = 'file';
            mysqli_stmt_bind_param($stmt, 'issss', $userId, $action, $entityType, $entityId, $details);
        }
        mysqli_stmt_execute($stmt);
        if ($isAdmin) {
            log_security_event('CONTENT_DELETED', $userId, (int) $file['owner_id'],
                "Removed file $entityId \"{$file['file_name']}\" (reason: $reason)");
        }
        mysqli_commit($conn);

        delete_submission_file($file['file_path']);

        if ($isAdmin) {
            notify_users($conn, [(int) $file['owner_id']], 'content_removed',
                "An administrator removed your file \"{$file['file_name']}\"",
                "From \"{$file['task_title']}\". Reason: $reason",
                'files', $userId, 'file', $entityId);
        }

        reply(['ok' => true, 'message' => $isAdmin
            ? "\"{$file['file_name']}\" was removed. {$file['owner_name']} will see a note in their activity."
            : "\"{$file['file_name']}\" was removed."]);
    }

    reply(['ok' => false, 'message' => 'Method not allowed.'], 405);
} catch (Throwable $e) {
    if (isset($conn)) {
        @mysqli_rollback($conn);
    }
    error_log('api/files.php error: ' . $e->getMessage());
    reply(['ok' => false, 'message' => 'Something went wrong. Try again.'], 500);
}
