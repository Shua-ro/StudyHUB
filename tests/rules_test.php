<?php
// checks the assignment rules in includes/assignment_rules.php.
// run: php tests/rules_test.php   (no database needed; exits 1 if anything fails)

require __DIR__ . '/../includes/assignment_rules.php';
require __DIR__ . '/../includes/task_rules.php';

$failed = 0;
$passed = 0;

function check(string $name, $actual, $expected): void
{
    global $failed, $passed;
    if ($actual === $expected) {
        $passed++;
        return;
    }
    $failed++;
    echo "FAIL $name\n  expected: " . var_export($expected, true) . "\n  actual:   " . var_export($actual, true) . "\n";
}

function throws(string $name, callable $fn): void
{
    global $failed, $passed;
    try {
        $fn();
    } catch (InvalidArgumentException $e) {
        $passed++;
        return;
    }
    $failed++;
    echo "FAIL $name\n  expected an InvalidArgumentException\n";
}

$due = '2026-12-18 17:00:00';

// ---- timing ----
check('no deadline is always on time',
    submission_timing(null, '2030-01-01 00:00:00', 'reject'), ['state' => 'on_time', 'days_late' => 0]);
check('before the deadline',
    submission_timing($due, '2026-12-18 16:59:59', 'penalty'), ['state' => 'on_time', 'days_late' => 0]);
check('exactly at the deadline is on time',
    submission_timing($due, $due, 'penalty'), ['state' => 'on_time', 'days_late' => 0]);
check('1 second late counts as 1 day',
    submission_timing($due, '2026-12-18 17:00:01', 'penalty'), ['state' => 'late', 'days_late' => 1]);
check('exactly 24 hours late is 1 day',
    submission_timing($due, '2026-12-19 17:00:00', 'penalty'), ['state' => 'late', 'days_late' => 1]);
check('25 hours late is 2 days',
    submission_timing($due, '2026-12-19 18:00:00', 'accept'), ['state' => 'late', 'days_late' => 2]);
check('reject policy closes after the deadline',
    submission_timing($due, '2026-12-18 17:00:01', 'reject'), ['state' => 'closed', 'days_late' => 1]);
check('reject policy still open before the deadline',
    submission_timing($due, '2026-12-18 12:00:00', 'reject'), ['state' => 'on_time', 'days_late' => 0]);

// ---- penalty ----
check('on time: no penalty', apply_late_penalty(90, 0, 'penalty', 10), [90.0, 0.0]);
check('2 days late at 10%/day', apply_late_penalty(90, 2, 'penalty', 10), [72.0, 20.0]);
check('penalty capped at 100%', apply_late_penalty(90, 15, 'penalty', 10), [0.0, 100.0]);
check('accept policy: late but no penalty', apply_late_penalty(90, 3, 'accept', 10), [90.0, 0.0]);
check('0% per day: no penalty', apply_late_penalty(90, 3, 'penalty', 0), [90.0, 0.0]);
check('rounds to 2 decimals', apply_late_penalty(33.33, 1, 'penalty', 10), [30.0, 10.0]);

// ---- standing ----
$standing = standing_from_rows([
    ['status' => 'graded',    'score' => 90, 'max_score' => 100, 'is_late' => 0],
    ['status' => 'graded',    'score' => 36, 'max_score' => 50,  'is_late' => 1],   // 72%
    ['status' => 'missing',   'score' => null, 'max_score' => 100, 'is_late' => 0], // 0%
    ['status' => 'excused',   'score' => null, 'max_score' => 100, 'is_late' => 0], // ignored
    ['status' => 'submitted', 'score' => null, 'max_score' => 100, 'is_late' => 0], // pending
    ['status' => 'assigned',  'score' => null, 'max_score' => 100, 'is_late' => 0], // pending
]);
check('average counts graded and missing only', $standing['average'], 54.0);
check('missing count', $standing['missing'], 1);
check('late count', $standing['late'], 1);
check('pending count', $standing['pending'], 2);
check('graded count', $standing['graded'], 2);
check('no decided work: no average', standing_from_rows([['status' => 'assigned']])['average'], null);

// ---- weighted standing ----
$cats = [['id' => 1, 'name' => 'Labs', 'weight' => 60], ['id' => 2, 'name' => 'Quizzes', 'weight' => 40]];
$g = fn ($score, $cat, $status = 'graded') => ['status' => $status, 'score' => $score, 'max_score' => 100, 'category_id' => $cat, 'is_late' => 0];

$w = standing_from_rows([$g(80, 1), $g(100, 1), $g(50, 2)], $cats);
check('weighted: labs 90 x 60 + quizzes 50 x 40', $w['average'], 74.0);
check('weighted: mode', $w['mode'], 'weighted');
check('weighted: category rows', $w['categories'], [
    ['id' => 1, 'name' => 'Labs', 'weight' => 60, 'average' => 90.0, 'counted' => true],
    ['id' => 2, 'name' => 'Quizzes', 'weight' => 40, 'average' => 50.0, 'counted' => true]]);
check('weighted: all categories counted is not partial', $w['partial'], false);
check('weighted: nothing uncategorized', $w['uncategorized'], 0);
check('weighted: graded count still counts every graded row', $w['graded'], 3);

$p = standing_from_rows([$g(80, 1), $g(100, 1), ['status' => 'assigned', 'category_id' => 2]], $cats);
check('empty category is skipped and weights rescale', $p['average'], 90.0);
check('empty category: partial', $p['partial'], true);
check('empty category: shown as not counted', [$p['categories'][1]['average'], $p['categories'][1]['counted']], [null, false]);
check('empty category: pending still counted', $p['pending'], 1);
check('all categories empty: no average', standing_from_rows([['status' => 'assigned', 'category_id' => 1]], $cats)['average'], null);
check('no rows at all: no average, partial', [standing_from_rows([], $cats)['average'], standing_from_rows([], $cats)['partial']], [null, true]);

$m = standing_from_rows([$g(100, 1), ['status' => 'missing', 'category_id' => 1], $g(60, 2)], $cats);
check('missing counts 0 inside its own category', $m['average'], round((50 * 60 + 60 * 40) / 100, 1));
check('missing count in weighted mode', $m['missing'], 1);

$x = standing_from_rows([$g(70, 1), ['status' => 'excused', 'category_id' => 2]], $cats);
check('excused leaves its category out', $x['average'], 70.0);
check('excused category is skipped (partial)', $x['partial'], true);
$x2 = standing_from_rows([$g(70, 1), $g(90, 1), ['status' => 'excused', 'category_id' => 1]], $cats);
check('excused work does not pull its category down', $x2['average'], 80.0);

$u = standing_from_rows([$g(100, 1), $g(0, null), $g(0, 99), ['status' => 'missing']], $cats);
check('uncategorized rows do not count', $u['average'], 100.0);
check('uncategorized rows are reported', $u['uncategorized'], 3);
check('uncategorized missing still counts as missing', $u['missing'], 1);
check('weights that are not 100 still rescale',
    standing_from_rows([$g(100, 1), $g(0, 2)], [['id' => 1, 'name' => 'A', 'weight' => 30], ['id' => 2, 'name' => 'B', 'weight' => 10]])['average'], 75.0);

$avg = standing_from_rows([$g(80, 1), $g(60, null)]);
check('null categories: simple average, category ids ignored', $avg['average'], 70.0);
check('null categories: mode', $avg['mode'], 'average');
check('null categories: no category list', [$avg['categories'], $avg['uncategorized'], $avg['partial']], [[], 0, false]);

// ---- college grade ----
check('college 100', college_grade(100.0), '1.00');
check('college 96 is 1.00', college_grade(96.0), '1.00');
check('college 95 is 1.25', college_grade(95.0), '1.25');
check('college 93 is 1.25', college_grade(93.0), '1.25');
check('college 92 is 1.50', college_grade(92.0), '1.50');
check('college 90 is 1.50', college_grade(90.0), '1.50');
check('college 89 is 1.75', college_grade(89.0), '1.75');
check('college 87 is 1.75', college_grade(87.0), '1.75');
check('college 86 is 2.00', college_grade(86.0), '2.00');
check('college 84 is 2.00', college_grade(84.0), '2.00');
check('college 83 is 2.25', college_grade(83.0), '2.25');
check('college 81 is 2.25', college_grade(81.0), '2.25');
check('college 80 is 2.50', college_grade(80.0), '2.50');
check('college 78 is 2.50', college_grade(78.0), '2.50');
check('college 77 is 2.75', college_grade(77.0), '2.75');
check('college 76 is 2.75', college_grade(76.0), '2.75');
check('college 75 is 3.00', college_grade(75.0), '3.00');
check('college 74 fails', college_grade(74.0), '5.00');
check('college 0 fails', college_grade(0.0), '5.00');
check('college rounds first: 95.5 is 1.00', college_grade(95.5), '1.00');
check('college rounds first: 74.6 is 3.00', college_grade(74.6), '3.00');
check('college rounds first: 74.4 fails', college_grade(74.4), '5.00');
check('college null stays null', college_grade(null), null);

// ---- grading settings ----
$ok = clean_grading(['mode' => 'weighted', 'scale' => 'college',
    'categories' => [['id' => 5, 'name' => ' Labs ', 'weight' => 60], ['name' => 'Quizzes', 'weight' => '40']]]);
check('grading ok', $ok['ok'], true);
check('grading cleaned', [$ok['mode'], $ok['scale'], $ok['categories']], ['weighted', 'college', [
    ['id' => 5, 'name' => 'Labs', 'weight' => 60, 'position' => 1],
    ['id' => null, 'name' => 'Quizzes', 'weight' => 40, 'position' => 2]]]);
$bad = fn (array $in) => clean_grading($in)['ok'];
$two = fn ($a, $b) => [['name' => 'A', 'weight' => $a], ['name' => 'B', 'weight' => $b]];
check('grading rejects a sum under 100', $bad(['mode' => 'weighted', 'categories' => $two(60, 30)]), false);
check('grading rejects a sum over 100', $bad(['mode' => 'weighted', 'categories' => $two(60, 50)]), false);
check('grading sum message names the total', str_contains(clean_grading(['mode' => 'weighted', 'categories' => $two(60, 30)])['message'], '90'), true);
check('grading rejects duplicate names', $bad(['mode' => 'weighted', 'categories' => [['name' => 'Labs', 'weight' => 50], ['name' => 'Labs', 'weight' => 50]]]), false);
check('grading duplicate names ignore case and spacing', $bad(['mode' => 'weighted', 'categories' => [['name' => 'Labs', 'weight' => 50], ['name' => ' labs ', 'weight' => 50]]]), false);
$nine = [];
for ($i = 1; $i <= 9; $i++) {
    $nine[] = ['name' => "C$i", 'weight' => $i < 9 ? 11 : 12];
}
check('grading rejects 9 categories', $bad(['mode' => 'weighted', 'categories' => $nine]), false);
check('grading accepts 8 categories', $bad(['mode' => 'weighted', 'categories' => array_slice($nine, 0, 7) + [7 => ['name' => 'C8', 'weight' => 23]]]), true);
check('grading rejects weight 0', $bad(['mode' => 'weighted', 'categories' => $two(0, 100)]), false);
check('grading rejects weight 101', $bad(['mode' => 'weighted', 'categories' => [['name' => 'A', 'weight' => 101]]]), false);
check('grading accepts one category of 100', $bad(['mode' => 'weighted', 'categories' => [['name' => 'All', 'weight' => 100]]]), true);
check('grading rejects a fractional weight', $bad(['mode' => 'weighted', 'categories' => $two(50.5, 49.5)]), false);
check('grading rejects an empty name', $bad(['mode' => 'weighted', 'categories' => [['name' => '  ', 'weight' => 100]]]), false);
check('grading rejects a 41-character name', $bad(['mode' => 'weighted', 'categories' => [['name' => str_repeat('x', 41), 'weight' => 100]]]), false);
check('grading rejects weighted with no categories', $bad(['mode' => 'weighted', 'categories' => []]), false);
check('grading rejects an unknown mode', $bad(['mode' => 'bell-curve']), false);
check('grading rejects an unknown scale', $bad(['mode' => 'average', 'scale' => 'letters']), false);
check('average mode saves categories without a 100 total', clean_grading(['mode' => 'average', 'categories' => $two(10, 10)])['ok'], true);
check('average mode with no categories is fine', clean_grading(['mode' => 'average'])['scale'], 'percent');

// ---- at risk ----
check('fine student', at_risk_reasons(['average' => 88.0, 'missing' => 1]), []);
check('2 missing is at risk', at_risk_reasons(['average' => 80.0, 'missing' => 2]), ['2 missing assignments']);
check('below passing is at risk', at_risk_reasons(['average' => 74.9, 'missing' => 0]),
    ['Average 74.9% (passing is 75%)']);
check('exactly passing is fine', at_risk_reasons(['average' => 75.0, 'missing' => 0]), []);
check('no average yet is fine', at_risk_reasons(['average' => null, 'missing' => 0]), []);
check('both reasons', count(at_risk_reasons(['average' => 40.0, 'missing' => 3])), 2);

// ---- labels ----
check('label late', submission_status_label('submitted', true), 'Turned in late');
check('label assigned', submission_status_label('assigned', false), 'Assigned');

// ---- form input ----
check('datetime-local input', clean_due_at('2026-12-18T17:00'), '2026-12-18 17:00:00');
check('empty due date', clean_due_at(''), null);
throws('invalid due date', fn () => clean_due_at('2026-02-30T10:00'));
throws('garbage due date', fn () => clean_due_at('tomorrow'));
check('unknown policy falls back', clean_late_policy('whatever'), 'penalty');
check('penalty clamped', clean_penalty_pct('250'), 100);
check('empty penalty uses default', clean_penalty_pct(''), 10);
throws('non-numeric penalty', fn () => clean_penalty_pct('ten'));

// ---- grade corrections ----
check('correction ok', clean_correction('graded', '92', 100, 88, 'Appeal approved, memo 12-03'), [92.0, 'Appeal approved, memo 12-03']);
check('correction reason tidied', clean_correction('graded', 50, 50, 40, "  Rubric   was misread  ")[1], 'Rubric was misread');
throws('correct ungraded work', fn () => clean_correction('submitted', 90, 100, null, 'Appeal approved, memo'));
throws('correction above max', fn () => clean_correction('graded', 101, 100, 88, 'Appeal approved, memo'));
throws('correction below zero', fn () => clean_correction('graded', -1, 100, 88, 'Appeal approved, memo'));
throws('correction not a number', fn () => clean_correction('graded', 'ninety', 100, 88, 'Appeal approved, memo'));
throws('correction same score', fn () => clean_correction('graded', 88, 100, 88, 'Appeal approved, memo'));
throws('correction without a reason', fn () => clean_correction('graded', 92, 100, 88, 'typo'));

// ---- changing work and deadlines after the fact ----
check('update before the deadline', can_update_submission('submitted', false, 'on_time'), true);
check('on-time work locked after the deadline', can_update_submission('submitted', false, 'late'), false);
check('late work can still be updated', can_update_submission('submitted', true, 'late'), true);
check('nothing changes once closed', can_update_submission('submitted', true, 'closed'), false);
check('missing work can be turned in late', can_update_submission('missing', false, 'late'), true);
check('graded work is final', can_update_submission('graded', false, 'on_time'), false);
check('excused work takes nothing', can_update_submission('excused', false, 'on_time'), false);
check('deadline moved later', deadline_change_allowed('2026-12-10 17:00:00', '2026-12-12 17:00:00', '2026-12-11 09:00:00'), true);
check('deadline removed', deadline_change_allowed('2026-12-10 17:00:00', null, '2026-12-11 09:00:00'), true);
check('earlier, nothing turned in', deadline_change_allowed('2026-12-10 17:00:00', '2026-12-08 17:00:00', null), true);
check('earlier, all work still on time', deadline_change_allowed('2026-12-10 17:00:00', '2026-12-08 17:00:00', '2026-12-07 10:00:00'), true);
check('earlier would make work late', deadline_change_allowed('2026-12-10 17:00:00', '2026-12-08 17:00:00', '2026-12-09 10:00:00'), false);
check('adding a deadline before work came in', deadline_change_allowed(null, '2026-12-08 17:00:00', '2026-12-09 10:00:00'), false);

// ---- personal task workflow (matches TRANSITION_MATRIX in js/app.js) ----
check('to do can be finished', allowed_task_transition('To do', 'Done'), true);
check('to do cannot be archived', allowed_task_transition('To do', 'Archived'), false);
check('to do cannot jump to review', allowed_task_transition('To do', 'In review'), false);
check('in progress can be finished', allowed_task_transition('In progress', 'Done'), true);
check('in progress can go back to to do', allowed_task_transition('In progress', 'To do'), true);
check('in progress cannot be archived', allowed_task_transition('In progress', 'Archived'), false);
check('in review can be finished', allowed_task_transition('In review', 'Done'), true);
check('in review can go back to to do', allowed_task_transition('In review', 'To do'), true);
check('done can be reopened', allowed_task_transition('Done', 'To do'), true);
check('done can be archived', allowed_task_transition('Done', 'Archived'), true);
check('done cannot go to in progress', allowed_task_transition('Done', 'In progress'), false);
check('archived is final: in review', allowed_task_transition('Archived', 'In review'), false);
check('archived is final: to do', allowed_task_transition('Archived', 'To do'), false);
check('a status cannot move to itself', allowed_task_transition('To do', 'To do'), false);
check('unknown status', allowed_task_transition('Somewhere', 'Done'), false);

// ---- personal task input ----
check('valid date', clean_task_date('2026-12-31'), '2026-12-31');
check('no date', clean_task_date(''), null);
check('null date', clean_task_date(null), null);
throws('date in the wrong format', fn () => clean_task_date('not-a-date'));
throws('date that does not exist', fn () => clean_task_date('2026-02-31'));
throws('date with a time', fn () => clean_task_date('2026-12-31 10:00'));
throws('date as a number', fn () => clean_task_date(20261231));
check('estimate in minutes', clean_task_minutes(90), 90);
check('estimate as a numeric string', clean_task_minutes('45'), 45);
check('no estimate uses the default', clean_task_minutes(null), 60);
check('empty estimate uses the default', clean_task_minutes(''), 60);
check('the largest estimate', clean_task_minutes(6000), 6000);
throws('negative estimate', fn () => clean_task_minutes(-2));
throws('zero estimate', fn () => clean_task_minutes(0));
throws('negative estimate as a string', fn () => clean_task_minutes('-2'));
throws('estimate that is not a number', fn () => clean_task_minutes('soon'));
throws('fractional estimate', fn () => clean_task_minutes(1.5));
throws('estimate over 100 hours', fn () => clean_task_minutes(6001));
throws('estimate as a list', fn () => clean_task_minutes([5]));

// ---- task edit history: what changed, from and to ----
$before = ['title' => 'Essay', 'subject' => 'English', 'description' => 'draft', 'due' => '2026-12-20', 'priority' => 'Medium'];
check('priority and due date edit',
    describe_task_changes($before, ['priority' => 'High', 'due' => '2026-12-22'] + $before),
    'Priority: Medium → High; Due: Dec 20 → Dec 22');
check('title edit', describe_task_changes($before, ['title' => 'Essay 2'] + $before), 'Title: Essay → Essay 2');
$thisYear = ['due' => date('Y') . '-12-20'] + $before;   // no year is shown for a date in the current year
check('due date added', describe_task_changes(['due' => null] + $before, $thisYear), 'Due: none → Dec 20');
check('due date removed', describe_task_changes($thisYear, ['due' => null] + $before), 'Due: Dec 20 → none');
check('due date in another year', describe_task_changes($before, ['due' => '2027-01-05'] + $before), 'Due: Dec 20, 2026 → Jan 5, 2027');
check('description edit is not quoted', describe_task_changes($before, ['description' => 'final draft'] + $before), 'Description changed');
check('nothing changed', describe_task_changes($before, $before), 'No changes');
check('long text is shortened', describe_task_changes($before, ['title' => str_repeat('x', 60)] + $before),
    'Title: Essay → ' . str_repeat('x', 39) . '…');

echo ($failed ? "FAILED" : "OK") . ": $passed passed, $failed failed\n";
exit($failed ? 1 : 0);
