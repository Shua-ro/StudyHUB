<?php
ob_start();
ini_set('display_errors', '0');

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/db.php';
require __DIR__ . '/../includes/submission_files.php';
require __DIR__ . '/../includes/notifications.php';
require_once __DIR__ . '/../includes/deadline_sweep.php';   // assignment rules, class work rows, the sweep

header('Content-Type: application/json; charset=utf-8');

function reply($data, $code = 200)
{
    if (ob_get_length()) {
        ob_clean();
    }
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function fetch_all_rows($conn, $sql, $types = '', $params = [])
{
    $stmt = mysqli_prepare($conn, $sql);
    if (!$stmt) {
        throw new RuntimeException('Prepare failed: ' . mysqli_error($conn));
    }
    if ($types !== '' && !empty($params)) {
        mysqli_stmt_bind_param($stmt, $types, ...$params);
    }
    if (!mysqli_stmt_execute($stmt)) {
        $err = mysqli_stmt_error($stmt);
        mysqli_stmt_close($stmt);
        throw new RuntimeException('Execute failed: ' . $err);
    }

    $rows = [];
    if (function_exists('mysqli_stmt_get_result')) {
        $res = @mysqli_stmt_get_result($stmt);
        if ($res instanceof mysqli_result) {
            while ($row = mysqli_fetch_assoc($res)) {
                $rows[] = $row;
            }
            mysqli_free_result($res);
        }
    }
    mysqli_stmt_close($stmt);
    return $rows;
}

function run_exec($conn, $sql, $types = '', $params = [])
{
    $stmt = mysqli_prepare($conn, $sql);
    if (!$stmt) {
        throw new RuntimeException('Prepare failed: ' . mysqli_error($conn));
    }
    if ($types !== '' && !empty($params)) {
        mysqli_stmt_bind_param($stmt, $types, ...$params);
    }
    if (!mysqli_stmt_execute($stmt)) {
        $err = mysqli_stmt_error($stmt);
        mysqli_stmt_close($stmt);
        throw new RuntimeException('Execute failed: ' . $err);
    }
    $info = [
        'affected_rows' => mysqli_stmt_affected_rows($stmt),
        'insert_id'     => mysqli_insert_id($conn),
    ];
    mysqli_stmt_close($stmt);
    return $info;
}

function write_audit($conn, $userId, $action, $entityType, $entityId, $details = '')
{
    try {
        run_exec(
            $conn,
            'INSERT INTO audit_log (user_id, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?)',
            'issss',
            [$userId, $action, $entityType, $entityId, $details]
        );
    } catch (Throwable $e) {
        // don't care if the audit log fails
    }
}

// 85.00 -> "85", 92.50 -> "92.5"
function score_text($n)
{
    return rtrim(rtrim(number_format((float) $n, 2, '.', ''), '0'), '.');
}

function clean_date_or_null($value)
{
    $value = trim((string) $value);
    if ($value === '') {
        return null;
    }
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) ? $value : false;
}

// the deadline and late rules from the teacher's form.
// due_at is "YYYY-MM-DDTHH:MM"; an older form sending only due_date gets the end of that day.
// returns [due_at, due_date, late_policy, late_penalty_pct] or replies with the problem
function read_deadline_input(array $in): array
{
    try {
        $dueAt = clean_due_at($in['due_at'] ?? '');
        if ($dueAt === null && ($in['due_date'] ?? '') !== '') {
            $day = clean_date_or_null($in['due_date']);
            if ($day === false) {
                throw new InvalidArgumentException('Due date must be YYYY-MM-DD.');
            }
            $dueAt = $day . ' 23:59:59';
        }
        $policy = clean_late_policy($in['late_policy'] ?? '');
        $pct    = clean_penalty_pct($in['late_penalty_pct'] ?? '');
    } catch (InvalidArgumentException $e) {
        reply(['ok' => false, 'message' => $e->getMessage()], 400);
    }
    return [$dueAt, $dueAt === null ? null : substr($dueAt, 0, 10), $policy, $pct];
}

// the grade category from the teacher's form: null (none), or one of this class's own categories.
// anything else replies 400
function read_category_id($conn, array $in, int $classroomId): ?int
{
    $value = $in['category_id'] ?? null;
    if ($value === null || $value === '' || $value === 'null') {
        return null;
    }
    if (!is_numeric($value) || (int) $value <= 0 || (string) (int) $value !== trim((string) $value)) {
        reply(['ok' => false, 'message' => 'Choose one of this class\'s grade categories.'], 400);
    }
    $found = fetch_all_rows($conn, 'SELECT id FROM grade_categories WHERE id = ? AND classroom_id = ? LIMIT 1',
        'ii', [(int) $value, $classroomId]);
    if (!$found) {
        reply(['ok' => false, 'message' => 'That grade category is not in this class.'], 400);
    }
    return (int) $value;
}

// "Due Dec 18, 5:00 PM · late work loses 10% a day" for notifications
function deadline_text(?string $dueAt, string $policy, int $pct): string
{
    if ($dueAt === null) {
        return 'No due date';
    }
    $rule = ['accept' => 'late work accepted',
             'penalty' => "late work loses $pct% a day",
             'reject' => 'no late work'][$policy];
    return 'Due ' . date('M j, g:i A', strtotime($dueAt)) . ' · ' . $rule;
}

try {
    $user = current_user();
    if (!$user) {
        reply(['ok' => false, 'message' => 'You are not logged in.'], 401);
    }

    while (mysqli_more_results($conn)) {
        mysqli_next_result($conn);
        if ($extra = mysqli_use_result($conn)) {
            mysqli_free_result($extra);
        }
    }

    ensure_submission_files_table($conn);
    ensure_class_rules_schema($conn);
    maybe_run_deadline_sweep($conn);   // close any deadline that passed since the last check

    $userId  = (int) $user['id'];
    $role    = (string) ($user['role'] ?? 'student');
    $isStaff = in_array($role, ['teacher', 'admin', 'super_admin'], true);
    // class work belongs to the class's teacher. admins set classes up (api/classroom.php) and can
    // read the gradebook; a super admin corrects a grade on the record (api/gradebook.php)
    $isTeacher = $role === 'teacher';

    // the grader's text viewer: the first 200 KB of a text or code file turned in to this teacher's class
    if ($_SERVER['REQUEST_METHOD'] === 'GET' && ($_GET['action'] ?? '') === 'file_text') {
        if (!$isTeacher) {
            reply(['ok' => false, 'message' => 'Only the class\'s teacher can read this.'], 403);
        }
        $fileRows = fetch_all_rows(
            $conn,
            'SELECT f.file_path, f.file_name
             FROM classroom_submission_files f
             INNER JOIN classroom_submissions cs ON cs.id = f.submission_id
             INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
             INNER JOIN classrooms c ON c.id = ct.classroom_id
             WHERE f.id = ? AND c.teacher_id = ?
             LIMIT 1',
            'ii',
            [(int) ($_GET['id'] ?? 0), $userId]
        );
        $textPath = $fileRows ? submission_upload_dir() . '/' . basename($fileRows[0]['file_path']) : '';
        if (!$fileRows || !is_file($textPath)) {
            reply(['ok' => false, 'message' => 'File not found.'], 404);
        }
        $textExt = strtolower(pathinfo($fileRows[0]['file_name'], PATHINFO_EXTENSION));
        if (!in_array($textExt, SUBMISSION_PREVIEW_TEXT, true)) {
            reply(['ok' => false, 'message' => 'This file type can\'t be shown as text.'], 415);
        }
        $cap = 200 * 1024;
        $handle = fopen($textPath, 'rb');
        $text = (string) fread($handle, $cap);
        fclose($handle);
        if (!mb_check_encoding($text, 'UTF-8')) {
            // a cut in the middle of a character is fine; anything else is not text we can show
            $text = mb_convert_encoding($text, 'UTF-8', 'UTF-8');
        }
        reply(['ok' => true, 'name' => $fileRows[0]['file_name'], 'text' => $text,
            'truncated' => filesize($textPath) > $cap]);
    }

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $tasks = [];
        $submissions = [];
        $classrooms = [];
        $students = [];
        $analyticsBars = [];
        $totalStudents = 0;
        $activeAssignments = 0;
        $totalSubmissions = 0;
        $pendingReviews = 0;
        $submissionRate = '0%';
        $reviewRate = '0%';
        $averageGrade = '—';

        if ($isStaff) {
            if (in_array($role, ['admin', 'super_admin'], true)) {
                $classrooms = fetch_all_rows(
                    $conn,
                    'SELECT c.id, c.title, c.class_code, c.subject, c.section, c.teacher_id
                     FROM classrooms c
                     ORDER BY c.id DESC'
                );

                $tasks = fetch_all_rows(
                    $conn,
                    'SELECT ct.*, c.title AS classroom_title, c.class_code, u.display_name AS teacher_name,
                            (SELECT COUNT(*) FROM classroom_members cm WHERE cm.classroom_id = ct.classroom_id) AS class_student_count
                     FROM classroom_tasks ct
                     INNER JOIN classrooms c ON c.id = ct.classroom_id
                     LEFT JOIN users u ON u.id = ct.teacher_id
                     ORDER BY ct.id DESC'
                );

                $submissions = fetch_all_rows(
                    $conn,
                    'SELECT cs.*, ct.title AS task_title, ct.max_score, ct.due_date, ct.due_at, ct.late_policy, ct.late_penalty_pct,
                            c.id AS classroom_id, c.title AS classroom_title, c.class_code,
                            u.display_name AS student_name
                     FROM classroom_submissions cs
                     INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                     INNER JOIN classrooms c ON c.id = ct.classroom_id
                     INNER JOIN users u ON u.id = cs.student_id
                     INNER JOIN classroom_members cmx ON cmx.classroom_id = c.id AND cmx.student_id = cs.student_id
                     WHERE cs.status IN (\'submitted\', \'graded\')
                     ORDER BY cs.submitted_at DESC, cs.id DESC'
                );

                $students = fetch_all_rows(
                    $conn,
                    'SELECT cm.student_id AS id, u.display_name AS name,
                            cm.classroom_id, c.title AS classroom_title, c.class_code
                     FROM classroom_members cm
                     INNER JOIN classrooms c ON c.id = cm.classroom_id
                     INNER JOIN users u ON u.id = cm.student_id
                     ORDER BY u.display_name ASC, c.title ASC'
                );

                $stRows = fetch_all_rows(
                    $conn,
                    'SELECT COUNT(DISTINCT student_id) AS cnt FROM classroom_members'
                );
            } else {
                $classrooms = fetch_all_rows(
                    $conn,
                    'SELECT c.id, c.title, c.class_code, c.subject, c.section, c.teacher_id
                     FROM classrooms c
                     WHERE c.teacher_id = ?
                     ORDER BY c.id DESC',
                    'i',
                    [$userId]
                );

                $tasks = fetch_all_rows(
                    $conn,
                    'SELECT ct.*, c.title AS classroom_title, c.class_code, u.display_name AS teacher_name,
                            (SELECT COUNT(*) FROM classroom_members cm WHERE cm.classroom_id = ct.classroom_id) AS class_student_count
                     FROM classroom_tasks ct
                     INNER JOIN classrooms c ON c.id = ct.classroom_id
                     LEFT JOIN users u ON u.id = ct.teacher_id
                     WHERE c.teacher_id = ?
                     ORDER BY ct.id DESC',
                    'i',
                    [$userId]
                );

                $submissions = fetch_all_rows(
                    $conn,
                    'SELECT cs.*, ct.title AS task_title, ct.max_score, ct.due_date, ct.due_at, ct.late_policy, ct.late_penalty_pct,
                            c.id AS classroom_id, c.title AS classroom_title, c.class_code,
                            u.display_name AS student_name
                     FROM classroom_submissions cs
                     INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                     INNER JOIN classrooms c ON c.id = ct.classroom_id
                     INNER JOIN users u ON u.id = cs.student_id
                     INNER JOIN classroom_members cmx ON cmx.classroom_id = c.id AND cmx.student_id = cs.student_id
                     WHERE c.teacher_id = ? AND cs.status IN (\'submitted\', \'graded\')
                     ORDER BY cs.submitted_at DESC, cs.id DESC',
                    'i',
                    [$userId]
                );

                $students = fetch_all_rows(
                    $conn,
                    'SELECT cm.student_id AS id, u.display_name AS name,
                            cm.classroom_id, c.title AS classroom_title, c.class_code
                     FROM classroom_members cm
                     INNER JOIN classrooms c ON c.id = cm.classroom_id
                     INNER JOIN users u ON u.id = cm.student_id
                     WHERE c.teacher_id = ?
                     ORDER BY u.display_name ASC, c.title ASC',
                    'i',
                    [$userId]
                );

                $stRows = fetch_all_rows(
                    $conn,
                    'SELECT COUNT(DISTINCT cm.student_id) AS cnt
                     FROM classroom_members cm
                     INNER JOIN classrooms c ON c.id = cm.classroom_id
                     WHERE c.teacher_id = ?',
                    'i',
                    [$userId]
                );
            }

            $gradedCount = 0;
            $gradePctSum = 0.0;
            $gradePctCount = 0;
            $taskSubCounts = [];

            foreach ($submissions as $row) {
                $tid = (int) $row['task_id'];
                if (!isset($taskSubCounts[$tid])) {
                    $taskSubCounts[$tid] = 0;
                }
                $taskSubCounts[$tid]++;

                if ($row['status'] === 'graded') {
                    $gradedCount++;
                    if ($row['score'] !== null && (float) $row['max_score'] > 0) {
                        $gradePctSum += ((float) $row['score'] / (float) $row['max_score']) * 100.0;
                        $gradePctCount++;
                    }
                }
            }

            $totalStudents = (int) ($stRows[0]['cnt'] ?? 0);
            $activeAssignments = count($tasks);
            $totalSubmissions = count($submissions);
            $pendingReviews = max(0, $totalSubmissions - $gradedCount);

            $expectedTotal = 0;
            foreach ($tasks as $t) {
                $tid = (int) $t['id'];
                $cnt = (int) ($taskSubCounts[$tid] ?? 0);
                $classCount = (int) ($t['class_student_count'] ?? 0);
                $expectedTotal += $classCount;

                $pct = $classCount > 0 ? min(100, round(($cnt / $classCount) * 100)) : ($cnt > 0 ? 100 : 0);
                $analyticsBars[] = [
                    'task_id'         => $tid,
                    'classroom_id'    => (int) $t['classroom_id'],
                    'title'           => $t['title'],
                    'classroom_title' => $t['classroom_title'],
                    'class_code'      => $t['class_code'],
                    'submissions'     => $cnt,
                    'students'        => $classCount,
                    'percent'         => $pct,
                ];
            }

            if ($expectedTotal > 0) {
                $submissionRate = round(min(100, ($totalSubmissions / $expectedTotal) * 100)) . '%';
            } elseif ($totalSubmissions > 0) {
                $submissionRate = '100%';
            }

            if ($totalSubmissions > 0) {
                $reviewRate = round(($gradedCount / $totalSubmissions) * 100) . '%';
            }

            if ($gradePctCount > 0) {
                $averageGrade = round($gradePctSum / $gradePctCount, 1) . '%';
            }
        } else {
            $classrooms = fetch_all_rows(
                $conn,
                'SELECT c.id, c.title, c.class_code, c.subject, c.section, c.teacher_id
                 FROM classrooms c
                 INNER JOIN classroom_members cm ON cm.classroom_id = c.id
                 WHERE cm.student_id = ?
                 ORDER BY c.id DESC',
                'i',
                [$userId]
            );

            $tasks = fetch_all_rows(
                $conn,
                // every assignment has a row from the moment it's posted; submission_id is only
                // set once something was actually turned in
                'SELECT ct.*, c.title AS classroom_title, c.class_code,
                        IF(cs.status IN (\'submitted\', \'graded\'), cs.id, NULL) AS submission_id,
                        cs.id AS work_id, cs.submission_text,
                        COALESCE(cs.status, \'assigned\') AS submission_status,
                        cs.is_late, cs.days_late, cs.raw_score, cs.penalty_pct,
                        cs.score, cs.feedback, cs.submitted_at, cs.graded_at
                 FROM classroom_tasks ct
                 INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id
                 INNER JOIN classrooms c ON c.id = ct.classroom_id
                 LEFT JOIN classroom_submissions cs ON cs.task_id = ct.id AND cs.student_id = ?
                 WHERE cm.student_id = ?
                 ORDER BY ct.due_at IS NULL, ct.due_at ASC, ct.id DESC',
                'ii',
                [$userId, $userId]
            );

            // what the student can do now, decided by the rules, not by the page
            $now = db_now($conn);
            foreach ($tasks as &$row) {
                $timing = submission_timing($row['due_at'], $now, $row['late_policy']);
                $row['status_label'] = submission_status_label($row['submission_status'], (bool) $row['is_late']);
                $row['can_submit'] = can_update_submission($row['submission_status'], (bool) $row['is_late'], $timing['state']);
                $row['would_be_late'] = $timing['state'] === 'late';
            }
            unset($row);

            $filesBySub = files_for_submissions($conn, array_column($tasks, 'submission_id'));
            foreach ($tasks as &$row) {
                $row['files'] = $filesBySub[(int) $row['submission_id']] ?? [];
            }
            unset($row);

            foreach ($tasks as $row) {
                if ($row['submission_id'] !== null) {
                    $submissions[] = $row;
                }
            }
        }

        if ($isStaff) {
            $filesBySub = files_for_submissions($conn, array_column($submissions, 'id'));
            foreach ($submissions as &$row) {
                $row['files'] = $filesBySub[(int) $row['id']] ?? [];
            }
            unset($row);
        }

        // which grade category each task is in
        $categoryNames = [];
        $categoryIds = array_values(array_unique(array_map('intval', array_filter(array_column($tasks, 'category_id')))));
        if ($categoryIds) {
            foreach (fetch_all_rows($conn, 'SELECT id, name FROM grade_categories WHERE id IN (' . implode(',', $categoryIds) . ')') as $g) {
                $categoryNames[(int) $g['id']] = $g['name'];
            }
        }
        foreach ($tasks as &$row) {
            $row['category_id'] = $row['category_id'] === null ? null : (int) $row['category_id'];
            $row['category_name'] = $row['category_id'] === null ? null : ($categoryNames[$row['category_id']] ?? null);
        }
        unset($row);

        // what the teacher attached to each task (instructions, worksheets, slides)
        $filesByTask = files_for_tasks($conn, array_column($tasks, 'id'));
        foreach ($tasks as &$row) {
            $row['attachments'] = $filesByTask[(int) $row['id']] ?? [];
        }
        unset($row);

        reply([
            'ok'          => true,
            'role'        => $role,
            'classrooms'  => $classrooms,
            'students'    => $students,
            'tasks'       => $tasks,
            'submissions' => $submissions,
            'metrics'     => [
                'total_students'     => $totalStudents,
                'active_assignments' => $activeAssignments,
                'total_submissions'  => $totalSubmissions,
                'pending_reviews'    => $pendingReviews,
                'submission_rate'    => $submissionRate,
                'review_rate'        => $reviewRate,
                'average_grade'      => $averageGrade,
                'analytics_bars'     => $analyticsBars,
            ],
        ]);
    }

    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        // a request bigger than post_max_size arrives with $_POST and $_FILES both empty
        if (empty($_POST) && empty($_FILES) && stripos($_SERVER['CONTENT_TYPE'] ?? '', 'multipart/') === 0) {
            reply(['ok' => false, 'message' => 'Those files are too big to send at once. Try fewer or smaller files.'], 413);
        }

        // submissions with a file come in as multipart form data, everything else is JSON
        $in = isset($_POST['action']) ? $_POST : json_decode(file_get_contents('php://input'), true);
        if (!is_array($in)) {
            reply(['ok' => false, 'message' => 'Invalid request data.'], 400);
        }

        $action = (string) ($in['action'] ?? '');

        if ($action === 'create_task') {
            if (!$isTeacher) {
                reply(['ok' => false, 'message' => 'Only the class\'s teacher can create tasks.'], 403);
            }

            $classroomId = (int) ($in['classroom_id'] ?? 0);
            $title       = mb_substr(trim((string) ($in['title'] ?? '')), 0, 150);
            $description = trim((string) ($in['description'] ?? ''));
            [$dueAt, $dueDate, $latePolicy, $penaltyPct] = read_deadline_input($in);
            $maxScore    = isset($in['max_score']) && $in['max_score'] !== '' ? (float) $in['max_score'] : 100.0;

            if ($classroomId <= 0) {
                reply(['ok' => false, 'message' => 'Please select a class.'], 400);
            }
            if ($title === '') {
                reply(['ok' => false, 'message' => 'Task title is required.'], 400);
            }
            if ($description === '') {
                reply(['ok' => false, 'message' => 'Task instructions are required.'], 400);
            }
            if ($dueAt !== null && $dueAt <= db_now($conn)) {
                reply(['ok' => false, 'message' => 'The deadline has to be in the future.'], 400);
            }
            if ($maxScore <= 0 || $maxScore > 1000) {
                reply(['ok' => false, 'message' => 'Max score must be between 1 and 1000.'], 400);
            }

            // files for the students (a long PDF of instructions, a worksheet, slides)
            $uploads = uploaded_files_list('files');
            if (count($uploads) > SUBMISSION_MAX_FILES) {
                reply(['ok' => false, 'message' => 'You can attach up to ' . SUBMISSION_MAX_FILES . ' files. Put the rest in a ZIP.'], 400);
            }
            try {
                foreach ($uploads as $up) {
                    check_submission_upload($up);
                }
            } catch (InvalidArgumentException $e) {
                reply(['ok' => false, 'message' => $e->getMessage()], 400);
            }

            $ownRows = fetch_all_rows(
                $conn,
                'SELECT id FROM classrooms WHERE id = ? AND teacher_id = ? LIMIT 1',
                'ii',
                [$classroomId, $userId]
            );
            if (empty($ownRows)) {
                reply(['ok' => false, 'message' => 'You can only assign tasks to your own classes.'], 403);
            }
            $categoryId = read_category_id($conn, $in, $classroomId);

            // the task and its files together: a failed upload doesn't leave a task without them
            ensure_task_files_table($conn);
            $stored = [];
            mysqli_begin_transaction($conn);
            try {
                $ins = run_exec(
                    $conn,
                    'INSERT INTO classroom_tasks (classroom_id, teacher_id, title, description, due_date, due_at,
                                                  late_policy, late_penalty_pct, max_score, category_id)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    'iisssssidi',
                    [$classroomId, $userId, $title, $description, $dueDate, $dueAt, $latePolicy, $penaltyPct, $maxScore, $categoryId]
                );
                $newId = (int) $ins['insert_id'];
                create_assignment_rows($conn, $newId);   // every enrolled student now has it as Assigned

                foreach ($uploads as $up) {
                    $file = store_submission_upload($up);
                    $stored[] = $file[0];
                    run_exec(
                        $conn,
                        'INSERT INTO classroom_task_files (task_id, file_path, file_name, file_size) VALUES (?, ?, ?, ?)',
                        'issi',
                        [$newId, $file[0], $file[1], $file[2]]
                    );
                }
                mysqli_commit($conn);
            } catch (Throwable $e) {
                mysqli_rollback($conn);
                foreach ($stored as $f) {
                    delete_submission_file($f);
                }
                throw $e;
            }

            write_audit($conn, $userId, 'CREATE', 'classroom_task', 'CTASK-' . $newId,
                $title . ' (' . deadline_text($dueAt, $latePolicy, $penaltyPct) . ')');

            $class = fetch_all_rows($conn, 'SELECT title FROM classrooms WHERE id = ?', 'i', [$classroomId]);
            notify_users(
                $conn,
                class_student_ids($conn, $classroomId),
                'task_assigned',
                'New task in ' . ($class[0]['title'] ?? 'your class') . ': ' . $title,
                deadline_text($dueAt, $latePolicy, $penaltyPct)
                    . ($uploads ? ' · ' . count($uploads) . (count($uploads) === 1 ? ' file' : ' files') : ''),
                'student-classroom/class/' . $classroomId . '/task/' . $newId,
                $userId,
                'classroom_task',
                'CTASK-' . $newId
            );
            reply(['ok' => true, 'id' => $newId, 'message' => 'Classroom task assigned!']);
        }

        // the teacher changes a posted task: details, and files added / removed.
        // multipart when there are new files, JSON otherwise
        if ($action === 'update_task') {
            if (!$isTeacher) {
                reply(['ok' => false, 'message' => 'Only the class\'s teacher can edit tasks.'], 403);
            }

            $taskId      = (int) ($in['id'] ?? 0);
            $title       = mb_substr(trim((string) ($in['title'] ?? '')), 0, 150);
            $description = trim((string) ($in['description'] ?? ''));
            [$dueAt, $dueDate, $latePolicy, $penaltyPct] = read_deadline_input($in);
            $maxScore    = isset($in['max_score']) && $in['max_score'] !== '' ? (float) $in['max_score'] : 0.0;
            $removeIds   = array_values(array_filter(array_map('intval', (array) ($in['remove_files'] ?? []))));
            $uploads     = uploaded_files_list('files');

            $found = fetch_all_rows(
                $conn,
                'SELECT ct.id, ct.classroom_id, ct.title, ct.description, ct.due_at, ct.late_policy,
                        ct.late_penalty_pct, ct.category_id, c.title AS class_title
                 FROM classroom_tasks ct INNER JOIN classrooms c ON c.id = ct.classroom_id
                 WHERE ct.id = ? AND c.teacher_id = ? LIMIT 1',
                'ii',
                [$taskId, $userId]
            );
            if (!$found) {
                reply(['ok' => false, 'message' => 'Task not found or not owned by you.'], 404);
            }
            $old = $found[0];
            // no category_id in the request leaves the task's category as it is
            $categoryId = array_key_exists('category_id', $in)
                ? read_category_id($conn, $in, (int) $old['classroom_id'])
                : ($old['category_id'] === null ? null : (int) $old['category_id']);
            // the form works in minutes: 23:59 for an old 23:59:59 deadline is the same deadline
            if ($dueAt !== null && $old['due_at'] !== null && substr($dueAt, 0, 16) === substr($old['due_at'], 0, 16)) {
                $dueAt = $old['due_at'];
            }

            if ($title === '') {
                reply(['ok' => false, 'message' => 'Task title is required.'], 400);
            }
            if ($description === '') {
                reply(['ok' => false, 'message' => 'Task instructions are required.'], 400);
            }
            if ($maxScore <= 0 || $maxScore > 1000) {
                reply(['ok' => false, 'message' => 'Points must be between 1 and 1000.'], 400);
            }
            // grades already given can't end up above the new maximum
            $topScore = fetch_all_rows($conn,
                "SELECT MAX(raw_score) AS top FROM classroom_submissions WHERE task_id = ? AND status = 'graded'", 'i', [$taskId]);
            if ($topScore && $topScore[0]['top'] !== null && (float) $topScore[0]['top'] > $maxScore) {
                reply(['ok' => false, 'message' => 'A student already has ' . score_text($topScore[0]['top'])
                    . ' points on this task, so points can\'t go below that.'], 400);
            }

            ensure_task_files_table($conn);
            $current = fetch_all_rows($conn, 'SELECT id, file_path FROM classroom_task_files WHERE task_id = ?', 'i', [$taskId]);
            $removed = array_values(array_filter($current, fn ($f) => in_array((int) $f['id'], $removeIds, true)));
            if (count($current) - count($removed) + count($uploads) > SUBMISSION_MAX_FILES) {
                reply(['ok' => false, 'message' => 'A task can have up to ' . SUBMISSION_MAX_FILES . ' files. Remove some, or put them in a ZIP.'], 400);
            }
            try {
                foreach ($uploads as $up) {
                    check_submission_upload($up);
                }
            } catch (InvalidArgumentException $e) {
                reply(['ok' => false, 'message' => $e->getMessage()], 400);
            }

            // moving the deadline earlier must not turn work that was on time into late work.
            // work that was already late stays late either way, so only on-time work counts
            $latest = fetch_all_rows($conn,
                "SELECT MAX(submitted_at) AS latest FROM classroom_submissions WHERE task_id = ? AND status IN ('submitted', 'graded') AND is_late = 0",
                'i', [$taskId]);
            $latestAt = $latest[0]['latest'] ?? null;
            if (!deadline_change_allowed($old['due_at'], $dueAt, $latestAt)) {
                reply(['ok' => false, 'message' => 'Students turned in work on time up to '
                    . date('M j, g:i A', strtotime($latestAt)) . ', so the deadline can\'t move earlier than that.'], 400);
            }

            $stored = [];
            mysqli_begin_transaction($conn);
            try {
                run_exec(
                    $conn,
                    'UPDATE classroom_tasks
                     SET title = ?, description = ?, due_date = ?, due_at = ?, late_policy = ?, late_penalty_pct = ?, max_score = ?,
                         category_id = ?
                     WHERE id = ?',
                    'sssssidii',
                    [$title, $description, $dueDate, $dueAt, $latePolicy, $penaltyPct, $maxScore, $categoryId, $taskId]
                );
                // a later deadline reopens a closed assignment: missing work becomes assigned again.
                // an earlier one that has already passed is closed by the next sweep
                $reopened = $dueAt !== $old['due_at'] && reopen_if_deadline_extended($conn, $taskId, $dueAt);
                foreach ($removed as $f) {
                    run_exec($conn, 'DELETE FROM classroom_task_files WHERE id = ? AND task_id = ?', 'ii', [(int) $f['id'], $taskId]);
                }
                foreach ($uploads as $up) {
                    $file = store_submission_upload($up);
                    $stored[] = $file[0];
                    run_exec(
                        $conn,
                        'INSERT INTO classroom_task_files (task_id, file_path, file_name, file_size) VALUES (?, ?, ?, ?)',
                        'issi',
                        [$taskId, $file[0], $file[1], $file[2]]
                    );
                }
                mysqli_commit($conn);
            } catch (Throwable $e) {
                mysqli_rollback($conn);
                foreach ($stored as $f) {
                    delete_submission_file($f);
                }
                throw $e;
            }
            foreach ($removed as $f) {
                delete_submission_file($f['file_path']);
            }

            $classroomId = (int) $old['classroom_id'];
            $students = class_student_ids($conn, $classroomId);

            $changes = [];
            if ($old['due_at'] !== $dueAt || $old['late_policy'] !== $latePolicy
                || (int) $old['late_penalty_pct'] !== $penaltyPct) {
                $changes[] = 'Now ' . lcfirst(deadline_text($dueAt, $latePolicy, $penaltyPct));
            }
            if ($reopened) {
                $changes[] = 'Reopened: you can turn it in again';
            }
            if ($uploads) {
                $changes[] = count($uploads) . (count($uploads) === 1 ? ' new file' : ' new files');
            }
            if ($old['description'] !== $description) {
                $changes[] = 'Instructions changed';
            }
            write_audit($conn, $userId, 'UPDATE', 'classroom_task', 'CTASK-' . $taskId,
                $title . ($changes ? ' (' . implode(', ', $changes) . ')' : ''));

            // students hear about what changes their work; a renamed title or new points alone doesn't
            if ($changes) {
                notify_users(
                    $conn,
                    $students,
                    'task_assigned',
                    'Task updated in ' . $old['class_title'] . ': ' . $title,
                    implode(' · ', $changes),
                    'student-classroom/class/' . $classroomId . '/task/' . $taskId,
                    $userId,
                    'classroom_task',
                    'CTASK-' . $taskId
                );
            }
            reply(['ok' => true, 'message' => 'Task updated.']);
        }

        if ($action === 'delete_task') {
            if (!$isTeacher) {
                reply(['ok' => false, 'message' => 'Only the class\'s teacher can delete tasks.'], 403);
            }

            $taskId = (int) ($in['id'] ?? 0);
            if ($taskId <= 0) {
                reply(['ok' => false, 'message' => 'Invalid task ID.'], 400);
            }

            $orphanFiles = collect_submission_files($conn, 'ct.id = ?', 'i', [$taskId]);

            $del = run_exec(
                $conn,
                'DELETE ct FROM classroom_tasks ct
                 INNER JOIN classrooms c ON c.id = ct.classroom_id
                 WHERE ct.id = ? AND c.teacher_id = ?',
                'ii',
                [$taskId, $userId]
            );

            if ($del['affected_rows'] === 0) {
                reply(['ok' => false, 'message' => 'Task not found or not owned by you.'], 404);
            }

            foreach ($orphanFiles as $f) {
                delete_submission_file($f);
            }

            write_audit($conn, $userId, 'DELETE', 'classroom_task', 'CTASK-' . $taskId, 'Classroom task deleted');
            reply(['ok' => true, 'message' => 'Task deleted.']);
        }

        if ($action === 'submit_task') {
            if ($role !== 'student') {
                reply(['ok' => false, 'message' => 'Only students can submit classroom tasks.'], 403);
            }

            $taskId         = (int) ($in['task_id'] ?? 0);
            $submissionText = trim((string) ($in['submission_text'] ?? ''));
            $uploads        = uploaded_files_list('files');
            $removeIds      = array_values(array_filter(array_map('intval', (array) ($in['remove_files'] ?? []))));

            if ($taskId <= 0) {
                reply(['ok' => false, 'message' => 'Invalid task ID.'], 400);
            }

            $chkRows = fetch_all_rows(
                $conn,
                'SELECT ct.id, ct.due_at, ct.late_policy
                 FROM classroom_tasks ct
                 INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id
                 WHERE ct.id = ? AND cm.student_id = ?
                 LIMIT 1',
                'ii',
                [$taskId, $userId]
            );
            if (empty($chkRows)) {
                reply(['ok' => false, 'message' => 'Task not found in your enrolled classes.'], 404);
            }

            $existingSub = fetch_all_rows(
                $conn,
                'SELECT id, status, is_late FROM classroom_submissions WHERE task_id = ? AND student_id = ? LIMIT 1',
                'ii',
                [$taskId, $userId]
            );
            $workStatus = $existingSub[0]['status'] ?? 'assigned';
            if ($workStatus === 'graded') {
                reply(['ok' => false, 'message' => 'This submission is already graded and cannot be updated.'], 403);
            }
            if ($workStatus === 'excused') {
                reply(['ok' => false, 'message' => 'You are excused from this assignment, so there is nothing to turn in.'], 403);
            }
            // the rules decide whether work is still accepted and whether it's late
            $timing = submission_timing($chkRows[0]['due_at'], db_now($conn), $chkRows[0]['late_policy']);
            if ($timing['state'] === 'closed') {
                reply(['ok' => false, 'message' => 'This assignment closed on '
                    . date('M j, g:i A', strtotime($chkRows[0]['due_at'])) . '. Late work is not accepted.'], 403);
            }
            // on-time work is locked once the deadline passes (includes/assignment_rules.php)
            if (!can_update_submission($workStatus, (bool) ($existingSub[0]['is_late'] ?? 0), $timing['state'])) {
                reply(['ok' => false, 'message' => 'You turned this in on time, so it is locked now that the deadline has passed. '
                    . 'Ask your teacher if something needs fixing.'], 403);
            }
            $isLate   = $timing['state'] === 'late' ? 1 : 0;
            $daysLate = $timing['days_late'];
            // "turned in" only counts work that was actually turned in before; an assigned row doesn't
            $resubmit = $workStatus === 'submitted';

            // files already on this submission, and which of them the student asked to remove
            $keptFiles = [];
            $removedFiles = [];
            if (!empty($existingSub)) {
                $current = fetch_all_rows(
                    $conn,
                    'SELECT id, file_path FROM classroom_submission_files WHERE submission_id = ?',
                    'i',
                    [(int) $existingSub[0]['id']]
                );
                foreach ($current as $f) {
                    if (in_array((int) $f['id'], $removeIds, true)) {
                        $removedFiles[] = $f;
                    } else {
                        $keptFiles[] = $f;
                    }
                }
            }

            if ($submissionText === '' && !$uploads && !$keptFiles) {
                reply(['ok' => false, 'message' => 'Please write an answer, paste a link, or attach a file.'], 400);
            }
            if (count($keptFiles) + count($uploads) > SUBMISSION_MAX_FILES) {
                reply(['ok' => false, 'message' => 'You can attach up to ' . SUBMISSION_MAX_FILES . ' files. Remove some, or put them in a ZIP.'], 400);
            }

            // check every file before saving any, so a bad one doesn't leave the rest half-uploaded
            try {
                foreach ($uploads as $up) {
                    check_submission_upload($up);
                }
            } catch (InvalidArgumentException $e) {
                reply(['ok' => false, 'message' => $e->getMessage()], 400);
            }

            $stored = [];
            mysqli_begin_transaction($conn);
            try {
                run_exec(
                    $conn,
                    'INSERT INTO classroom_submissions (task_id, student_id, submission_text, status, is_late, days_late, submitted_at)
                     VALUES (?, ?, ?, \'submitted\', ?, ?, NOW())
                     ON DUPLICATE KEY UPDATE
                       submission_text = VALUES(submission_text),
                       status = \'submitted\',
                       is_late = VALUES(is_late),
                       days_late = VALUES(days_late),
                       submitted_at = NOW()',
                    'iisii',
                    [$taskId, $userId, $submissionText, $isLate, $daysLate]
                );
                $subRow = fetch_all_rows(
                    $conn,
                    'SELECT id FROM classroom_submissions WHERE task_id = ? AND student_id = ? LIMIT 1',
                    'ii',
                    [$taskId, $userId]
                );
                $submissionId = (int) $subRow[0]['id'];

                foreach ($removedFiles as $f) {
                    run_exec(
                        $conn,
                        'DELETE FROM classroom_submission_files WHERE id = ? AND submission_id = ?',
                        'ii',
                        [(int) $f['id'], $submissionId]
                    );
                }

                foreach ($uploads as $up) {
                    $file = store_submission_upload($up);
                    $stored[] = $file[0];
                    run_exec(
                        $conn,
                        'INSERT INTO classroom_submission_files (submission_id, file_path, file_name, file_size)
                         VALUES (?, ?, ?, ?)',
                        'issi',
                        [$submissionId, $file[0], $file[1], $file[2]]
                    );
                }

                mysqli_commit($conn);
            } catch (Throwable $e) {
                mysqli_rollback($conn);
                foreach ($stored as $s) {
                    delete_submission_file($s);
                }
                throw $e;
            }

            foreach ($removedFiles as $f) {
                delete_submission_file($f['file_path']);
            }

            resolve_notifications($conn, 'work_due_soon', 'classroom_task', 'CTASK-' . $taskId, $userId);   // the reminder is done
            write_audit($conn, $userId, 'SUBMIT', 'classroom_task', 'CTASK-' . $taskId,
                $isLate ? "Submitted work $daysLate day(s) late" : 'Submitted work on time');

            $info = fetch_all_rows(
                $conn,
                'SELECT ct.title, c.title AS class_title, c.teacher_id
                 FROM classroom_tasks ct INNER JOIN classrooms c ON c.id = ct.classroom_id
                 WHERE ct.id = ?',
                'i',
                [$taskId]
            );
            if ($info) {
                $fileCount = count($keptFiles) + count($uploads);
                notify_users(
                    $conn,
                    [(int) $info[0]['teacher_id']],
                    'work_submitted',
                    $user['name'] . ($resubmit ? ' updated their work on ' : ' turned in ') . $info[0]['title']
                        . ($isLate ? ' (late)' : ''),
                    $info[0]['class_title'] . ($fileCount ? ' · ' . $fileCount . ($fileCount === 1 ? ' file' : ' files') : '')
                        . ($isLate ? " · $daysLate day(s) late" : ''),
                    'teacher-submissions/sub/' . $submissionId,
                    $userId,
                    'classroom_submission',
                    'CSUB-' . $submissionId
                );
            }
            reply(['ok' => true, 'late' => (bool) $isLate,
                'message' => $isLate ? "Submission saved. It's $daysLate day(s) late." : 'Submission saved!']);
        }

        if ($action === 'grade_submission') {
            if (!$isTeacher) {
                reply(['ok' => false, 'message' => 'Only the class\'s teacher can grade submissions.'], 403);
            }

            $submissionId = (int) ($in['submission_id'] ?? 0);
            $feedback     = trim((string) ($in['feedback'] ?? ''));

            if ($submissionId <= 0) {
                reply(['ok' => false, 'message' => 'Invalid submission ID.'], 400);
            }
            if (!isset($in['score']) || $in['score'] === '' || !is_numeric($in['score'])) {
                reply(['ok' => false, 'message' => 'Please enter a valid numeric score.'], 400);
            }

            $score = (float) $in['score'];

            $subRows = fetch_all_rows(
                $conn,
                'SELECT cs.id, cs.student_id, cs.task_id, cs.status, cs.days_late, ct.max_score, ct.title,
                        ct.late_policy, ct.late_penalty_pct, ct.classroom_id, c.title AS class_title, c.teacher_id
                 FROM classroom_submissions cs
                 INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                 INNER JOIN classrooms c ON c.id = ct.classroom_id
                 WHERE cs.id = ? AND c.teacher_id = ?
                 LIMIT 1',
                'ii',
                [$submissionId, $userId]
            );

            if (empty($subRows)) {
                reply(['ok' => false, 'message' => 'Submission not found or not in your class.'], 404);
            }

            $sub = $subRows[0];
            if (!in_array($sub['status'], ['submitted', 'graded'], true)) {
                reply(['ok' => false, 'message' => 'Nothing has been turned in yet, so there is nothing to grade.'], 400);
            }
            $maxScore = (float) ($sub['max_score'] ?? 100.0);
            if ($score < 0 || $score > $maxScore) {
                reply(['ok' => false, 'message' => 'Score must be between 0 and ' . $maxScore . '.'], 400);
            }

            // the teacher grades the work; the late penalty is the system's job
            [$finalScore, $penaltyPct] = apply_late_penalty(
                $score, (int) $sub['days_late'], $sub['late_policy'], (int) $sub['late_penalty_pct']);

            // a super admin corrected this grade on the record: regrading would quietly undo that
            if (fetch_all_rows($conn, 'SELECT id FROM grade_corrections WHERE submission_id = ? LIMIT 1', 'i', [$submissionId])) {
                reply(['ok' => false, 'message' => 'This grade was corrected by the super admin and can\'t be changed here.'], 409);
            }

            run_exec(
                $conn,
                'UPDATE classroom_submissions
                 SET raw_score = ?, penalty_pct = ?, score = ?, feedback = ?, status = \'graded\', graded_at = NOW(), graded_by = ?
                 WHERE id = ?',
                'dddsii',
                [$score, $penaltyPct, $finalScore, $feedback, $userId, $submissionId]
            );

            $scoreText = score_text($finalScore) . ' / ' . score_text($maxScore)
                . ($penaltyPct > 0 ? ' (' . score_text($score) . ' − ' . score_text($penaltyPct) . '% late penalty)' : '');
            write_audit($conn, $userId, 'GRADE', 'classroom_submission', 'CSUB-' . $submissionId, 'Score: ' . $scoreText);

            $regrade = $sub['status'] === 'graded';
            notify_users(
                $conn,
                [(int) $sub['student_id']],
                'work_graded',
                ($regrade ? 'Your grade was updated: ' : 'Your work was graded: ') . $sub['title'],
                'Score ' . $scoreText
                    . ($feedback !== '' ? ' · "' . mb_strimwidth($feedback, 0, 120, '…') . '"' : ''),
                'student-classroom/class/' . (int) $sub['classroom_id'] . '/task/' . (int) $sub['task_id'],
                $userId,
                'classroom_submission',
                'CSUB-' . $submissionId
            );
            // a low grade can put a student at risk
            flag_at_risk_students($conn, (int) $sub['classroom_id'], $sub['class_title'],
                (int) $sub['teacher_id'], (int) $sub['student_id']);

            reply(['ok' => true, 'final_score' => $finalScore, 'penalty_pct' => $penaltyPct,
                'message' => $penaltyPct > 0
                    ? 'Grade saved: ' . $scoreText . '.'
                    : 'Grade and feedback saved!']);
        }

        // the teacher excuses a student from one assignment (sick, joined late, ...):
        // it no longer counts toward their standing and can't go missing
        if ($action === 'excuse_work') {
            if (!$isTeacher) {
                reply(['ok' => false, 'message' => 'Only the class\'s teacher can excuse work.'], 403);
            }
            $taskId    = (int) ($in['task_id'] ?? 0);
            $studentId = (int) ($in['student_id'] ?? 0);
            $rows = fetch_all_rows(
                $conn,
                'SELECT cs.id, cs.status, ct.title, ct.classroom_id, c.title AS class_title
                 FROM classroom_submissions cs
                 INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                 INNER JOIN classrooms c ON c.id = ct.classroom_id
                 WHERE cs.task_id = ? AND cs.student_id = ? AND c.teacher_id = ? LIMIT 1',
                'iii',
                [$taskId, $studentId, $userId]
            );
            if (!$rows) {
                reply(['ok' => false, 'message' => 'That work was not found in your class.'], 404);
            }
            if ($rows[0]['status'] === 'graded') {
                reply(['ok' => false, 'message' => 'This work is already graded.'], 400);
            }
            if ($rows[0]['status'] !== 'excused') {
                run_exec($conn, "UPDATE classroom_submissions SET status = 'excused' WHERE id = ?", 'i', [(int) $rows[0]['id']]);
                write_audit($conn, $userId, 'EXCUSE', 'classroom_submission', 'CSUB-' . $rows[0]['id'],
                    'Excused from ' . $rows[0]['title']);
                notify_users($conn, [$studentId], 'work_excused',
                    'You were excused from ' . $rows[0]['title'], $rows[0]['class_title'] . ' · it won\'t count toward your grade',
                    'student-classroom/class/' . (int) $rows[0]['classroom_id'] . '/task/' . $taskId,
                    $userId, 'classroom_submission', 'CSUB-' . $rows[0]['id']);
            }
            reply(['ok' => true, 'message' => 'Excused.']);
        }

        // undo an excuse: the work goes back to what it would be without it,
        // Missing if the deadline has already closed, otherwise still assigned
        if ($action === 'unexcuse_work') {
            if (!$isTeacher) {
                reply(['ok' => false, 'message' => 'Only the class\'s teacher can undo an excuse.'], 403);
            }
            $taskId    = (int) ($in['task_id'] ?? 0);
            $studentId = (int) ($in['student_id'] ?? 0);
            $rows = fetch_all_rows(
                $conn,
                'SELECT cs.id, cs.status, ct.title, ct.closed_at, ct.classroom_id, c.title AS class_title
                 FROM classroom_submissions cs
                 INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                 INNER JOIN classrooms c ON c.id = ct.classroom_id
                 WHERE cs.task_id = ? AND cs.student_id = ? AND c.teacher_id = ? LIMIT 1',
                'iii',
                [$taskId, $studentId, $userId]
            );
            if (!$rows) {
                reply(['ok' => false, 'message' => 'That work was not found in your class.'], 404);
            }
            if ($rows[0]['status'] !== 'excused') {
                reply(['ok' => false, 'message' => 'This work is not excused.'], 400);
            }
            $back = $rows[0]['closed_at'] !== null ? 'missing' : 'assigned';
            run_exec($conn, 'UPDATE classroom_submissions SET status = ? WHERE id = ?', 'si', [$back, (int) $rows[0]['id']]);
            write_audit($conn, $userId, 'UNEXCUSE', 'classroom_submission', 'CSUB-' . $rows[0]['id'],
                'Excuse removed from ' . $rows[0]['title'] . ' (now ' . $back . ')');
            notify_users($conn, [$studentId], 'work_unexcused',
                'Your excuse for ' . $rows[0]['title'] . ' was removed', $rows[0]['class_title'] . ' · ' .
                ($back === 'missing' ? 'it counts as Missing again' : 'it counts toward your grade again'),
                'student-classroom/class/' . (int) $rows[0]['classroom_id'] . '/task/' . $taskId,
                $userId, 'classroom_submission', 'CSUB-' . $rows[0]['id']);
            reply(['ok' => true, 'message' => 'Excuse removed.', 'status' => $back]);
        }

        reply(['ok' => false, 'message' => 'Unknown action.'], 400);
    }

    reply(['ok' => false, 'message' => 'Method not allowed.'], 405);

} catch (Throwable $e) {
    error_log('api/classroom_tasks.php error: ' . $e->getMessage());
    reply(['ok' => false, 'message' => 'Server error: ' . $e->getMessage()], 500);
}