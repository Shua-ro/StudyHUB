# StudyHub architecture

StudyHub is a PHP + MySQL web app (XAMPP). The browser pages are plain JavaScript; every rule
lives on the server.

## The process the system runs

```mermaid
sequenceDiagram
    actor Admin
    actor Teacher
    actor Student
    participant API as PHP API
    participant Rules as Assignment rules
    participant Sweep as Deadline sweep
    participant DB as MySQL

    Admin->>API: create class, assign teacher
    API-->>Teacher: notification: you teach this class
    Student->>API: ask to join with class code
    API-->>Teacher: notification: join request
    Teacher->>API: approve (or decline)
    API->>DB: member + Assigned rows for open work
    Teacher->>API: post assignment (deadline, late rule)
    API->>DB: one Assigned row per enrolled student
    Student->>API: turn in work
    API->>Rules: on time, late or closed?
    Rules-->>API: decision + days late
    API->>DB: Turned in / Turned in late (or refused)
    Note over Sweep: no one clicks: scheduler, page visits or admin button
    Sweep->>DB: deadline passed: Assigned -> Missing, close assignment
    Sweep-->>Student: notification: Missing
    Sweep-->>Teacher: notification: X turned in, Y missing
    Sweep->>Rules: recompute standing
    Sweep-->>Teacher: notification: student at risk
    Teacher->>API: grade the work (raw score)
    API->>Rules: apply late penalty
    API->>DB: raw score, penalty, final score
    API-->>Student: notification: graded
    Admin->>API: class report
    API->>Rules: standing per student
    API-->>Admin: on-time rate, missing, at risk
```

## Layers

```mermaid
flowchart TB
    subgraph Browser
        SH[Student home<br/>student_home.js]
        TH[Teacher home + gradebook<br/>teacher_home.js, teacher_classroom.js]
        AC[Admin classes<br/>admin_classes.js]
    end
    subgraph API["PHP API (api/)"]
        CT[classroom_tasks.php<br/>post, submit, grade, excuse]
        CL[classroom.php<br/>classes, join, assign teacher]
        GB[gradebook.php<br/>read models per role]
    end
    subgraph Domain["Domain (includes/)"]
        R[assignment_rules.php<br/>pure rules, unit tested]
        W[class_work.php<br/>work rows, standings]
        S[deadline_sweep.php<br/>closes deadlines]
        N[notifications.php]
        P[permissions.php]
    end
    J[jobs/close_deadlines.php<br/>scheduled]
    DB[(MySQL)]

    SH & TH & AC --> CT & CL & GB
    CT & CL & GB --> P
    CT --> R & W & N
    GB --> W & S
    CL --> W
    S --> R & W & N
    J --> S
    W --> R
    W & S & CT & CL --> DB
```

## Design decisions

- **Statuses come from events and rules, never from the student.** A submission is
  `assigned -> submitted -> graded`, or `assigned -> missing` when the deadline passes, or
  `excused` by the teacher. Late is a flag on `submitted`, decided by the rules.
- **Every student has a row from the moment work is assigned.** That is what makes "Missing"
  something the system can see, count and act on.
- **One place for the rules.** `includes/assignment_rules.php` holds every decision as a
  plain function with no database access (`submission_timing`, `apply_late_penalty`,
  `standing_from_rows`, `at_risk_reasons`), covered by `tests/rules_test.php`.
- **The database clock is the only clock.** Every deadline is compared with MySQL `NOW()`,
  so PHP and MySQL time zones can't disagree.
- **The sweep is safe to run any time.** It only touches assignments that aren't closed yet,
  works in a transaction, and a MySQL lock (`GET_LOCK`) stops two sweeps from overlapping.
  It runs from three triggers: a scheduled job, page visits (at most once a minute, for
  hosting without cron), and the admin's button.
- **Read models per role.** `api/gradebook.php` shapes the same data for the student home,
  the teacher home, one class's gradebook and the admin report.
- **Permissions are checked on the server.** Admins (`classes.manage`) set classes up;
  teachers only act on their own classes; students only on their own work.

## Tables (class side)

| Table | Holds |
| --- | --- |
| `classrooms` | class, its teacher, term, who set it up |
| `classroom_members` | which students are enrolled |
| `classroom_tasks` | assignment, `due_at`, `late_policy`, `late_penalty_pct`, `closed_at` |
| `classroom_submissions` | one row per student per assignment: status, late flag, raw score, penalty, final score |
| `notifications` | what the system told whom |
| `audit_log` | who did what, including the sweep's `AUTO_CLOSE` |
