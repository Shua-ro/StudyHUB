<?php
// AI study assistant endpoint (students only). logic: includes/assistant.php
//   GET   -> is it set up, how many questions are left today
//   POST  { message, history: [{role, content}, ...] } -> { reply, left }
// the browser never sees the API key or calls the AI provider itself.

require __DIR__ . '/../includes/auth.php';
require __DIR__ . '/../includes/assistant.php';

header('Content-Type: application/json; charset=utf-8');

function reply($data, $code = 200)
{
    http_response_code($code);
    echo json_encode($data);
    exit;
}

$user = api_user();
if ($user['role'] !== 'student') {
    reply(['ok' => false, 'message' => 'The study assistant is for student accounts.'], 403);
}
// the AI can think for a minute or more: release the session so the rest of StudyHub doesn't hang
// meanwhile (nothing below writes to $_SESSION), and let PHP outlive the AI's own timeout
session_write_close();
set_time_limit(180);

$config = assistant_config();
$limit  = (int) ($config['daily_limit'] ?? 0);

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    reply(['ok' => true, 'ready' => $config !== null,
           'left' => $config ? max(0, $limit - assistant_used_today($conn, $user['id'])) : 0]);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    reply(['ok' => false, 'message' => 'Use GET or POST.'], 405);
}
if (!$config) {
    reply(['ok' => false, 'notReady' => true,
           'message' => "The assistant isn't set up on this server. Add an API key in includes/ai_config.php."], 503);
}

$in       = json_decode(file_get_contents('php://input'), true) ?: [];
$question = trim((string) ($in['message'] ?? ''));
$history  = is_array($in['history'] ?? null) ? $in['history'] : [];

if ($question === '') {
    reply(['ok' => false, 'message' => 'Type a question first.'], 422);
}
if (mb_strlen($question) > ASSISTANT_MAX_QUESTION) {
    reply(['ok' => false, 'message' => 'Keep it under ' . ASSISTANT_MAX_QUESTION . ' characters.'], 422);
}

$used = assistant_used_today($conn, $user['id']);
if ($used >= $limit) {
    reply(['ok' => false, 'left' => 0,
           'message' => "You've used today's $limit questions. The limit resets over the next 24 hours."], 429);
}

$answer = assistant_ask($config, assistant_system_prompt(assistant_context($conn, $user)), $history, $question);
if (!$answer['ok']) {
    // a busy/failed provider doesn't use up one of their questions
    reply(['ok' => false, 'busy' => $answer['busy'], 'message' => $answer['message'],
           'left' => $limit - $used], $answer['busy'] ? 503 : 502);
}

assistant_count_question($conn, $user['id']);
reply(['ok' => true, 'reply' => $answer['reply'], 'left' => max(0, $limit - $used - 1)]);
