<?php
// what the class rules have decided, shaped for each role's home screen. read-only:
// every status and score here was set by the rules (includes/assignment_rules.php),
// the deadline sweep, or the teacher's grade, never by the student.
//   GET ?view=student                 my classes: standing, Due soon / Missing / Turned in / Returned
//   GET ?view=teacher                 my classes: Needs grading, At risk, Upcoming deadlines
//   GET ?view=class&class_id=N        one class's gradebook: students x assignments (teacher/admin)
//   GET ?view=roster                  every student in every class I teach, one row per student per class
//   GET ?view=admin                   every class: on-time rate, missing, at risk (reports.view)
//   POST {action: 'run_sweep'}        run the deadline sweep now (classes.manage)
//   POST {action: 'correct_grade', submission_id, score, reason}
//                                     correct a final grade on the record (grades.correct)
ob_start();
ini_set('display_errors', '0');

require __DIR__ . '/../includes/auth.php';
require_once __DIR__ . '/../includes/db.php';
require __DIR__ . '/../includes/notifications.php';
require_once __DIR__ . '/../includes/permissions.php';
require_once __DIR__ . '/../includes/deadline_sweep.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function reply($data, $code = 200)
{
    if (ob_get_length()) {
        ob_clean();
    }
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function rows($conn, string $sql, string $types = '', array $params = []): array
{
    $stmt = mysqli_prepare($conn, $sql);
    if ($types !== '') {
        mysqli_stmt_bind_param($stmt, $types, ...$params);
    }
    mysqli_stmt_execute($stmt);
    return mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);
}

// one piece of work as the screens show it
function work_item(array $r): array
{
    return [
        'task_id'       => (int) $r['task_id'],
        'title'         => $r['title'],
        'classroom_id'  => (int) $r['classroom_id'],
        'class_title'   => $r['class_title'] ?? null,
        'due_at'        => $r['due_at'],
        'late_policy'   => $r['late_policy'],
        'late_penalty_pct' => (int) $r['late_penalty_pct'],
        'status'        => $r['status'],
        'status_label'  => submission_status_label($r['status'], (bool) $r['is_late']),
        'is_late'       => (bool) $r['is_late'],
        'days_late'     => (int) $r['days_late'],
        'raw_score'     => $r['raw_score'] === null ? null : (float) $r['raw_score'],
        'penalty_pct'   => (float) $r['penalty_pct'],
        'score'         => $r['score'] === null ? null : (float) $r['score'],
        'max_score'     => (float) $r['max_score'],
        'feedback'      => $r['feedback'],
        'submission_id' => (int) $r['submission_id'],
        'submitted_at'  => $r['submitted_at'],
        'graded_at'     => $r['graded_at'],
        // a super admin corrected this grade: the first score is kept on record, the latest reason shown
        'correction'    => (int) ($r['corrections'] ?? 0) > 0 ? [
            'count'          => (int) $r['corrections'],
            'original_score' => $r['original_score'] === null ? null : (float) $r['original_score'],
            'reason'         => $r['correction_reason'],
            'corrected_at'   => $r['corrected_at'],
        ] : null,
    ];
}

const WORK_COLUMNS = 'cs.id AS submission_id, cs.status, cs.is_late, cs.days_late, cs.raw_score, cs.penalty_pct,
                      cs.score, cs.feedback, cs.submitted_at, cs.graded_at,
                      ct.id AS task_id, ct.title, ct.due_at, ct.late_policy, ct.late_penalty_pct, ct.max_score, ct.closed_at, ct.category_id,
                      c.id AS classroom_id, c.title AS class_title,
                      (SELECT COUNT(*) FROM grade_corrections g WHERE g.submission_id = cs.id) AS corrections,
                      (SELECT g.old_score FROM grade_corrections g WHERE g.submission_id = cs.id ORDER BY g.id LIMIT 1) AS original_score,
                      (SELECT g.reason FROM grade_corrections g WHERE g.submission_id = cs.id ORDER BY g.id DESC LIMIT 1) AS correction_reason,
                      (SELECT g.corrected_at FROM grade_corrections g WHERE g.submission_id = cs.id ORDER BY g.id DESC LIMIT 1) AS corrected_at';

// classes a teacher runs (admins: every class)
function teacher_class_ids($conn, array $user): array
{
    if (in_array($user['role'], ['admin', 'super_admin'], true)) {
        return array_map('intval', array_column(rows($conn, 'SELECT id FROM classrooms'), 'id'));
    }
    return array_map('intval', array_column(
        rows($conn, 'SELECT id FROM classrooms WHERE teacher_id = ?', 'i', [(int) $user['id']]), 'id'));
}

function student_view($conn, int $userId): array
{
    $now = db_now($conn);
    $classes = rows($conn,
        'SELECT c.id, c.title, c.subject, c.section, c.term, c.class_code, u.display_name AS teacher_name
         FROM classrooms c
         INNER JOIN classroom_members cm ON cm.classroom_id = c.id AND cm.student_id = ?
         LEFT JOIN users u ON u.id = c.teacher_id
         ORDER BY c.title', 'i', [$userId]);
    $work = rows($conn,
        'SELECT ' . WORK_COLUMNS . '
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         WHERE cs.student_id = ?
         ORDER BY ct.due_at IS NULL, ct.due_at', 'i', [$userId]);

    $grading = class_grading($conn, array_column($classes, 'id'));
    $byClass = [];
    foreach ($work as $r) {
        $byClass[(int) $r['classroom_id']][] = $r;
    }

    $out = [];
    $totals = ['due_soon' => 0, 'missing' => 0, 'returned' => 0, 'at_risk_classes' => 0];
    foreach ($classes as $c) {
        $rows = $byClass[(int) $c['id']] ?? [];
        $standing = class_standing_for($rows, $grading[(int) $c['id']]);
        $dueSoon = $missing = $returned = $turnedIn = [];
        foreach ($rows as $r) {
            $item = work_item($r);
            $timing = submission_timing($r['due_at'], $now, $r['late_policy']);
            $item['can_submit'] = can_update_submission($r['status'], (bool) $r['is_late'], $timing['state']);
            if ($r['status'] === 'assigned') {
                $dueSoon[] = $item;
            } elseif ($r['status'] === 'missing') {
                $missing[] = $item;
            } elseif ($r['status'] === 'graded') {
                $returned[] = $item;
            } elseif ($r['status'] === 'submitted') {
                $turnedIn[] = $item;   // turned in, waiting for the teacher's grade
            }
        }
        usort($returned, fn ($a, $b) => strcmp((string) $b['graded_at'], (string) $a['graded_at']));
        usort($turnedIn, fn ($a, $b) => strcmp((string) $b['submitted_at'], (string) $a['submitted_at']));
        $reasons = at_risk_reasons($standing);
        $totals['due_soon'] += count($dueSoon);
        $totals['missing']  += count($missing);
        $totals['returned'] += count($returned);
        $totals['at_risk_classes'] += $reasons ? 1 : 0;
        $out[] = [
            'id'           => (int) $c['id'],
            'title'        => $c['title'],
            'subject'      => $c['subject'],
            'section'      => $c['section'],
            'term'         => $c['term'],
            'class_code'   => $c['class_code'],
            'teacher_name' => $c['teacher_name'],
            'standing'     => $standing,
            'at_risk'      => $reasons,
            'due_soon'     => $dueSoon,
            'missing'      => $missing,
            'returned'     => array_slice($returned, 0, 5),
            'turned_in'    => array_slice($turnedIn, 0, 5),
        ];
    }
    return ['now' => $now, 'classes' => $out, 'totals' => $totals];
}

function teacher_view($conn, array $user): array
{
    $ids = teacher_class_ids($conn, $user);
    if (!$ids) {
        return ['now' => db_now($conn), 'classes' => [], 'needs_grading' => [], 'at_risk' => [], 'upcoming' => []];
    }
    $in = implode(',', $ids);   // integers only
    $now = db_now($conn);

    // per class counters for the sidebar: work to grade and students asking to join
    $toGrade = [];
    foreach (rows($conn,
        "SELECT ct.classroom_id, COUNT(*) AS n
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id AND cm.student_id = cs.student_id
         WHERE ct.classroom_id IN ($in) AND cs.status = 'submitted'
         GROUP BY ct.classroom_id") as $r) {
        $toGrade[(int) $r['classroom_id']] = (int) $r['n'];
    }
    $pending = [];
    foreach (rows($conn,
        "SELECT classroom_id, COUNT(*) AS n FROM class_join_requests
         WHERE classroom_id IN ($in) AND status = 'pending' GROUP BY classroom_id") as $r) {
        $pending[(int) $r['classroom_id']] = (int) $r['n'];
    }

    $classes = rows($conn,
        "SELECT c.id, c.title, c.section, c.term, c.class_code,
                (SELECT COUNT(*) FROM classroom_members cm WHERE cm.classroom_id = c.id) AS students
         FROM classrooms c WHERE c.id IN ($in) ORDER BY c.title");

    $needsGrading = array_map(function ($r) {
        return work_item($r) + ['student_id' => (int) $r['student_id'], 'student_name' => $r['student_name']];
    }, rows($conn,
        'SELECT ' . WORK_COLUMNS . ", cs.student_id, u.display_name AS student_name
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         INNER JOIN users u ON u.id = cs.student_id
         INNER JOIN classroom_members cm ON cm.classroom_id = c.id AND cm.student_id = cs.student_id
         WHERE c.id IN ($in) AND cs.status = 'submitted'
         ORDER BY cs.submitted_at"));

    $atRisk = [];
    foreach ($classes as $c) {
        foreach (class_standings($conn, (int) $c['id']) as $s) {
            if ($s['at_risk']) {
                $atRisk[] = $s + ['classroom_id' => (int) $c['id'], 'class_title' => $c['title']];
            }
        }
    }
    usort($atRisk, fn ($a, $b) => [$b['missing'], $a['average'] ?? 101] <=> [$a['missing'], $b['average'] ?? 101]);

    // who still hasn't turned each open task in (status 'assigned'), by name
    $waiting = [];
    foreach (rows($conn,
        "SELECT cs.task_id, u.display_name
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN users u ON u.id = cs.student_id
         WHERE ct.classroom_id IN ($in) AND ct.closed_at IS NULL AND cs.status = 'assigned'
         ORDER BY u.display_name") as $r) {
        $waiting[(int) $r['task_id']][] = $r['display_name'];
    }

    $upcoming = array_map(function ($r) use ($waiting) {
        return [
            'task_id'      => (int) $r['id'],
            'title'        => $r['title'],
            'classroom_id' => (int) $r['classroom_id'],
            'class_title'  => $r['class_title'],
            'due_at'       => $r['due_at'],
            'late_policy'  => $r['late_policy'],
            'late_penalty_pct' => (int) $r['late_penalty_pct'],
            'waiting'      => $waiting[(int) $r['id']] ?? [],
            'turned_in'    => (int) $r['turned_in'],
            'assigned'     => (int) $r['assigned'],
            'students'     => (int) $r['students'],
        ];
    }, rows($conn,
        "SELECT ct.id, ct.title, ct.classroom_id, c.title AS class_title, ct.due_at, ct.late_policy, ct.late_penalty_pct,
                SUM(cs.status IN ('submitted','graded')) AS turned_in,
                SUM(cs.status = 'assigned') AS assigned,
                SUM(cs.status <> 'excused') AS students
         FROM classroom_tasks ct
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         LEFT JOIN classroom_submissions cs ON cs.task_id = ct.id
         WHERE c.id IN ($in) AND ct.closed_at IS NULL
         GROUP BY ct.id
         ORDER BY ct.due_at IS NULL, ct.due_at
         LIMIT 10"));

    return [
        'now'           => $now,
        'classes'       => array_map(fn ($c) => [
            'id' => (int) $c['id'],
            'students' => (int) $c['students'],
            'to_grade' => $toGrade[(int) $c['id']] ?? 0,
            'pending_requests' => $pending[(int) $c['id']] ?? 0,
        ] + $c, $classes),
        'needs_grading' => $needsGrading,
        'at_risk'       => $atRisk,
        'upcoming'      => $upcoming,
    ];
}

function class_view($conn, array $user, int $classId): array
{
    if (!in_array($classId, teacher_class_ids($conn, $user), true)) {
        reply(['ok' => false, 'message' => 'Class not found or not yours.'], 404);
    }
    $class = rows($conn,
        'SELECT c.id, c.title, c.subject, c.section, c.term, c.class_code, u.display_name AS teacher_name
         FROM classrooms c LEFT JOIN users u ON u.id = c.teacher_id WHERE c.id = ?', 'i', [$classId])[0];
    $grading = class_grading($conn, [$classId])[$classId];
    $categoryNames = array_column($grading['categories'], 'name', 'id');
    $uncategorized = 0;
    $assignments = array_map(function ($r) use ($categoryNames, &$uncategorized) {
        $cid = $r['category_id'] === null ? null : (int) $r['category_id'];
        $uncategorized += $cid === null ? 1 : 0;
        return [
        'task_id'     => (int) $r['id'],
        'category_id'   => $cid,
        'category_name' => $cid === null ? null : ($categoryNames[$cid] ?? null),
        'title'       => $r['title'],
        'due_at'      => $r['due_at'],
        'late_policy' => $r['late_policy'],
        'late_penalty_pct' => (int) $r['late_penalty_pct'],
        'max_score'   => (float) $r['max_score'],
        'closed'      => $r['closed_at'] !== null,
        ];
    }, rows($conn,
        'SELECT id, title, due_at, late_policy, late_penalty_pct, max_score, closed_at, category_id
         FROM classroom_tasks WHERE classroom_id = ? ORDER BY due_at IS NULL, due_at, id', 'i', [$classId]));

    $cells = [];
    foreach (rows($conn,
        'SELECT ' . WORK_COLUMNS . ', cs.student_id
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         WHERE c.id = ?', 'i', [$classId]) as $r) {
        $cells[(int) $r['student_id']][(int) $r['task_id']] = work_item($r);
    }

    $students = [];
    foreach (class_standings($conn, $classId) as $s) {
        $students[] = $s + ['work' => (object) ($cells[$s['student_id']] ?? [])];
    }
    return ['class' => $class, 'assignments' => $assignments, 'students' => $students,
        'grading' => $grading, 'uncategorized_tasks' => $uncategorized];
}

// the Students page: one row per student per class, never merged across classes.
// numbers come from class_standings() (the same rules as the gradebook and Today);
// status: at_risk = the existing at-risk rules; watch = not at risk but has at least one
// missing assignment (the rules have no watch concept, so this is defined narrowly);
// on_track = everything else.
function roster_view($conn, array $user): array
{
    $ids = teacher_class_ids($conn, $user);
    $now = db_now($conn);
    if (!$ids) {
        return ['now' => $now, 'classes' => [], 'students' => []];
    }
    $in = implode(',', $ids);   // integers only

    $classes = rows($conn,
        "SELECT c.id, c.title, c.section, c.term FROM classrooms c WHERE c.id IN ($in) ORDER BY c.title, c.section, c.id");

    $emails = [];
    foreach (rows($conn,
        "SELECT DISTINCT u.id, u.username FROM classroom_members cm
         INNER JOIN users u ON u.id = cm.student_id WHERE cm.classroom_id IN ($in)") as $r) {
        $emails[(int) $r['id']] = $r['username'];
    }

    // each student's work in each class, for the record shown beside a row
    $work = [];
    $lastIn = [];
    foreach (rows($conn,
        "SELECT cs.id AS submission_id, cs.student_id, cs.status, cs.is_late, cs.days_late, cs.score,
                cs.submitted_at, cs.graded_at, ct.id AS task_id, ct.classroom_id, ct.title, ct.due_at,
                ct.max_score, ct.closed_at
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classroom_members cm ON cm.classroom_id = ct.classroom_id AND cm.student_id = cs.student_id
         WHERE ct.classroom_id IN ($in)
         ORDER BY ct.due_at IS NULL, ct.due_at, ct.id") as $r) {
        $cid = (int) $r['classroom_id'];
        $sid = (int) $r['student_id'];
        $work[$cid][$sid][] = [
            'submission_id' => (int) $r['submission_id'],
            'task_id'       => (int) $r['task_id'],
            'title'         => $r['title'],
            'due_at'        => $r['due_at'],
            'status'        => $r['status'],
            'is_late'       => (bool) $r['is_late'],
            'days_late'     => (int) $r['days_late'],
            'score'         => $r['score'] === null ? null : (float) $r['score'],
            'max_score'     => (float) $r['max_score'],
            'submitted_at'  => $r['submitted_at'],
        ];
        if ($r['submitted_at'] !== null && ($lastIn[$cid][$sid] ?? '') < $r['submitted_at']) {
            $lastIn[$cid][$sid] = $r['submitted_at'];
        }
    }

    $students = [];
    foreach ($classes as $c) {
        $cid = (int) $c['id'];
        foreach (class_standings($conn, $cid) as $s) {
            $sid = (int) $s['student_id'];
            $status = $s['at_risk'] ? 'at_risk' : ($s['missing'] > 0 ? 'watch' : 'on_track');
            $students[] = [
                'student_id'   => $sid,
                'name'         => $s['name'],
                'email'        => $emails[$sid] ?? '',
                'classroom_id' => $cid,
                'average'      => $s['average'],
                'mode'         => $s['mode'],
                'partial'      => $s['partial'],
                'scale'        => $s['scale'],
                'college'      => $s['college'],
                'missing'      => (int) $s['missing'],
                'late'         => (int) $s['late'],
                'pending'      => (int) $s['pending'],
                'last_submitted_at' => $lastIn[$cid][$sid] ?? null,
                'status'       => $status,
                'reasons'      => $s['at_risk'],
                'work'         => $work[$cid][$sid] ?? [],
            ];
        }
    }
    return ['now' => $now, 'classes' => array_map(fn ($c) => ['id' => (int) $c['id']] + $c, $classes), 'students' => $students];
}

function admin_view($conn): array
{
    $classes = rows($conn,
        "SELECT c.id, c.title, c.subject, c.section, c.term, c.class_code, c.teacher_id,
                u.display_name AS teacher_name,
                (SELECT COUNT(*) FROM classroom_members cm WHERE cm.classroom_id = c.id) AS students,
                (SELECT COUNT(*) FROM classroom_tasks ct WHERE ct.classroom_id = c.id) AS assignments,
                (SELECT SUM(cs.status IN ('submitted','graded') AND cs.is_late = 0)
                   FROM classroom_submissions cs INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                  WHERE ct.classroom_id = c.id AND ct.closed_at IS NOT NULL) AS on_time,
                (SELECT SUM(cs.status <> 'excused')
                   FROM classroom_submissions cs INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                  WHERE ct.classroom_id = c.id AND ct.closed_at IS NOT NULL) AS closed_work,
                (SELECT SUM(cs.status = 'missing')
                   FROM classroom_submissions cs INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
                  WHERE ct.classroom_id = c.id) AS missing
         FROM classrooms c LEFT JOIN users u ON u.id = c.teacher_id
         ORDER BY c.title");

    $totals = ['classes' => count($classes), 'students' => 0, 'missing' => 0, 'at_risk' => 0, 'on_time_pct' => null];
    $onTime = $closedWork = 0;
    $out = [];
    foreach ($classes as $c) {
        $atRisk = count(array_filter(class_standings($conn, (int) $c['id']), fn ($s) => (bool) $s['at_risk']));
        $closed = (int) $c['closed_work'];
        $out[] = [
            'id'           => (int) $c['id'],
            'title'        => $c['title'],
            'subject'      => $c['subject'],
            'section'      => $c['section'],
            'term'         => $c['term'],
            'class_code'   => $c['class_code'],
            'teacher_id'   => (int) $c['teacher_id'],
            'teacher_name' => $c['teacher_name'],
            'students'     => (int) $c['students'],
            'assignments'  => (int) $c['assignments'],
            'on_time_pct'  => $closed > 0 ? round((int) $c['on_time'] / $closed * 100) : null,
            'missing'      => (int) $c['missing'],
            'at_risk'      => $atRisk,
        ];
        $totals['students'] += (int) $c['students'];
        $totals['missing']  += (int) $c['missing'];
        $totals['at_risk']  += $atRisk;
        $onTime += (int) $c['on_time'];
        $closedWork += $closed;
    }
    $totals['on_time_pct'] = $closedWork > 0 ? round($onTime / $closedWork * 100) : null;
    $teachers = rows($conn,
        "SELECT id, display_name AS name FROM users WHERE role = 'teacher' AND status = 'active' ORDER BY display_name");
    $last = rows($conn, "SELECT setting_value FROM app_settings WHERE setting_key = 'last_sweep_at'");
    return ['classes' => $out, 'totals' => $totals,
        'teachers' => array_map(fn ($t) => ['id' => (int) $t['id'], 'name' => $t['name']], $teachers),
        'last_sweep_at' => $last[0]['setting_value'] ?? null];
}

// a super admin corrects a final grade. the student's work is never touched: only the score
// changes, the old score and the reason go into grade_corrections (rows are only ever added),
// and the teacher and the student are told. after a correction the teacher can't regrade it,
// so a correction can't be quietly undone
function correct_grade($conn, array $user, array $in): array
{
    $denied = permission_denied($user, 'grades.correct');
    if ($denied !== null) {
        reply(['ok' => false, 'message' => $denied], 403);
    }
    $found = rows($conn,
        'SELECT cs.id, cs.task_id, cs.status, cs.score, cs.student_id, ct.title, ct.max_score, ct.classroom_id,
                c.title AS class_title, c.teacher_id, u.display_name AS student_name
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         INNER JOIN users u ON u.id = cs.student_id
         WHERE cs.id = ? LIMIT 1', 'i', [(int) ($in['submission_id'] ?? 0)]);
    if (!$found) {
        reply(['ok' => false, 'message' => 'That work was not found.'], 404);
    }
    $sub = $found[0];
    $oldScore = $sub['score'] === null ? null : (float) $sub['score'];
    try {
        [$newScore, $reason] = clean_correction($sub['status'], $in['score'] ?? null, (float) $sub['max_score'],
            $oldScore, $in['reason'] ?? '');
    } catch (InvalidArgumentException $e) {
        reply(['ok' => false, 'message' => $e->getMessage()], 400);
    }
    $actorId = (int) $user['id'];
    $subId   = (int) $sub['id'];

    mysqli_begin_transaction($conn);
    $stmt = mysqli_prepare($conn,
        'INSERT INTO grade_corrections (submission_id, old_score, new_score, reason, corrected_by) VALUES (?, ?, ?, ?, ?)');
    mysqli_stmt_bind_param($stmt, 'iddsi', $subId, $oldScore, $newScore, $reason, $actorId);
    mysqli_stmt_execute($stmt);
    $stmt = mysqli_prepare($conn, "UPDATE classroom_submissions SET score = ? WHERE id = ? AND status = 'graded'");
    mysqli_stmt_bind_param($stmt, 'di', $newScore, $subId);
    mysqli_stmt_execute($stmt);
    mysqli_commit($conn);

    $fmt = fn ($n) => $n === null ? '–' : rtrim(rtrim(number_format((float) $n, 2, '.', ''), '0'), '.');
    $change = $fmt($oldScore) . ' → ' . $fmt($newScore) . ' / ' . $fmt($sub['max_score']);
    log_security_event('GRADE_CORRECTED', $actorId, (int) $sub['student_id'],
        $sub['class_title'] . ' · ' . $sub['title'] . ': ' . $change . ' · Reason: ' . $reason);

    $body = 'Score ' . $change . ' · Reason: ' . mb_strimwidth($reason, 0, 120, '…');
    notify_users($conn, [(int) $sub['student_id']], 'grade_corrected',
        'Your grade was corrected: ' . $sub['title'], $body,
        'student-classroom/class/' . (int) $sub['classroom_id'] . '/task/' . (int) $sub['task_id'],
        $actorId, 'classroom_submission', 'CSUB-' . $subId);
    if ($sub['teacher_id'] !== null) {
        notify_users($conn, [(int) $sub['teacher_id']], 'grade_corrected',
            'A grade in ' . $sub['class_title'] . ' was corrected', $sub['student_name'] . ', ' . $sub['title'] . ': ' . $body,
            'teacher-classroom/class/' . (int) $sub['classroom_id'] . '/tab/gradebook',
            $actorId, 'classroom_submission', 'CSUB-' . $subId);
        flag_at_risk_students($conn, (int) $sub['classroom_id'], $sub['class_title'],
            (int) $sub['teacher_id'], (int) $sub['student_id']);
    }
    return ['ok' => true, 'score' => $newScore,
        'message' => 'Grade corrected: ' . $change . '. The teacher and the student were told.'];
}

try {
    $user = api_user();
    ensure_class_rules_schema($conn);

    // the admin's "Run deadline check now": the same sweep the scheduler runs
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $in = json_decode(file_get_contents('php://input'), true);
        if (($in['action'] ?? '') === 'correct_grade') {
            reply(correct_grade($conn, $user, is_array($in) ? $in : []));
        }
        if (($in['action'] ?? '') !== 'run_sweep') {
            reply(['ok' => false, 'message' => 'Unknown action.'], 400);
        }
        $denied = permission_denied($user, 'classes.manage');
        if ($denied !== null) {
            reply(['ok' => false, 'message' => $denied], 403);
        }
        $summary = run_deadline_sweep($conn);
        mysqli_query($conn, "INSERT INTO app_settings (setting_key, setting_value) VALUES ('last_sweep_at', NOW())
                             ON DUPLICATE KEY UPDATE setting_value = NOW()");
        reply(['ok' => true, 'summary' => $summary, 'message' => $summary['skipped']
            ? 'A check is already running. Try again in a moment.'
            : 'Deadline check done: closed ' . $summary['closed'] . ' assignment(s), marked ' . $summary['missing']
              . ' missing, ' . $summary['at_risk'] . ' student(s) at risk.']);
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
        reply(['ok' => false, 'message' => 'Method not allowed.'], 405);
    }
    maybe_run_deadline_sweep($conn);   // what we show is never older than the last minute

    $role = (string) $user['role'];
    $view = (string) ($_GET['view'] ?? '');

    if ($view === 'student') {
        if ($role !== 'student') {
            reply(['ok' => false, 'message' => 'This view is for students.'], 403);
        }
        reply(['ok' => true] + student_view($conn, (int) $user['id']));
    }
    if ($view === 'teacher' || $view === 'class' || $view === 'roster') {
        if (!in_array($role, ['teacher', 'admin', 'super_admin'], true)) {
            reply(['ok' => false, 'message' => 'This view is for teachers.'], 403);
        }
        reply(['ok' => true] + ($view === 'teacher' ? teacher_view($conn, $user)
            : ($view === 'roster' ? roster_view($conn, $user)
            : class_view($conn, $user, (int) ($_GET['class_id'] ?? 0)))));
    }
    if ($view === 'admin') {
        $denied = permission_denied($user, 'reports.view');
        if ($denied !== null) {
            reply(['ok' => false, 'message' => $denied], 403);
        }
        reply(['ok' => true] + admin_view($conn));
    }
    reply(['ok' => false, 'message' => 'Unknown view.'], 400);
} catch (Throwable $e) {
    error_log('api/gradebook.php error: ' . $e->getMessage());
    reply(['ok' => false, 'message' => 'Server error.'], 500);
}
