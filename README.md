# StudyHub

StudyHub runs class assignments from posting to grading. Admins set up classes, teachers post
assignments with a deadline and a late rule, and **the system** enforces them: it closes deadlines,
marks work that was never turned in as Missing, takes late penalties off, computes each student's
standing and warns teachers about students who are falling behind.

How it's built: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). How to present it: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Setup

1. Start Apache and MySQL in XAMPP.
2. In phpMyAdmin, import `db/studyhub.sql`. An older database is upgraded by itself the first time
   the app runs (or import `db/migrate_class_rules.sql` by hand).
3. Open `http://localhost/StudyHUB/login.html`.

### Demo data

```
C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\jobs\seed_demo.php
```

Creates one class (code `WEB-3A`) with a demo admin, a teacher, five students and four
assignments in every state. One assignment is due 2 minutes after you run it, so you can show what
the system does when a deadline passes. Run it again to start over. Accounts and their password
are listed at the top of `jobs/seed_demo.php`.

### Deadline job

Deadlines close on their own whenever someone uses the class pages (at most once a minute), and
an admin can press **Run deadline check now** on the Classes page. To also run it on a schedule
(every minute), run this once in a terminal:

```
schtasks /create /tn "StudyHub deadline sweep" /sc minute /mo 1 /tr "C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\jobs\close_deadlines.php"
```

### AI assistant (optional)

The assistant needs an API key. Everything else in StudyHub works without one; the assistant
just says it isn't set up.

1. Get a free key at [build.nvidia.com](https://build.nvidia.com) (sign in, open any model, choose **Get API Key**).
2. Copy `includes/ai_config.example.php` to `includes/ai_config.php`.
3. Paste the key into `'api_key'` in `includes/ai_config.php`.

`includes/ai_config.php` is in `.gitignore`, so the key is never committed. Don't put it in a ZIP
you send to anyone either.

### Tests

```
C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\tests\rules_test.php
```

## Accounts

| Role        | Email                       | Password        |
| ----------- | --------------------------- | --------------- |
| Super Admin | `superadmin@studyhub.local` | `superadmin123` |
| Admin       | `admin@studyhub.local`      | `admin123`      |

Students and teachers sign up through the app. Teacher accounts need an admin's approval before
they can log in. Like Google Classroom, a teacher creates their own classes; students ask to join with the class code, and the teacher approves them. An admin can move a class to another teacher.

## Earlier version

The first version (students managing their own task workflow) is kept on the branch
`archive/v1-self-managed` and the tag `v1-demo`.
