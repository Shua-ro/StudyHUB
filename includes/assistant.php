<?php
// AI study assistant: answers questions about the signed-in student's class work, personal checklist, timetable and notes.
// only this user's data is ever sent, as a short summary (keeps token use low on a free tier).
// settings + key: includes/ai_config.php (not in git, see ai_config.example.php)

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/schedules.php';
require_once __DIR__ . '/notes.php';

const ASSISTANT_MAX_QUESTION = 500;   // characters
const ASSISTANT_HISTORY      = 6;     // earlier messages sent back for context (3 back-and-forths)

// settings, or null when the assistant isn't set up on this machine
function assistant_config(): ?array
{
    $file = __DIR__ . '/ai_config.php';
    if (!is_file($file)) {
        return null;
    }
    $config = require $file;
    if (!is_array($config) || trim((string) ($config['api_key'] ?? '')) === '') {
        return null;
    }
    return $config + [
        'base_url' => 'https://integrate.api.nvidia.com/v1', 'model' => 'nvidia/nemotron-3.5-lightning-30b-a3b',
        'max_tokens' => 4000, 'timeout' => 150, 'daily_limit' => 40,
        // extra fields for the request. Nemotron 3.5 is a "thinking" model: thinking makes it follow the
        // rules (no guessed times), but the reasoning counts toward max_tokens, so keep that high
        'request_extra' => ['chat_template_kwargs' => ['enable_thinking' => true]],
    ];
}

// questions asked in the last 24 hours (stored in login_attempts like the other throttles)
function assistant_used_today($conn, int $userId): int
{
    $key = "assistant:$userId";
    $stmt = mysqli_prepare($conn,
        'SELECT COUNT(*) FROM login_attempts WHERE identifier = ? AND attempted_at > NOW() - INTERVAL 1 DAY');
    mysqli_stmt_bind_param($stmt, 's', $key);
    mysqli_stmt_execute($stmt);
    return (int) mysqli_fetch_row(mysqli_stmt_get_result($stmt))[0];
}

function assistant_count_question($conn, int $userId): void
{
    $key = "assistant:$userId";
    $ip  = $_SERVER['REMOTE_ADDR'] ?? '';
    $stmt = mysqli_prepare($conn, 'INSERT INTO login_attempts (identifier, ip) VALUES (?, ?)');
    mysqli_stmt_bind_param($stmt, 'ss', $key, $ip);
    mysqli_stmt_execute($stmt);
}

// the student's situation as compact text. open tasks only, plus anything finished this week
function assistant_context($conn, array $user): string
{
    $id = (int) $user['id'];
    // the database's clock, same as every other date in StudyHub (PHP's own timezone may be UTC)
    $now = mysqli_fetch_row(mysqli_query($conn, "SELECT DATE_FORMAT(NOW(), '%W, %M %e, %Y (%l:%i %p)')"))[0];
    $lines = ["Today is $now.", "Student: {$user['name']}."];

    $stmt = mysqli_prepare($conn,
        "SELECT ct.title, c.title AS class_title, ct.due_at, ct.late_policy, ct.late_penalty_pct, ct.max_score,
                cs.status, cs.is_late, cs.days_late, cs.score
         FROM classroom_submissions cs
         INNER JOIN classroom_tasks ct ON ct.id = cs.task_id
         INNER JOIN classrooms c ON c.id = ct.classroom_id
         WHERE cs.student_id = ?
         ORDER BY ct.due_at IS NULL, ct.due_at");
    mysqli_stmt_bind_param($stmt, 'i', $id);
    mysqli_stmt_execute($stmt);
    $work = ['missing' => [], 'assigned' => [], 'submitted' => [], 'graded' => []];
    foreach (mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC) as $r) {
        if (isset($work[$r['status']])) {
            $work[$r['status']][] = $r;
        }
    }
    $fmt = function (array $r): string {
        $due = $r['due_at'] ? date('D M j, g:i A', strtotime($r['due_at'])) : 'no due date';
        $rule = ['accept' => 'late work accepted, no penalty', 'reject' => 'late work NOT accepted after the deadline']
            [$r['late_policy']] ?? "late work loses {$r['late_penalty_pct']}% per day";
        $line = "- {$r['title']} | {$r['class_title']} | due $due | $rule";
        if ($r['status'] === 'graded') {
            $line .= " | score " . (float) $r['score'] . "/" . (float) $r['max_score'] . ($r['is_late'] ? " (turned in late)" : '');
        }
        return $line;
    };
    $sections = [
        'missing'   => 'CLASS WORK - MISSING (deadline passed, not turned in; most urgent, do these first)',
        'assigned'  => 'CLASS WORK - TO DO (by due date, soonest first; follow each late rule)',
        'submitted' => 'CLASS WORK - TURNED IN (waiting for the teacher to grade)',
        'graded'    => 'CLASS WORK - GRADED',
    ];
    foreach ($sections as $key => $heading) {
        $lines[] = '';
        $lines[] = "$heading:";
        $lines[] = $work[$key] ? implode("\n", array_map($fmt, $work[$key])) : '- none';
    }

    // the personal Checklist comes after all class work
    $stmt = mysqli_prepare($conn,
        "SELECT title, subject, due_date, priority, status, estimated_minutes
         FROM tasks
         WHERE user_id = ? AND classroom_assignment_id IS NULL
           AND (status NOT IN ('Done','Archived') OR updated_at >= NOW() - INTERVAL 7 DAY)
         ORDER BY status IN ('Done','Archived'), due_date IS NULL, due_date, FIELD(priority,'High','Medium','Low')
         LIMIT 40");
    mysqli_stmt_bind_param($stmt, 'i', $id);
    mysqli_stmt_execute($stmt);
    $tasks = mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_ASSOC);

    $lines[] = '';
    $lines[] = 'PERSONAL CHECKLIST (the student\'s own side list, NOT class work; lower priority than all class work above) (title | subject | due | priority | status | estimated minutes):';
    if (!$tasks) {
        $lines[] = '- none';
    }
    foreach ($tasks as $t) {
        $due = $t['due_date'] ? date('D M j', strtotime($t['due_date'])) : 'no due date';
        $lines[] = "- [personal] {$t['title']} | {$t['subject']} | $due | {$t['priority']} | {$t['status']} | {$t['estimated_minutes']}";
    }

    $lines[] = '';
    $lines[] = 'WEEKLY CLASS SCHEDULE:';
    $schedule = get_schedules_for_user($conn, $id);
    if (!$schedule) {
        $lines[] = '- none';
    }
    foreach ($schedule as $s) {
        // 12-hour times, like the rest of StudyHub shows them (the model copies whatever format it's given)
        $from = date('g:i A', strtotime($s['startTime']));
        $to = date('g:i A', strtotime($s['endTime']));
        $lines[] = "- {$s['day']} $from-$to {$s['className']}"
            . ($s['courseCode'] ? " ({$s['courseCode']})" : '');
    }

    // titles + a short start of each note; whole notes would cost too many tokens
    $notes = array_slice(get_notes_for_user($conn, $id), 0, 10);
    if ($notes) {
        $lines[] = '';
        $lines[] = 'NOTES (newest first, shortened):';
        foreach ($notes as $n) {
            $body = trim(preg_replace('/\s+/', ' ', strip_tags((string) $n['body'])));
            $lines[] = "- {$n['title']}: " . mb_substr($body, 0, 160) . (mb_strlen($body) > 160 ? '…' : '');
        }
    }
    return implode("\n", $lines);
}

function assistant_system_prompt(string $context): string
{
    return "You are StudyHub Assistant for one student. StudyHub is a class-centric coursework system: teachers post assignments with deadlines and late rules, and the system marks unsubmitted work Missing. Help the student keep up with their class work.\n"
        . "PRIORITY: class assignments always come first. For \"what should I do next\", \"what's due\" or any planning question, lead with MISSING class work, then TO DO class work by due date (mention the late rule), then turned-in and graded work. "
        . "The PERSONAL CHECKLIST is the student's own side list: mention it only after class work, label each item \"(personal)\", and never rank it above any class assignment.\n"
        . "Use only the data below. If something isn't in it, say you don't see it in StudyHub. Never invent tasks, "
        . "grades or dates. You can't change anything in StudyHub; if they want a change, tell them where to do it.\n"
        // the chat renders "- " lists and **bold** (js/assistant.js renderReply). keep these as loose guidance:
        // strict counts ("max 5 items, under 20 words") made the model spend its whole budget re-checking them
        . "Keep answers short: one sentence that answers the question, then a short \"- \" list if it helps.\n"
        // a one-off meeting has no field of its own in StudyHub, so students write it in a note
        . "Before planning a day, read the NOTES for meetings, events or appointments on that date and plan around them "
        . "as well as the class schedule. If a note mentions an event without a time, say so and ask.\n"
        . "When the student corrects you or adds something, give the complete updated plan, not just a description of what changed.\n\n"
        . "--- STUDENT DATA ---\n$context";
}

// POST json, returns [body|false, http status, error]. uses cURL when PHP has it, otherwise PHP's own
// https streams (XAMPP's Apache often fails to load the cURL extension even when php.ini enables it)
function assistant_post(string $url, string $key, string $body, int $timeout): array
{
    $headers = ['Content-Type: application/json', 'Accept: application/json', "Authorization: Bearer $key"];

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_TIMEOUT        => $timeout,
            CURLOPT_HTTPHEADER     => $headers,
            CURLOPT_POSTFIELDS     => $body,
        ]);
        $raw    = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error  = curl_error($ch);
        curl_close($ch);
        return [$raw, $status, $error];
    }

    $context = stream_context_create(['http' => [
        'method'        => 'POST',
        'header'        => implode("\r\n", $headers),
        'content'       => $body,
        'timeout'       => $timeout,
        'ignore_errors' => true,   // still read the body on 4xx/5xx
    ]]);
    $raw = @file_get_contents($url, false, $context);
    $status = 0;
    // PHP 8.4+ prefers http_get_last_response_headers(); older versions fill $http_response_header
    $responseHeaders = function_exists('http_get_last_response_headers')
        ? (http_get_last_response_headers() ?? [])
        : ($http_response_header ?? []);
    foreach ($responseHeaders as $line) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
            $status = (int) $m[1];   // last one wins (redirects)
        }
    }
    return [$raw, $status, $raw === false ? (error_get_last()['message'] ?? 'request failed') : ''];
}

// one chat request. returns ['ok' => true, 'reply' => ...] or ['ok' => false, 'busy' => bool, 'message' => ...]
function assistant_ask(array $config, string $system, array $history, string $question): array
{
    $messages = [['role' => 'system', 'content' => $system]];
    foreach (array_slice($history, -ASSISTANT_HISTORY) as $turn) {
        $role = ($turn['role'] ?? '') === 'assistant' ? 'assistant' : 'user';
        $text = mb_substr(trim((string) ($turn['content'] ?? '')), 0, 1500);
        if ($text !== '') {
            $messages[] = ['role' => $role, 'content' => $text];
        }
    }
    $messages[] = ['role' => 'user', 'content' => $question];

    $started = microtime(true);
    [$raw, $status, $error] = assistant_post(
        rtrim($config['base_url'], '/') . '/chat/completions',
        $config['api_key'],
        json_encode([
            'model'       => $config['model'],
            'messages'    => $messages,
            'max_tokens'  => (int) $config['max_tokens'],
            'temperature' => 0.3,
        ] + (array) $config['request_extra']),
        (int) $config['timeout']
    );

    $seconds = round(microtime(true) - $started);
    if ($raw === false) {
        error_log("assistant: request failed after {$seconds}s: $error");
        return ['ok' => false, 'busy' => true, 'message' => 'The assistant took too long to answer. Try again in a moment.'];
    }
    $data = json_decode($raw, true);
    if ($status === 401 || $status === 403) {
        error_log("assistant: key refused ($status)");
        return ['ok' => false, 'busy' => false, 'message' => "The assistant's API key was refused. Check includes/ai_config.php."];
    }
    if ($status === 404) {
        error_log("assistant: model not available ({$config['model']})");
        return ['ok' => false, 'busy' => false,
                'message' => "The model in includes/ai_config.php isn't available for this API key. Pick another one."];
    }
    if ($status === 429 || $status >= 500) {
        return ['ok' => false, 'busy' => true, 'message' => 'The assistant is busy right now. Try again in a minute.'];
    }
    $reply = trim((string) ($data['choices'][0]['message']['content'] ?? ''));
    if ($status === 200 && $reply === '' && !empty($data['choices'][0]['message']['reasoning_content'])) {
        error_log("assistant: model only 'thought', no answer ({$config['model']})");
        return ['ok' => false, 'busy' => false,
                'message' => 'The model used its whole answer length thinking. Raise max_tokens in includes/ai_config.php, or ask a shorter question.'];
    }
    if ($status !== 200 || $reply === '') {
        error_log("assistant: unexpected answer ($status): " . mb_substr((string) $raw, 0, 300));
        return ['ok' => false, 'busy' => true, 'message' => "The assistant couldn't answer that. Try again."];
    }
    // hit max_tokens mid-answer: say so instead of showing a half plan as if it were complete
    if (($data['choices'][0]['finish_reason'] ?? '') === 'length') {
        $reply .= "\n\n(Answer cut short. Ask me to continue.)";
    }
    return ['ok' => true, 'reply' => $reply];
}
