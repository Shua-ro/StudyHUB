<?php
// ---------- personal task rules (pure: no database, no session) ----------
// the checks for a student's own checklist tasks. api/tasks.php and api/data.php call these,
// and tests/rules_test.php covers them. the status workflow matches TRANSITION_MATRIX in js/app.js.

const TASK_STATUSES    = ['To do', 'In progress', 'In review', 'Done', 'Archived'];
const TASK_PRIORITIES  = ['Low', 'Medium', 'High'];
const TASK_MAX_MINUTES = 6000;   // 100 hours, the most the Add Task form takes

// from status => the statuses a student can move it to by hand
const TASK_TRANSITIONS = [
    'To do'       => ['Done'],
    'In progress' => ['Done', 'To do'],
    'In review'   => ['Done', 'To do'],
    'Done'        => ['To do', 'Archived'],
    'Archived'    => [],   // final
];

function allowed_task_transition(string $from, string $to): bool
{
    return in_array($to, TASK_TRANSITIONS[$from] ?? [], true);
}

// "2026-12-31" -> "2026-12-31", empty -> null. anything else (wrong format, 2026-02-31) throws
function clean_task_date($value, string $label = 'The date'): ?string
{
    if ($value === null || $value === '') {
        return null;
    }
    if (!is_string($value) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $value, $m)
        || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
        throw new InvalidArgumentException("$label is not a valid date. Use YYYY-MM-DD.");
    }
    return $value;
}

// whole minutes, 1 to 6000. empty -> $default. a negative, zero, fractional or non-numeric value throws
function clean_task_minutes($value, int $default = 60): int
{
    if ($value === null || $value === '') {
        return $default;
    }
    if (is_string($value) && preg_match('/^\d+$/', $value)) {
        $value = (int) $value;
    }
    if (!is_int($value) && !(is_float($value) && floor($value) === $value && is_finite($value))) {
        throw new InvalidArgumentException('Estimated time must be a whole number of minutes.');
    }
    $value = (int) $value;
    if ($value < 1) {
        throw new InvalidArgumentException('Estimated time must be at least 1 minute.');
    }
    if ($value > TASK_MAX_MINUTES) {
        throw new InvalidArgumentException('Estimated time can be at most ' . TASK_MAX_MINUTES . ' minutes (100 hours).');
    }
    return $value;
}

// "Dec 20", or "Dec 20, 2027" when the year differs from the other date
function task_audit_date(?string $date, ?string $other): string
{
    if ($date === null || $date === '') {
        return 'none';
    }
    $time = strtotime($date);
    if ($time === false) {
        return $date;
    }
    // compare with the other date, or with this year when there is none
    $otherTime = ($other !== null && $other !== '') ? strtotime($other) : false;
    $sameYear = date('Y', $time) === date('Y', $otherTime !== false ? $otherTime : time());
    return date($sameYear ? 'M j' : 'M j, Y', $time);
}

function task_audit_text($value): string
{
    $value = trim(preg_replace('/\s+/u', ' ', (string) $value));
    return $value === '' ? 'none' : (mb_strlen($value) > 40 ? mb_substr($value, 0, 39) . '…' : $value);
}

// the audit line for an edit: "Priority: Medium → High; Due: Dec 20 → Dec 22".
// $old and $new use title, subject, description, due, priority (due as Y-m-d or null)
function describe_task_changes(array $old, array $new): string
{
    $parts = [];
    foreach (['title' => 'Title', 'subject' => 'Subject'] as $key => $label) {
        $a = (string) ($old[$key] ?? '');
        $b = (string) ($new[$key] ?? '');
        if ($a !== $b) {
            $parts[] = "$label: " . task_audit_text($a) . ' → ' . task_audit_text($b);
        }
    }
    if (($old['priority'] ?? '') !== ($new['priority'] ?? '')) {
        $parts[] = 'Priority: ' . ($old['priority'] ?? 'none') . ' → ' . ($new['priority'] ?? 'none');
    }
    $a = $old['due'] ?? null;
    $b = $new['due'] ?? null;
    if (($a ?: null) !== ($b ?: null)) {
        $parts[] = 'Due: ' . task_audit_date($a, $b) . ' → ' . task_audit_date($b, $a);
    }
    if ((string) ($old['description'] ?? '') !== (string) ($new['description'] ?? '')) {
        $parts[] = 'Description changed';
    }
    return $parts ? implode('; ', $parts) : 'No changes';
}
