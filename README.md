# School system dummy

A local, throwaway-safe prototype of the billing and collection core from the
requirements spec (v0.3). Every school, family, child, price and bank line in it
is invented.

## Run it

Needs Node.js 20 or newer. Nothing else: the database is embedded.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000. The database is created and filled on first load.

```bash
npm test
```

```bash
npm run reset
```

Updating from an earlier copy: replace the files and start it again. New tables
are added to your existing local database automatically.

`npm run reset` deletes the local database (stop the dev server first). The
dashboard also has a "Reset all dummy data" button.

## Run it on GitHub (Codespaces)

GitHub can hold the code and run it in a browser, with nothing installed on
your computer, through Codespaces:

1. Put this folder in a private GitHub repository.
2. On the repository page: Code, Codespaces, "Create codespace on main".
3. Wait a few minutes. It installs and starts by itself, then opens the app.

The data lives inside that codespace and is dummy data only. A codespace
stops when idle and is for you to look at, not for the school to use daily.
This setup is written but has not been tested inside Codespaces.

## Signing in

The app now opens on a sign-in page. Every dummy account uses the password
`demo1234`, and the sign-in page lists them with a "Sign in as" button each.

| Username | Role | Sees |
| --- | --- | --- |
| `owner` | Owner | Every app, both schools |
| `director.a`, `director.b` | School director | Every app, own school |
| `admin.a`, `admin.b` | School administrator | Admissions, students, roll call, clubs, stock |
| `finance.a` | Finance officer | Billing, stock, clubs, payroll input |
| `hr.a` | HR and payroll | HR, attendance, payroll input |
| `teacher.a`, `teacher.b` | Homeroom teacher | Own class register, own club sessions, own leave |
| `coach` | External club instructor | Own club sessions only |
| `parent` | Parent | Own children and invoices only |

After signing in, the home screen shows the apps that role can use. Access is
checked on every page and every action, not only hidden from the menu.

**Updating from an earlier copy:** your old data has no staff, logins or stock.
Sign in as `owner` / `demo1234`, open Demo walkthrough, and press "Reset all
dummy data" to load the full sample set.

## What to click

**The seven newer areas**

1. **School view** (zoom): schools, then one school's classes with a dot per
   child coloured by today's register, then one class's students, then a
   student's record.
2. **Student registry**: open a child for the portfolio: identity, both
   parents, address, emergency contacts, the journey from enquiry to exit,
   class history, clubs, attendance, invoices and letters. Issue a certified
   letter (enrolment, visa, completion, fees paid) and print it. Record an exit.
3. **Register** (the parent form at `/register`): now asks for child details,
   both parents, home address and emergency contacts.
4. **Roll call**: sign in as `teacher.a` on a tablet or phone. Set the date
   into the term first (as `owner`, Demo walkthrough, "Set date", for example
   2027-06-09), because term starts on 17 May 2027.
5. **Attendance today**: sign in as `director.a`. Children and staff for the
   day, by class, with the absent list and parent phone numbers. "Simulate"
   fills in the registers not yet taken.
6. **HR** and **My HR**: staff clock in and request leave under My HR; HR or
   a director approves under HR. A staff member can be registered as a club
   instructor from their staff page. **Payroll input** shows base, club pay
   and unpaid-leave deduction per month.
7. **Shop and stock**: sell uniforms and books to a family (an invoice with a
   QR code is created and stock comes off), record deliveries, correct counts.
8. **Search** (top of every page): children, parents, invoices, enquiries,
   applications, staff, clubs and shop items, limited to what the role can open.

**Enquiry to enrolment**

1. **CRM**: the pipeline by stage, follow-ups due, and four reports: what
   families care about, which other schools they mention, where enquiries
   come from, and why they are lost.
2. **Record an enquiry**: family details plus the questionnaire (three ranked
   priorities, other schools, decision date).
3. On the lead page, book a visit, mark it visited, add notes and follow-ups,
   or mark the lead lost with a reason and the school it was lost to.
4. **Start registration, prefilled** opens the parent form with the family's
   details filled in. The parent chooses options and gives consent. Submitting
   moves the lead to Applied; accepting the application moves it to Enrolled.

**Registration to payment, one child**

1. **Register** (top menu): fill the parent form with invented details. Try a
   start date after 17 May 2027, a sibling code such as `10001`, and an
   optional item.
2. **Applications**: open the new application. The level is proposed from the
   date of birth; pick a class with free seats and press "Accept and place".
3. The page now shows what was created (student code, family, consents) and a
   **preview of the first invoice**. Press "Issue this invoice".
4. On the invoice, press **"Simulate the parent paying by QR"**. The payment
   posts, a receipt is issued, and the application timeline shows all four
   steps done.

**Class moves and year-end progression**

1. **Children**: open any child. The page shows the record, class history and
   invoices. Move the child to another class with a date and a reason; the old
   class stays in the history.
2. A move within the level changes nothing on the bill. A move to another
   level changes the price from the next invoice.
3. **Progression**: set up AY2028 (a copy of AY2027's terms, classes and
   prices). Every child is proposed for the next level; K3 graduates. Change
   any row to "repeat" or "leaving", then confirm.
4. The page then shows next year's classes with the seats left for admissions.
   Switch to AY2028 (top right), set the date forward on the dashboard, and
   issue AY2028 Term 1 invoices.

**After-school clubs**

1. **Clubs**: the term timetable. Each time slot has a day and time, a room,
   an instructor (staff or external), a limit on students and a fee. "Add a
   time slot" refuses a double-booked instructor or room.
2. Open a slot to enrol a child. A full slot puts the child on the waitlist; a
   child with another club at the same time is refused. A freed seat goes to
   the first child waiting.
3. **Issue club invoices**: one invoice per child for their club places, paid
   by QR like tuition. A child who joins mid-term pays pro rata by sessions
   left. Waitlisted children are not charged.
4. Set the date into the term on the dashboard, then open a session to take
   attendance: each child present, absent or excused, and the instructor who
   taught, who may be a substitute. "Simulate attendance up to today" fills in
   past sessions.
5. **Swaps**: on a slot, move a member to another slot of the same club from a
   date (nothing extra is billed). On a session, move one child to another
   session for that week only; they join it as a guest if it has a seat.
6. **Instructor pay**: per month, one rate for each session an instructor is
   recorded as having taught. Absent and cancelled sessions pay nothing.

**Whole school**

1. **Dashboard: Issue Term 1 invoices.** One invoice per child, built from the
   price list and the billing rules. A child already invoiced is skipped.
2. **Dashboard: Simulate a bank day.** A made-up bill-payment report and bank
   statement arrive. QR payments post and receipt themselves. Plain transfers,
   a stray reference and bank interest land in the exception queue.
3. **Collection: clear the queue.** Match suggested transfers, mark interest as
   "not a receipt", and watch the month-end control stay in balance.
4. **Dashboard: +7 / +30 days**, then **AR ageing** to see overdue buckets and
   reminder stages.
5. **Switch to School B** (top right). It is a separate entity with its own
   numbering, prices, bank account and application queue.

## What is real and what is not

| Part | Status |
| --- | --- |
| Data model (`db/schema.sql`) | Real design, a subset of spec section 6. Plain PostgreSQL, loads into Supabase as is |
| Billing rules (`lib/billing.ts`) | Real structure, placeholder numbers: 5% sibling discount, THB 100 proration rounding, THB 7,500 subsidy |
| QR code (`lib/thaiqr.ts`) | Follows the Thai QR bill-payment layout. Biller ID and reference format are dummies until BBL confirms them. Not tested against a banking app |
| Bank files (`simulateBankDay` in `lib/collection.ts`) | Invented. The importer takes rows, so BBL's real report format only needs a parser in front of it |
| Matching, receipts, family credit, month-end control | Working logic per spec sections 7 and 8 |
| Login and roles (`lib/auth.ts`, `lib/apps.ts`, `lib/access.ts`) | Dummy-grade. Real passwords are hashed and every page and action checks access, but accounts share one password, there is no two-factor login, no LINE Login, and no database row-level security |
| Portfolio, letters, exit (`lib/students.ts`) | Working flow. Letter wording is a placeholder in English only; the school supplies its own text and a Thai version |
| Roll call and staff attendance (`lib/attendance.ts`) | Working flow. Placeholder rules: late after 08:00, no holiday calendar |
| HR (`lib/hr.ts`, `lib/hr-rules.ts`) | Working flow. Placeholder rules: leave allowances, one thirtieth of base per unpaid day. No tax or contribution is calculated |
| Shop and stock (`lib/stock.ts`) | Working flow. Prices and items are invented; VAT on goods is not handled |
| Clubs (`lib/clubs.ts`, `lib/club-rules.ts`) | Working flow. Placeholder rules: pro rata by sessions left rounded to THB 100, swaps only within the same club, no refund on withdrawal, no holiday calendar |
| CRM (`lib/crm.ts`) | Working flow. Placeholder lists: priorities, sources, lost reasons. Competitor names in the sample data are invented |
| Class moves and progression (`lib/enrolment.ts`) | Working flow. Placeholder rules: move up one level into the same room number; next year's prices are copied unchanged |
| Registration and placement (`lib/registration.ts`, `lib/placement.ts`) | Working flow. Placeholder rules: level by age on 16 May, consent wording, sibling link by student code where the real system uses the parent's LINE login |
| Prices, names, tax IDs, accounts | Invented |

## Not built yet

Real login security (two-factor, LINE Login, row-level security), LINE messaging,
PDF documents, Thai interface text and Thai letters, photos and document upload,
credit notes (so a mid-term change of level cannot adjust an issued invoice),
refunds, instalment plans, approvals, counter cash, document upload, withdrawal
mid-year, undoing a progression decision, a price-list editor, accounting
export, audit-log screen, editing a lead's family details, a public enquiry
form, automatic deletion of old lost leads, parent sign-up for clubs on LINE,
a school holiday calendar, refunds or credits for cancelled club sessions,
adding clubs and instructors on screen, a recorded instructor pay run.

## Layout

- `db/` schema, migrations and seed data
- `lib/` billing rules, QR payload, collection and matching, clubs, CRM, registration and placement, class moves and progression, database access
- `app/` screens (Next.js)
- `tests/` unit tests for the billing rules, the QR payload, level-by-age and the default progression rule
- `docs/` screenshots of a full run
