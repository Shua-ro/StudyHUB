<?php
// the student's header search: classes first, then class work, then the personal checklist.
//   GET ?q=words
// every group is limited in SQL to the classes the student is an approved member of
// (a row in classroom_members; a pending join request is not membership), so a student can
// never find another class's title, work or teacher through here. students only.
ob_start();
ini_set('display_errors', '0');

require __DIR__ . '/../includes/auth.php';
require_once __DIR__ . '/../includes/db.php';
require_once __DIR__ . '/../includes/tasks.php';        // search_tasks(), like_escape()
require_once __DIR__ . '/../includes/class_work.php';   // db_now() and the assignment rules

header('Content-Type: application/json; charset=utf-8');

const SEARCH_MAX_CLASSES = 5;
const SEARCH_MAX_WORK    = 8;

function reply($data, $code = 200)
{
    if (ob_get_length()) {
        ob_clean();
    }
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function search_rows($conn, string $sql, string $types, array $params): array
{
    $stmt = mysqli_prepare($conn, $sql);
    if (!$stmt) {
        throw new RuntimeException('Prepare failed: ' . mysqli_error($conn));
    }
    mysqli_stmt_bind_param($stmt, $types, ...$params);
    mysqli_stmt_execute($stmt);
    return mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);
}

// "web  sys-tems" -> ['web', 'sys', 'tems'] (at most 8 words)
function search_tokens(string $query): array
{
    $query = str_replace(['-', '_'], ' ', $query);
    return array_slice(preg_split('/\s+/u', trim($query), -1, PREG_SPLIT_NO_EMPTY), 0, 8);
}

// builds "every word must match one of $fields" plus a rank. $titleField gets the best score:
// starts with the word 100, a later word starts with it 80, anywhere in it 60, other fields 10.
// returns [where sql, where params, score sql, score params]
function search_clauses(array $tokens, string $titleField, array $fields): array
{
    $where = [];
    $whereParams = [];
    $score = [];
    $scoreParams = [];
    foreach ($tokens as $token) {
        $safe = like_escape($token);
        $anywhere = '%' . $safe . '%';
        $score[] = "CASE WHEN $titleField LIKE ? THEN 100 WHEN $titleField LIKE ? THEN 80
                         WHEN $titleField LIKE ? THEN 60 ELSE 10 END";
        array_push($scoreParams, $safe . '%', '% ' . $safe . '%', $anywhere);
        $where[] = '(' . implode(' OR ', array_map(function ($f) { return "$f LIKE ?"; }, $fields)) . ')';
        array_push($whereParams, ...array_fill(0, count($fields), $anywhere));
    }
    return [implode(' AND ', $where), $whereParams, implode(' + ', $score), $scoreParams];
}

// how the student's own submission looks in a result: a state key for colour and a label
function search_work_state(array $row, string $now): array
{
    $status = (string) $row['submission_status'];
    $timing = submission_timing($row['due_at'], $now, (string) $row['late_policy']);
    $late = (bool) $row['is_late'];
    $label = submission_status_label($status, $late);
    switch ($status) {
        case 'graded':
            return ['graded', 'Graded ' . search_number($row['score']) . '/' . search_number($row['max_score'])];
        case 'submitted':
            return ['turned', $label];
        case 'excused':
            return ['excused', $label];
        case 'missing':
            return $timing['state'] === 'closed' ? ['closed', 'Closed'] : ['missing', 'Missing'];
        default:
            if ($timing['state'] === 'closed') {
                return ['closed', 'Closed'];
            }
            return $timing['state'] === 'late' ? ['missing', 'Missing'] : ['todo', 'Not turned in'];
    }
}

function search_number($n): string
{
    return rtrim(rtrim(number_format((float) $n, 2, '.', ''), '0'), '.');
}

$user = api_user();
if (($user['role'] ?? 'student') !== 'student') {
    reply(['ok' => false, 'message' => 'Search is for students.'], 403);
}
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    reply(['ok' => false, 'message' => 'Use GET to search.'], 405);
}

$userId = (int) $user['id'];
$q = mb_substr(trim((string) ($_GET['q'] ?? '')), 0, 100);
$tokens = search_tokens($q);

try {
    $now = db_now($conn);
    $out = ['ok' => true, 'query' => $q, 'now' => $now, 'classes' => [], 'work' => [],
            'checklist' => ['ids' => [], 'archived' => 0]];
    if (!$tokens) {
        reply($out);
    }

    // classes: approved membership only
    [$where, $whereP, $score, $scoreP] = search_clauses(
        $tokens, 'c.title',
        ['c.title', 'c.subject', 'c.section', 'c.class_code', 'u.display_name']
    );
    $rows = search_rows($conn,
        "SELECT c.id, c.title, c.subject, c.section, c.class_code, u.display_name AS teacher, ($score) AS score
         FROM classroom_members m
         INNER JOIN classrooms c ON c.id = m.classroom_id
         LEFT JOIN users u ON u.id = c.teacher_id
         WHERE m.student_id = ? AND $where
         ORDER BY score DESC, c.title ASC
         LIMIT " . SEARCH_MAX_CLASSES,
        str_repeat('s', count($scoreP)) . 'i' . str_repeat('s', count($whereP)),
        array_merge($scoreP, [$userId], $whereP));
    foreach ($rows as $r) {
        $out['classes'][] = [
            'id' => (int) $r['id'], 'title' => $r['title'], 'subject' => $r['subject'],
            'section' => $r['section'], 'code' => $r['class_code'], 'teacher' => $r['teacher'],
        ];
    }

    // class work: only from classes the student is an approved member of
    [$where, $whereP, $score, $scoreP] = search_clauses(
        $tokens, 'ct.title', ['ct.title', 'ct.description', 'c.title']
    );
    $rows = search_rows($conn,
        "SELECT ct.id, ct.classroom_id, ct.title, ct.due_at, ct.late_policy, ct.max_score,
                c.title AS class_title, COALESCE(cs.status, 'assigned') AS submission_status,
                COALESCE(cs.is_late, 0) AS is_late, cs.score, ($score) AS score_rank
         FROM classroom_members m
         INNER JOIN classroom_tasks ct ON ct.classroom_id = m.classroom_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         LEFT JOIN classroom_submissions cs ON cs.task_id = ct.id AND cs.student_id = m.student_id
         WHERE m.student_id = ? AND $where
         ORDER BY score_rank DESC, ct.due_at IS NULL, ct.due_at ASC, ct.id DESC
         LIMIT " . SEARCH_MAX_WORK,
        str_repeat('s', count($scoreP)) . 'i' . str_repeat('s', count($whereP)),
        array_merge($scoreP, [$userId], $whereP));
    foreach ($rows as $r) {
        [$state, $label] = search_work_state($r, $now);
        $out['work'][] = [
            'id' => (int) $r['id'], 'classId' => (int) $r['classroom_id'], 'classTitle' => $r['class_title'],
            'title' => $r['title'], 'dueAt' => $r['due_at'], 'state' => $state, 'stateLabel' => $label,
        ];
    }

    // the personal checklist (the same search api/tasks.php?q= uses)
    $out['checklist'] = search_tasks($conn, $userId, $q);
} catch (Throwable $e) {
    error_log('api/search.php: ' . $e->getMessage());
    reply(['ok' => false, 'message' => 'Search failed.'], 500);
}

reply($out);
