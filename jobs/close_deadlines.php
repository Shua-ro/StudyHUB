<?php
// scheduled job: closes passed deadlines, marks missing work, flags at-risk students.
// see includes/deadline_sweep.php for what it does.
//
// run by hand:   C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\jobs\close_deadlines.php
// every minute on Windows (one time, in a terminal):
//   schtasks /create /tn "StudyHub deadline sweep" /sc minute /mo 1 /tr "C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\jobs\close_deadlines.php"
// on Linux hosting, a cron line:  * * * * * php /path/to/StudyHUB/jobs/close_deadlines.php

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/../includes/deadline_sweep.php';

$summary = run_deadline_sweep($conn);

if ($summary['skipped']) {
    echo db_now($conn) . " another sweep is already running, nothing done\n";
    exit(0);
}
echo db_now($conn) . " closed {$summary['closed']} assignment(s), "
    . "marked {$summary['missing']} missing, {$summary['at_risk']} student(s) at risk\n";
