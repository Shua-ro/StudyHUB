<?php
// checks the assignment rules in includes/assignment_rules.php.
// run: php tests/rules_test.php   (no database needed; exits 1 if anything fails)

require __DIR__ . '/../includes/assignment_rules.php';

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

echo ($failed ? "FAILED" : "OK") . ": $passed passed, $failed failed\n";
exit($failed ? 1 : 0);
