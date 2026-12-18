<?php
// in-app notifications: the bell in the header.
// an API calls notify_users() after its own change has been saved. a failed notification
// never undoes or blocks that change (same rule as write_audit), it only goes to the error log.
//
// types and who gets them:
//   task_assigned     students in the class     a teacher posted a classroom task
//   class_post        students in the class     a teacher posted an announcement in the class
//   work_graded       the student               their submission was graded / regraded
//   work_due_soon     the student               open work is due within 24 hours (once per student per task, from the deadline sweep)
//   work_submitted    the class teacher         a student turned in or updated work
//   student_joined    the class teacher         a student joined with the class code
//   content_removed   the owner                 an admin removed their file / task / class / note
//   account_approved  the teacher               an admin approved their pending account
//   role_changed      the user                  an admin changed their role
//   teacher_pending   moderators                a new teacher signed up and is waiting
//                     (whoever the permission matrix allows to do user.approve on a teacher)
//   reset_requested   moderators                someone forgot their password and asked for a reset
//                     (whoever may do user.reset_password on that account, see api/password_reset.php)
//
// one unread notification per (user, type, thing): a second event about the same thing
// updates it instead of stacking duplicates (e.g. a student resubmitting three times)

const NOTIFICATIONS_PAGE_SIZE = 15;
const NOTIFICATIONS_KEEP_DAYS = 90;   // read ones older than this are cleaned up

// older databases were created before notifications existed
function ensure_notifications_table($conn)
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    mysqli_query($conn,
        'CREATE TABLE IF NOT EXISTS notifications (
           id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
           user_id     BIGINT UNSIGNED NOT NULL,
           type        VARCHAR(40)     NOT NULL,
           title       VARCHAR(200)    NOT NULL,
           body        VARCHAR(500)    NULL,
           link        VARCHAR(60)     NULL,
           entity_type VARCHAR(30)     NULL,
           entity_id   VARCHAR(64)     NULL,
           actor_id    BIGINT UNSIGNED NULL,
           read_at     DATETIME        NULL,
           created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
           PRIMARY KEY (id),
           KEY idx_notif_inbox (user_id, read_at, created_at),
           KEY idx_notif_thing (user_id, type, entity_type, entity_id),
           CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
           CONSTRAINT fk_notif_actor FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE SET NULL
         ) ENGINE=InnoDB');
}

// send one notification to each of $userIds. $link is a page section id (like "student-classroom"),
// optionally followed by the item inside it, which the page opens (js/notifications.js, routeFromUrl in js/app.js):
//   student-classroom/class/12/task/45     teacher-classroom/class/12/tab/people     teacher-submissions/sub/88
// an old or unknown path after the section just shows the section.
// the person who caused it never gets notified about their own action.
function notify_users($conn, array $userIds, string $type, string $title, ?string $body = null,
                      ?string $link = null, ?int $actorId = null, ?string $entityType = null, ?string $entityId = null): void
{
    $ids = array_values(array_unique(array_filter(array_map('intval', $userIds),
        fn ($id) => $id > 0 && $id !== (int) $actorId)));
    if (!$ids) {
        return;
    }
    $title = mb_substr($title, 0, 200);
    $body  = $body === null ? null : mb_substr($body, 0, 500);

    try {
        ensure_notifications_table($conn);
        $update = $entityType !== null && $entityId !== null ? mysqli_prepare($conn,
            'UPDATE notifications SET title = ?, body = ?, link = ?, actor_id = ?, created_at = NOW()
             WHERE user_id = ? AND type = ? AND entity_type = ? AND entity_id = ? AND read_at IS NULL') : null;
        $insert = mysqli_prepare($conn,
            'INSERT INTO notifications (user_id, type, title, body, link, entity_type, entity_id, actor_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)');

        foreach ($ids as $uid) {
            if ($update) {
                mysqli_stmt_bind_param($update, 'sssiisss', $title, $body, $link, $actorId, $uid, $type, $entityType, $entityId);
                mysqli_stmt_execute($update);
                if (mysqli_stmt_affected_rows($update) > 0) {
                    continue;
                }
            }
            mysqli_stmt_bind_param($insert, 'issssssi', $uid, $type, $title, $body, $link, $entityType, $entityId, $actorId);
            mysqli_stmt_execute($insert);
        }
    } catch (Throwable $e) {
        error_log("notify_users($type) failed: " . $e->getMessage());
    }
}

// everyone enrolled in a class
function class_student_ids($conn, int $classroomId): array
{
    $stmt = mysqli_prepare($conn, 'SELECT student_id FROM classroom_members WHERE classroom_id = ?');
    mysqli_stmt_bind_param($stmt, 'i', $classroomId);
    mysqli_stmt_execute($stmt);
    $ids = array_map('intval', array_column(mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_NUM), 0));
    mysqli_stmt_close($stmt);
    return $ids;
}

// active accounts the permission matrix allows to do $action to someone with $targetRole.
// used to find who should hear about e.g. a teacher waiting for approval
function users_allowed_to($conn, string $action, string $targetRole): array
{
    $roles = array_values(array_filter(array_keys(ROLE_RANK),
        fn ($r) => permission_denied(['id' => 0, 'role' => $r], $action, ['id' => -1, 'role' => $targetRole]) === null));
    if (!$roles) {
        return [];
    }
    $stmt = mysqli_prepare($conn,
        "SELECT id FROM users WHERE status = 'active' AND role IN (" . implode(',', array_fill(0, count($roles), '?')) . ')');
    mysqli_stmt_bind_param($stmt, str_repeat('s', count($roles)), ...$roles);
    mysqli_stmt_execute($stmt);
    $ids = array_map('intval', array_column(mysqli_fetch_all(mysqli_stmt_get_result($stmt), MYSQLI_NUM), 0));
    mysqli_stmt_close($stmt);
    return $ids;
}

// the thing is dealt with (e.g. a pending teacher was approved by one admin, a join request was
// handled): mark that notification read for everyone who got it, or only for $userId when given
function resolve_notifications($conn, string $type, string $entityType, string $entityId, ?int $userId = null): void
{
    try {
        ensure_notifications_table($conn);
        $stmt = mysqli_prepare($conn,
            'UPDATE notifications SET read_at = NOW()
             WHERE type = ? AND entity_type = ? AND entity_id = ? AND read_at IS NULL AND (? IS NULL OR user_id = ?)');
        mysqli_stmt_bind_param($stmt, 'sssii', $type, $entityType, $entityId, $userId, $userId);
        mysqli_stmt_execute($stmt);
    } catch (Throwable $e) {
        error_log("resolve_notifications($type) failed: " . $e->getMessage());
    }
}
