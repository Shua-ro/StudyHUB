<?php
// ---------- the class assignment rules ----------
// every decision the system makes about a student's work lives here: on time or late,
// closed or still open, how much a late penalty takes off, what a student's standing is
// and whether they are at risk. these are plain functions with no database access, so
// tests/rules_test.php can check them directly. the APIs and the deadline sweep
// (includes/deadline_sweep.php) call them; nothing else decides these things.
//
// times are 'Y-m-d H:i:s' strings from MySQL. callers pass the database's NOW() as $now,
// so PHP and MySQL never disagree about the time.

const LATE_POLICIES      = ['accept', 'penalty', 'reject'];
const DEFAULT_LATE_POLICY = 'penalty';
const DEFAULT_PENALTY_PCT = 10;     // percent of the earned score, per day late
const AT_RISK_MISSING     = 2;      // this many missing assignments flags a student
const PASSING_PCT         = 75.0;   // an average below this flags a student

// submission statuses, in the order a piece of work moves through them
const SUBMISSION_STATUSES = ['assigned', 'submitted', 'graded', 'missing', 'excused'];

function rules_time(string $value): int
{
    // both sides come from the same MySQL clock, so reading them in one fixed zone is enough
    $t = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $value, new DateTimeZone('UTC'));
    if ($t === false) {
        throw new InvalidArgumentException("Bad time: $value");
    }
    return $t->getTimestamp();
}

// can work be turned in now, and is it late?
//   on_time  before or exactly at the deadline (or there is no deadline)
//   late     after the deadline; days_late counts started days (1 second late = 1 day)
//   closed   after the deadline and the policy is 'reject'
function submission_timing(?string $dueAt, string $now, string $policy): array
{
    if ($dueAt === null || $dueAt === '') {
        return ['state' => 'on_time', 'days_late' => 0];
    }
    $secondsLate = rules_time($now) - rules_time($dueAt);
    if ($secondsLate <= 0) {
        return ['state' => 'on_time', 'days_late' => 0];
    }
    $daysLate = (int) ceil($secondsLate / 86400);
    if ($policy === 'reject') {
        return ['state' => 'closed', 'days_late' => $daysLate];
    }
    return ['state' => 'late', 'days_late' => $daysLate];
}

// the teacher grades the work itself (raw); the system takes the late penalty off.
// the penalty is a percent of the raw score per day late, capped at 100.
// returns [final score, penalty percent applied]
function apply_late_penalty(float $raw, int $daysLate, string $policy, int $pctPerDay): array
{
    if ($policy !== 'penalty' || $daysLate <= 0 || $pctPerDay <= 0) {
        return [round($raw, 2), 0.0];
    }
    $pct = (float) min(100, $daysLate * $pctPerDay);
    return [round($raw * (1 - $pct / 100), 2), $pct];
}

// a student's standing in one class, from their submission rows
// (each row: status, score, max_score, is_late, and category_id in weighted mode).
//   graded   counts its final score as a percent of max_score
//   missing  counts as 0%
//   excused  doesn't count
//   assigned / submitted  not decided yet, doesn't count
// $categories null = "Simple average": every counted row weighs the same.
// $categories = list of ['id','name','weight'] = "Weighted by category" (like Canvas assignment groups):
//   each category averages its own counted rows, a category with none yet is skipped and the other
//   weights are rescaled to 100, so the average is "so far" (partial) until every category has work.
//   rows with no category (or one that isn't in the list) don't count; they are reported as uncategorized
function standing_from_rows(array $rows, ?array $categories = null): array
{
    $percents = [];
    $byCategory = [];
    $missing = $late = $pending = $graded = $uncategorized = 0;
    $known = [];
    foreach ($categories ?? [] as $cat) {
        $known[(int) $cat['id']] = true;
    }
    foreach ($rows as $row) {
        $status = $row['status'] ?? 'assigned';
        if (!empty($row['is_late'])) {
            $late++;
        }
        $percent = null;
        if ($status === 'graded') {
            $max = (float) ($row['max_score'] ?? 0);
            $percent = $max > 0 ? (float) $row['score'] / $max * 100 : 0.0;
            $graded++;
        } elseif ($status === 'missing') {
            $percent = 0.0;
            $missing++;
        } elseif ($status === 'assigned' || $status === 'submitted') {
            $pending++;
        }
        if ($percent === null) {
            continue;
        }
        if ($categories === null) {
            $percents[] = $percent;
        } else {
            $cid = isset($row['category_id']) ? (int) $row['category_id'] : 0;
            if (isset($known[$cid])) {
                $byCategory[$cid][] = $percent;
            } else {
                $uncategorized++;
            }
        }
    }

    $standing = [
        'average' => null,
        'graded'  => $graded,
        'missing' => $missing,
        'late'    => $late,
        'pending' => $pending,
        'mode'    => $categories === null ? 'average' : 'weighted',
        'categories'    => [],
        'uncategorized' => $uncategorized,
        'partial'       => false,
    ];
    if ($categories === null) {
        $standing['average'] = $percents ? round(array_sum($percents) / count($percents), 1) : null;
        return $standing;
    }

    $sum = 0.0;
    $weights = 0;
    foreach ($categories as $cat) {
        $id = (int) $cat['id'];
        $weight = (int) $cat['weight'];
        $counted = !empty($byCategory[$id]);
        $avg = $counted ? array_sum($byCategory[$id]) / count($byCategory[$id]) : null;
        if ($counted) {
            $sum += $avg * $weight;
            $weights += $weight;
        } else {
            $standing['partial'] = true;
        }
        $standing['categories'][] = ['id' => $id, 'name' => (string) $cat['name'], 'weight' => $weight,
            'average' => $avg === null ? null : round($avg, 1), 'counted' => $counted];
    }
    $standing['average'] = $weights > 0 ? round($sum / $weights, 1) : null;
    return $standing;
}

// the 1.0-5.0 college equivalent of a percent, as a string ("1.25"). many Philippine colleges use
// this table, but schools differ, so it lives in one constant: [lowest whole percent, grade], best first.
// the percent is rounded to a whole number first; null (no grade yet) gives null
const COLLEGE_GRADE_TABLE = [
    [96, '1.00'], [93, '1.25'], [90, '1.50'], [87, '1.75'], [84, '2.00'],
    [81, '2.25'], [78, '2.50'], [76, '2.75'], [75, '3.00'],
];
const COLLEGE_GRADE_FAIL = '5.00';

function college_grade(?float $pct): ?string
{
    if ($pct === null) {
        return null;
    }
    $whole = (int) round($pct);
    foreach (COLLEGE_GRADE_TABLE as [$min, $grade]) {
        if ($whole >= $min) {
            return $grade;
        }
    }
    return COLLEGE_GRADE_FAIL;
}

const GRADING_MODES         = ['average', 'weighted'];
const GRADING_SCALES        = ['percent', 'college'];
const GRADING_MAX_CATEGORIES = 8;
const GRADING_NAME_MAX      = 40;

// a teacher's grading settings payload, checked. never throws: ['ok' => false, 'message' => ...]
// on a problem, otherwise the cleaned mode, scale and categories (id is null for a new category).
// weighted mode needs 1-8 categories whose whole-number weights total exactly 100; in simple
// average mode categories may still be saved (and are ignored by the math), so their total isn't checked
function clean_grading(array $in): array
{
    $fail = fn (string $m) => ['ok' => false, 'message' => $m, 'mode' => 'average', 'scale' => 'percent', 'categories' => []];
    $mode  = (string) ($in['mode'] ?? 'average');
    $scale = (string) ($in['scale'] ?? 'percent');
    if (!in_array($mode, GRADING_MODES, true)) {
        return $fail('Choose Simple average or Weighted by category.');
    }
    if (!in_array($scale, GRADING_SCALES, true)) {
        return $fail('Choose Percentage or the college 1.0–5.0 scale.');
    }
    $list = $in['categories'] ?? [];
    if (!is_array($list)) {
        return $fail('The categories must be a list.');
    }
    $list = array_values($list);
    if (count($list) > GRADING_MAX_CATEGORIES) {
        return $fail('A class can have up to ' . GRADING_MAX_CATEGORIES . ' grade categories.');
    }
    if ($mode === 'weighted' && !$list) {
        return $fail('Add at least one grade category.');
    }

    $cats = [];
    $seen = [];
    $total = 0;
    foreach ($list as $i => $cat) {
        if (!is_array($cat)) {
            return $fail('Each category needs a name and a weight.');
        }
        $name = trim((string) preg_replace('/\s+/', ' ', (string) ($cat['name'] ?? '')));
        if ($name === '') {
            return $fail('Every category needs a name.');
        }
        if (mb_strlen($name) > GRADING_NAME_MAX) {
            return $fail('A category name can be up to ' . GRADING_NAME_MAX . ' characters.');
        }
        $key = mb_strtolower($name);
        if (isset($seen[$key])) {
            return $fail('Two categories are both called "' . $name . '". Give each its own name.');
        }
        $seen[$key] = true;
        $weight = $cat['weight'] ?? null;
        if (is_string($weight) && preg_match('/^\d+$/', trim($weight))) {
            $weight = (int) trim($weight);
        }
        if (is_float($weight) && $weight == floor($weight)) {
            $weight = (int) $weight;
        }
        if (!is_int($weight) || $weight < 1 || $weight > 100) {
            return $fail('"' . $name . '" needs a whole-number weight from 1 to 100.');
        }
        $total += $weight;
        $id = isset($cat['id']) && is_numeric($cat['id']) && (int) $cat['id'] > 0 ? (int) $cat['id'] : null;
        $cats[] = ['id' => $id, 'name' => $name, 'weight' => $weight, 'position' => $i + 1];
    }
    if ($mode === 'weighted' && $total !== 100) {
        return $fail('The weights add up to ' . $total . '%. They need to total exactly 100%.');
    }
    return ['ok' => true, 'message' => '', 'mode' => $mode, 'scale' => $scale, 'categories' => $cats];
}

// why a student is at risk; an empty list means they're fine
function at_risk_reasons(array $standing): array
{
    $reasons = [];
    if ($standing['missing'] >= AT_RISK_MISSING) {
        $reasons[] = $standing['missing'] . ' missing assignments';
    }
    if ($standing['average'] !== null && $standing['average'] < PASSING_PCT) {
        $reasons[] = 'Average ' . $standing['average'] . '% (passing is ' . PASSING_PCT . '%)';
    }
    return $reasons;
}

// what students and teachers see for a submission
function submission_status_label(string $status, bool $isLate): string
{
    switch ($status) {
        case 'submitted': return $isLate ? 'Turned in late' : 'Turned in';
        case 'graded':    return 'Graded';
        case 'missing':   return 'Missing';
        case 'excused':   return 'Excused';
        default:          return 'Assigned';
    }
}

// ---------- input checks for the teacher's assignment form ----------

// "2026-12-18T17:00" (datetime-local) or "2026-12-18 17:00:00" -> "2026-12-18 17:00:00", '' -> null
function clean_due_at($value): ?string
{
    $value = trim((string) $value);
    if ($value === '') {
        return null;
    }
    $value = str_replace('T', ' ', $value);
    foreach (['Y-m-d H:i:s', 'Y-m-d H:i'] as $format) {
        $t = DateTimeImmutable::createFromFormat('!' . $format, $value);
        if ($t !== false && $t->format($format) === $value) {
            return $t->format('Y-m-d H:i:s');
        }
    }
    throw new InvalidArgumentException('Please enter a valid due date and time.');
}

function clean_late_policy($value): string
{
    $value = (string) $value;
    return in_array($value, LATE_POLICIES, true) ? $value : DEFAULT_LATE_POLICY;
}

function clean_penalty_pct($value): int
{
    if ($value === null || $value === '') {
        return DEFAULT_PENALTY_PCT;
    }
    if (!is_numeric($value)) {
        throw new InvalidArgumentException('The late penalty must be a number from 0 to 100.');
    }
    return max(0, min(100, (int) $value));
}

// ---- grade corrections (super admin) ----

const CORRECTION_REASON_MIN = 10;   // "typo" is not a reason; "Appeal approved, memo 12-03" is
const CORRECTION_REASON_MAX = 255;

// a super admin's correction of a final score: the new score and the reason, checked.
// only graded work can be corrected, the score has to fit the assignment, and the reason is
// required because it is what makes the change accountable
function clean_correction(string $status, $newScore, float $maxScore, $oldScore, $reason): array
{
    if ($status !== 'graded') {
        throw new InvalidArgumentException('Only graded work can have its grade corrected.');
    }
    if ($newScore === null || $newScore === '' || !is_numeric($newScore)) {
        throw new InvalidArgumentException('Enter the corrected score as a number.');
    }
    $score = round((float) $newScore, 2);
    if ($score < 0 || $score > $maxScore) {
        throw new InvalidArgumentException('The score has to be between 0 and ' . rtrim(rtrim(number_format($maxScore, 2, '.', ''), '0'), '.') . '.');
    }
    if ($oldScore !== null && abs($score - (float) $oldScore) < 0.005) {
        throw new InvalidArgumentException('That is already the grade.');
    }
    $why = trim(preg_replace('/\s+/', ' ', (string) $reason));
    if (mb_strlen($why) < CORRECTION_REASON_MIN) {
        throw new InvalidArgumentException('Give the reason for the correction (at least ' . CORRECTION_REASON_MIN . ' characters).');
    }
    return [$score, mb_substr($why, 0, CORRECTION_REASON_MAX)];
}

// ---- changing work and deadlines after the fact ----

// may a student change work they already turned in? before the deadline, yes. after it, work that
// was turned in on time is locked: changing it now would make it late (and lose the late penalty),
// and leaving it marked on time would let students keep working past the deadline.
// work that was already late can still be updated, and counts as late from the new time
function can_update_submission(string $status, bool $wasLate, string $timingState): bool
{
    if ($status !== 'submitted') {
        return in_array($status, ['assigned', 'missing'], true) && $timingState !== 'closed';
    }
    if ($timingState === 'on_time') {
        return true;
    }
    return $wasLate && $timingState === 'late';
}

// may the teacher move a deadline? later (or removing it) is always fine: the work reopens.
// earlier is fine only if nothing was turned in after the new deadline, because that work was
// accepted as on time and moving the deadline must not turn it into late work behind anyone's back
function deadline_change_allowed(?string $oldDueAt, ?string $newDueAt, ?string $latestTurnedInAt): bool
{
    if ($newDueAt === null || $newDueAt === '') {
        return true;
    }
    if ($oldDueAt !== null && $oldDueAt !== '' && rules_time($newDueAt) >= rules_time($oldDueAt)) {
        return true;
    }
    if ($latestTurnedInAt === null || $latestTurnedInAt === '') {
        return true;
    }
    return rules_time($latestTurnedInAt) <= rules_time($newDueAt);
}
