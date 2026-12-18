<?php
// demo data for presenting StudyHub: one class with a teacher, five students and four
// assignments in every state the system handles. run it again any time to start the demo over.
//
//   C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\jobs\seed_demo.php
//
// every demo account uses the password below. they all end in @studyhub.local and
// the demo.* user names make them easy to tell apart from real accounts.
//   admin     demo.admin@studyhub.local   (sets up classes, sees every class's numbers)
//   teacher   demo.teacher@studyhub.local
//   students  demo.alex / demo.bea / demo.carlo / demo.dina / demo.eli  @studyhub.local
//
// what the class looks like right after seeding (times are relative to when you run it):
//   Lab 1  closed 10 days ago   graded; Carlo was 2 days late (penalty applied); Dina missing
//   Lab 2  closed 3 days ago    mostly graded; Eli's work waits for grading; Dina missing
//   Quiz 1 due in 3 days        no late work accepted; Alex already turned it in
//   Lab 3  due 2 MINUTES after seeding, 10% a day late penalty; Alex and Bea turned it in
//          -> when it passes, the sweep marks Carlo, Dina and Eli missing and flags Eli at risk
//   Dina (2 missing) and Carlo (average below 75%) are already at risk

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/../includes/class_work.php';

const DEMO_PASSWORD   = 'demo1234';
const DEMO_CLASS_CODE = 'WEB-3A';

ensure_class_rules_schema($conn);

function demo_exec($conn, string $sql, string $types = '', array $params = []): mysqli_stmt
{
    $stmt = mysqli_prepare($conn, $sql);
    if ($types !== '') {
        mysqli_stmt_bind_param($stmt, $types, ...$params);
    }
    mysqli_stmt_execute($stmt);
    return $stmt;
}

function demo_user($conn, string $email, string $name, string $role): int
{
    $hash = password_hash(DEMO_PASSWORD, PASSWORD_DEFAULT);
    demo_exec($conn,
        "INSERT INTO users (username, display_name, role, status, password_hash) VALUES (?, ?, ?, 'active', ?)
         ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), role = VALUES(role), status = 'active',
                                 password_hash = VALUES(password_hash), must_change_password = 0",
        'ssss', [$email, $name, $role, $hash]);
    $stmt = demo_exec($conn, 'SELECT id FROM users WHERE username = ?', 's', [$email]);
    return (int) mysqli_fetch_row(mysqli_stmt_get_result($stmt))[0];
}

// a time relative to the database clock, e.g. '-10 DAY' or '+2 MINUTE'
function demo_time($conn, string $offset): string
{
    [$n, $unit] = explode(' ', $offset);
    return (string) mysqli_fetch_row(mysqli_query($conn,
        'SELECT NOW() + INTERVAL ' . (int) $n . ' ' . (in_array($unit, ['DAY', 'MINUTE', 'HOUR'], true) ? $unit : 'DAY')))[0];
}

mysqli_begin_transaction($conn);
try {
    $adminId  = demo_user($conn, 'demo.admin@studyhub.local', 'Registrar Admin', 'admin');

    $teacher  = demo_user($conn, 'demo.teacher@studyhub.local', 'Prof. Dana Cruz', 'teacher');
    $students = [];
    foreach (['alex' => 'Alex Santos', 'bea' => 'Bea Lim', 'carlo' => 'Carlo Mendoza',
              'dina' => 'Dina Uy', 'eli' => 'Eli Navarro'] as $key => $name) {
        $students[$key] = demo_user($conn, "demo.$key@studyhub.local", "$name", 'student');
    }

    // start over: the old demo class takes its assignments, work and posts with it (foreign keys)
    demo_exec($conn, 'DELETE FROM classrooms WHERE class_code = ?', 's', [DEMO_CLASS_CODE]);
    $demoIds = array_merge([$adminId, $teacher], array_values($students));
    $in = implode(',', $demoIds);
    mysqli_query($conn, "DELETE FROM notifications WHERE user_id IN ($in)");

    demo_exec($conn,
        "INSERT INTO classrooms (teacher_id, class_code, title, subject, section, term, created_by)
         VALUES (?, ?, 'Web Systems and Technologies', 'IT 312', 'BSIT 3-A', '2nd Sem 2026-2027', ?)",
        'isi', [$teacher, DEMO_CLASS_CODE, $adminId]);
    $classId = (int) mysqli_insert_id($conn);
    foreach ($students as $id) {
        demo_exec($conn, 'INSERT INTO classroom_members (classroom_id, student_id) VALUES (?, ?)', 'ii', [$classId, $id]);
    }

    // weighted grading: Labs 60, Quizzes 40 (the scale stays 'percent', which is the default)
    demo_exec($conn, "UPDATE classrooms SET grading_mode = 'weighted', grade_scale = 'percent' WHERE id = ?", 'i', [$classId]);
    $categoryIds = [];
    foreach ([['Labs', 60], ['Quizzes', 40]] as $position => [$catName, $catWeight]) {
        demo_exec($conn, 'INSERT INTO grade_categories (classroom_id, name, weight, position) VALUES (?, ?, ?, ?)',
            'isii', [$classId, $catName, $catWeight, $position + 1]);
        $categoryIds[$catName] = (int) mysqli_insert_id($conn);
    }

    // [title, due offset, policy, penalty %, closed?, instructions]
    $assignments = [
        'lab1'  => ['Lab 1: HTML Page Structure', '-10 DAY', 'penalty', 10, true,
                    'Build a personal profile page using semantic HTML: header, nav, main, section, footer.'],
        'lab2'  => ['Lab 2: CSS Layout with Flexbox', '-3 DAY', 'penalty', 10, true,
                    'Style your profile page with a responsive two-column layout using flexbox.'],
        'quiz1' => ['Quiz 1: HTML Forms', '+3 DAY', 'reject', 0, false,
                    'Answer the 10 questions on form elements and validation. No late submissions.'],
        'lab3'  => ['Lab 3: JavaScript Basics', '+2 MINUTE', 'penalty', 10, false,
                    'Add a dark-mode toggle to your profile page with JavaScript.'],
    ];
    $taskIds = [];
    $dueAts = [];
    foreach ($assignments as $key => [$title, $offset, $policy, $pct, $closed, $desc]) {
        $categoryId = $categoryIds[$key === 'quiz1' ? 'Quizzes' : 'Labs'];
        $dueAt = demo_time($conn, $offset);
        $dueAts[$key] = $dueAt;
        $closedAt = $closed ? $dueAt : null;
        demo_exec($conn,
            'INSERT INTO classroom_tasks (classroom_id, teacher_id, title, description, due_date, due_at,
                                          late_policy, late_penalty_pct, closed_at, max_score, created_at, category_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 100, ? - INTERVAL 7 DAY, ?)',
            'issssssissi', [$classId, $teacher, $title, $desc, substr($dueAt, 0, 10), $dueAt, $policy, $pct, $closedAt, $dueAt, $categoryId]);
        $taskIds[$key] = (int) mysqli_insert_id($conn);
        create_assignment_rows($conn, $taskIds[$key]);
    }

    // [assignment, student, status, raw score or null, days late, feedback]
    $work = [
        ['lab1', 'alex',  'graded', 95, 0, 'Clean, well-structured markup.'],
        ['lab1', 'bea',   'graded', 88, 0, 'Good. Use <nav> for the menu.'],
        ['lab1', 'carlo', 'graded', 80, 2, 'Solid work, but two days late.'],
        ['lab1', 'dina',  'missing', null, 0, ''],
        ['lab1', 'eli',   'graded', 90, 0, 'Nice semantic structure.'],
        ['lab2', 'alex',  'graded', 92, 0, 'Responsive and tidy.'],
        ['lab2', 'bea',   'graded', 85, 0, 'Check the gap on small screens.'],
        ['lab2', 'carlo', 'graded', 62, 0, 'Layout breaks below 600px.'],
        ['lab2', 'dina',  'missing', null, 0, ''],
        ['lab2', 'eli',   'submitted', null, 0, ''],
        ['quiz1', 'alex', 'submitted', null, 0, ''],
        ['lab3', 'alex',  'submitted', null, 0, ''],
        ['lab3', 'bea',   'submitted', null, 0, ''],
    ];
    foreach ($work as [$key, $who, $status, $raw, $daysLate, $feedback]) {
        // on time: an hour before the deadline (or before now, if the deadline is still ahead).
        // late: an hour before the end of its last late day
        $due = strtotime($dueAts[$key]);
        $submittedAt = $status === 'missing' ? null : date('Y-m-d H:i:s', $daysLate > 0
            ? $due + $daysLate * 86400 - 3600
            : min($due, strtotime(db_now($conn))) - 3600);
        [$final, $pct] = $raw === null ? [null, 0.0]
            : apply_late_penalty((float) $raw, $daysLate, $assignments[$key][2], $assignments[$key][3]);
        $text = $status === 'missing' ? null : 'https://github.com/demo-' . $who . '/web-systems';
        demo_exec($conn,
            'UPDATE classroom_submissions
             SET status = ?, submission_text = ?, submitted_at = ?, is_late = ?, days_late = ?,
                 raw_score = ?, penalty_pct = ?, score = ?, feedback = ?,
                 graded_at = IF(? = \'graded\', NOW(), NULL), graded_by = IF(? = \'graded\', ?, NULL)
             WHERE task_id = ? AND student_id = ?',
            'sssiidddsssiii',
            [$status, $text, $submittedAt, $daysLate > 0 ? 1 : 0, $daysLate, $raw, $pct, $final,
             $feedback === '' ? null : $feedback, $status, $status, $teacher, $taskIds[$key], $students[$who]]);
    }

    demo_exec($conn,
        "INSERT INTO classroom_posts (classroom_id, author_id, title, content)
         VALUES (?, ?, 'Welcome to Web Systems', 'Labs are due at 5:00 PM unless stated otherwise. Late labs lose 10% per day.')",
        'ii', [$classId, $teacher]);

    mysqli_commit($conn);
} catch (Throwable $e) {
    mysqli_rollback($conn);
    fwrite(STDERR, 'Seeding failed: ' . $e->getMessage() . "\n");
    exit(1);
}

echo "Demo class " . DEMO_CLASS_CODE . " is ready (class id $classId).\n";
echo "Lab 3 is due at {$dueAts['lab3']}; after that, the deadline sweep marks Carlo, Dina and Eli missing.\n";
foreach (class_standings($conn, $classId) as $s) {
    printf("  %-28s average %5s  missing %d  %s\n", $s['name'], $s['average'] === null ? '-' : $s['average'] . '%',
        $s['missing'], $s['at_risk'] ? 'AT RISK: ' . implode('; ', $s['at_risk']) : '');
}
