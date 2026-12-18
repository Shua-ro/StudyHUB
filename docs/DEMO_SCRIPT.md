# Demo script (about 8 minutes)

**The one-line answer to "what does this system do?":**
StudyHub runs class assignments from posting to grading, enforces deadlines and late rules on
its own, and warns teachers about students falling behind.

## Before you start

1. Start Apache and MySQL in XAMPP.
2. Run the local demo seed (kept on the presenter's PC, not in the repo) **about 5 minutes before you present**. Lab 3's deadline is 2 minutes after you run it:
   ```
   C:\xampp\php\php.exe C:\xampp\htdocs\StudyHUB\jobs\seed_demo.php
   ```
   If the deadline passes before you reach step 4, run the seed again.
3. Open three browser windows (or a normal and a private window) so you can switch roles quickly.
   Demo accounts and the password are at the top of the local seed script.

## 1. Admin overview (1 min), demo.admin

- **Classes** page: every class teachers have created, enrolled students, on-time rate, missing
  work, students at risk.
- Show the teacher dropdown on a row: the admin can't create classes, but can move one to another
  teacher when it changes hands.
- Point at the row for *Web Systems and Technologies*.

## 2. Teacher's day (2 min), demo.teacher

- **Today**: three things only. *Needs grading*, *Students at risk* (with the reason), *Upcoming deadlines*.
- Open the class's **Gradebook**: students down the side, assignments across, each cell colored
  by status. Carlo's Lab 1 shows "−20% late": he was 2 days late and the system took it off.
- **Classwork → Assign task**: point at the deadline time, the late rule (accept / penalty / don't
  accept) and the penalty per day. "The teacher sets the rule once. The system enforces it."

## 3. Student's view (1 min), demo.eli

- **Today**: standing, Due soon, Missing, Returned. No status buttons; the student can't mark
  anything done.
- Lab 3 is "Due soon". Eli hasn't turned it in.

## 4. The deadline passes (2 min). This is the key moment

- Say: *"Nobody is going to click anything. Watch what happens when the deadline passes."*
- When Lab 3's time passes, refresh any page (or press **Run deadline check now** as admin).
- Eli's home: Lab 3 moved to **Missing**, standing dropped, and the **at-risk** warning appeared.
  Notifications: "Missing: Lab 3" and "You are at risk".
- Teacher's home: Eli is now in **Students at risk**, and there's a notification "Deadline passed:
  2 turned in, 3 missing".
- Admin's Classes page: missing and at-risk counts went up.

## 5. Late work and grading (1 min)

- As a student whose Lab 3 is Missing: Classroom shows "You can still turn this in, but it will
  lose 10% per day". Turn it in.
- As the teacher, grade it 90: the dialog shows "Final score: 81 (90 − 10% late penalty)".

## 6. Architecture (1 min)

Show `docs/ARCHITECTURE.md`: the rules in one tested file, the sweep with three triggers
(scheduler, page visits, admin button), one row per student per assignment, and statuses that
only events and rules can set. Run `php tests/rules_test.php` if asked how you know the rules work.

## Likely questions

- **"Why can't the student mark work done?"** Because the system decides it: turned in, late, or
  missing at the deadline. Students only have a checkbox on their personal to-do list, under *My tools*.
- **"What if the server is off at the deadline?"** The sweep catches up on the next run, from
  the scheduler, a page visit or the button, and the student is still marked Missing.
- **"Can anyone with the class code get in?"** No. The code only sends a request; the class's teacher
  (or an admin) approves or declines it in the People tab. The teacher can also remove a student:
  their unfinished work is cleared, and what they turned in and their grades stay on record.
- **"What if a student joins late?"** Work that's still open is Assigned to them. Work that was
  already past due is Excused, so it doesn't count against them.
- **"Can a student keep editing after the deadline?"** No. Work turned in on time is locked once the
  deadline passes, so it can't be quietly reworked. Work that was already late can still be updated.
  A teacher can't move a deadline earlier than work that was turned in on time, so nobody's on-time
  work becomes late behind their back.
- **"Can an admin change a grade?"** No, and not even by sending requests to the server directly:
  only the class's own teacher posts, grades and excuses. Admins set classes up and can read every
  gradebook. Only a **super admin** can correct a final grade (Classes → Gradebook → Correct), and
  only on the record: a reason is required, the original score is kept, the teacher and the student
  are notified, it shows in the security log, and the teacher can't quietly regrade it afterwards.
  The student's submitted work can't be edited by anyone.
