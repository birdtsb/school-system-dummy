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
| `owner` | Owner | Every app, both schools, and the two-school Overview |
| `director.a`, `director.b` | School director | Every app, own school |
| `admin.a`, `admin.b` | School administrator | Admissions, students, roll call, health and incidents, programmes, stock, roster, calendar, purchase requests, terms and holidays in Settings |
| `finance.a` | Finance officer | Bill setup and issue, invoices, family accounts, approvals at finance level, purchasing and petty cash, stock, programmes, payroll input. No health records |
| `hr.a` | HR and payroll | HR, attendance, payroll input, roster |
| `teacher.a`, `teacher.b` | Homeroom teacher | Own class register, health and incidents for own class, own sessions, own leave and roster, calendar, own purchase requests |
| `coach` | External club instructor | Own club sessions only |
| `parent` | Parent | Own children and invoices, and the calendar for their children |

After signing in, the apps that role can use are grouped in a menu down the
left side (one scrolling row on a phone) and on the home screen. Crowded
screens are split into tabs, and long forms into numbered sections. Access is
checked on every page and every action, not only hidden from the menu.

**Updating from an earlier copy:** the database upgrades itself on start, but
the sample calendar, duties, petty cash, purchase requests, care and holiday
programmes, health records and school details are only loaded by a reset. Sign in as `owner` / `demo1234`, open Demo walkthrough, and press
"Reset all dummy data" to load the full sample set.

## What to click

**Settings, driven by properties**

1. As `owner`, open **Settings**. Five tabs: school details (printed on every
   document), terms and holidays, rules, approval limits, documents.
2. Each rule is a *property*: a name, a group, a kind (THB, %, days, time,
   text), a default, whether each school has its own value, and who may change
   it. The screen is drawn from that list in `lib/settings.ts`; adding a rule
   there adds it to the screen.
3. Change "Sibling discount" to 10 and save. The next invoice run uses 10%.
   Invoices already issued never change. Every change is in the audit log with
   the old and new value.
4. As `director.a`, the approval limits are visible but locked: only the owner
   changes who may approve what.

**Bill setup by level and class, bundle issuing, one child's own bill**

1. As `finance.a`, open **Bill setup and issue**.
2. **1. Prices by level**: one grid, fee items down, levels across. Add an item
   to the list at the bottom.
3. **2. Extra charges**: a charge for a whole level or one class on top of the
   price list (the sample has a nap set for Nursery and a graduation gown for
   K3/1). A minus amount is an allowance.
4. **3. Preview and issue**: every class with how many children are still to
   bill and the total. Untick a class to hold it back, then issue. Each press
   is a bundle that can be listed and printed in one go.
5. Open a child from the preview to set that child's own bill: leave a
   price-list item off (with a reason), switch an optional item on, add a charge
   for that child only. The preview shows the result before anything is issued.

**Receipts and printed documents**

1. Every settlement of an invoice produces a receipt, including family credit
   used on an invoice (that receipt says no new money was received). The
   invoice list shows the receipt beside each invoice and a check at the top.
2. Open an invoice and choose "Print invoice (PDF)", or click a receipt number.
   Each is an A4 page with the school's details, a Thai and English title, the
   amount in Thai words, and the terms from Settings. Use the browser's print
   dialog to save it as PDF.
3. Family account: "Issue a billing note" gathers every open invoice of the
   family on one page.
4. Documents: invoice (INV), receipt (RV), billing note (BL), goods received
   note (GRN), credit note (CN). The prefixes are settings.

**Shop: any number of lines, and goods received**

1. **Shop and stock, Sell**: "Add a line" for as many items as needed, plus
   lines for things that are not stock, on one invoice.
2. **Goods received**: record a delivery with supplier, their reference, an
   optional purchase request, and a line per item with quantity and unit cost.
   It adds to stock and opens the note to print and sign.

**Programmes: clubs, after-school care, holiday daycare, camps**

1. As `admin.a`, open **Clubs and programmes, Programmes and set-up**.
2. "Set up a programme" asks for the conditions once: kind, levels allowed in,
   days of the week, time, room, who runs it, children per slot, and how it is
   charged. The system creates a slot per day and every dated session.
3. A double-booked room or person does not stop the set-up; it is listed as a
   clash. On the programme's page, change the day, time or room of a slot. A
   new day moves the sessions still to be held.
4. "Book a child" books several days at once. Three ways of charging:
   per weekly slot per term (clubs, after-school care), per day booked (holiday
   daycare, with a first and last day), or one fee for the programme (camps).
5. **Children who are not students** can be registered for holiday daycare and
   camps. They get a family account and invoices, but no class or register.
6. On a session: add a drop-in day at the programme's day rate, or move the
   session to another date.
7. After-school care and holiday daycare wrap around a club or a camp, so a
   child can be in both at the same time.

**Health and incidents**

1. As `teacher.a`, open **Health and incidents**: open incidents, a form to
   report one, the allergy and condition list for the class, and height and
   weight for the whole class in one table.
2. An incident stays open until the parent has been told and the office closes
   it. One that needed a doctor or a hospital is closed by a director.
3. A child's record has a **Health and incidents** tab: what staff must know
   (shown as a red strip at the top of the record), care and cover, a health
   log, and incidents. The office edits the profile; the teacher reads it and
   adds to the log.
4. Finance and HR cannot open any of this. A teacher sees only their own
   classes. The audit log records that a health record changed, not its
   content.

**Money after the invoice: credit notes, counter payments, family credit, discounts, instalments**

Issue Term 1 invoices first, under Bill setup and issue or on the dashboard.

1. **Counter payment.** As `finance.a`, open an invoice and record cash or a
   card payment. A card payment needs the slip number. The receipt is issued
   at once. Anything paid over the invoice becomes family credit.
2. **Banking the takings.** Collection shows counter takings not yet banked.
   "Simulate a bank day" brings a cash deposit and a card settlement net of the
   bank's fee; match each to its takings. Cash must equal the deposit. The card
   fee is recorded, so the month-end control still balances.
3. **Credit note.** On an invoice, ask for a credit note against one line with
   a reason. The invoice itself never changes. If the invoice was already paid,
   the difference becomes family credit.
4. **Family account** (link from a child or an invoice): every invoice, the
   family credit ledger, refunds, and discounts. Credit is used automatically
   on the next invoice, or pressed onto an open one. A refund of credit goes
   for approval, then finance marks it paid with the transfer reference.
5. **Discounts.** On the family account, tick a child as a staff child, or ask
   for a percentage or fixed discount for a term or the year (scholarship,
   hardship). It stacks with the sibling discount and never exceeds tuition.
   If that term is already invoiced, a credit note is raised for the difference.
6. **Instalment plan.** On an unpaid invoice, ask for a plan of 2 to 6 monthly
   instalments with a reason. Once approved, the QR code asks for the next
   instalment only, and only a missed instalment counts as overdue.
7. **Approvals.** Everything above that changes what a family owes waits under
   Approvals. Nobody decides their own request. Sign in as `director.a` to
   decide what `finance.a` asked for.

**Calendar**

1. As `director.a`, open Calendar and add an event for the whole school, staff
   only, one level or one class. Ticking "the school is closed" stops the
   register for that day, cancels club sessions, and keeps the day out of
   leave counts and payroll deductions.
2. As `teacher.a`, the same calendar shows school, staff and own-class dates.
3. As `parent`, it shows school dates, their children's level and class, and
   their own payment and instalment dates. Staff-only dates are hidden.

**Purchase requests and petty cash**

1. As `teacher.a`, open Purchasing and ask to buy something.
2. As `director.a`, approve or reject it under Approvals. A request above the
   director's limit goes to the owner.
3. As `finance.a`, record the purchase with the amount actually paid, from the
   bank or from petty cash. Small expenses go straight through petty cash, and
   "Top up to the float" reimburses what was spent.

**Roster**

1. As `hr.a` or `director.a`, open Roster. **Class staffing** is set once for
   the year: homeroom teacher, co-teacher and assistant per class. In a new
   year, "Carry forward" copies last year's staffing.
2. **Duties** are set per term: one person per weekday for each duty. A duty
   that overlaps the same person's club slot or another duty is flagged.
3. **Cover.** When a homeroom teacher's leave is approved, the days appear
   under "Cover needed". Name the cover; that person can take the class
   register on that day only. Staff see their own roster under My HR.

**Overview and audit log**

1. As `owner`, Overview puts both schools side by side: students, seats,
   admissions, money, clubs, staff and spending, with what needs attention.
   A director sees their own school only.
2. Audit log lists who did what, with filters by area, person and text.

**The seven earlier areas**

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
| Settings (`lib/settings.ts`) | Real structure: every rule is a typed property read through one function. The default values are placeholders for the school to confirm |
| Billing rules (`lib/billing.ts`) | Real structure, placeholder defaults now editable in Settings: 5% sibling discount, THB 100 proration rounding. Subsidy and prices are edited in Bill setup |
| Bill setup and bundles (`lib/billing-setup.ts`) | Working flow. Extra charges are flat amounts, not prorated or discounted. A bundle cannot be cancelled as a whole; each invoice is corrected by credit note |
| Printed documents (`app/print`, `lib/documents.ts`, `lib/bahttext.ts`) | Working A4 pages saved as PDF through the browser's print dialog. No file is generated or stored on the server, so nothing can be sent by LINE yet. Layout and wording are placeholders, and no document has been checked by the school's accountant |
| Receipts | One per settlement. A receipt for family credit used is marked as "no new money". Whether the school wants that second document, or one receipt at the time the money arrived, is the accountant's decision |
| QR code (`lib/thaiqr.ts`) | Follows the Thai QR bill-payment layout. Biller ID and reference format are dummies until BBL confirms them. Not tested against a banking app |
| Bank files (`simulateBankDay` in `lib/collection.ts`) | Invented. The importer takes rows, so BBL's real report format only needs a parser in front of it |
| Matching, receipts, family credit, month-end control | Working logic per spec sections 7 and 8 |
| Approvals (`lib/finance.ts`, `lib/finance-rules.ts`) | Working flow, one engine for every request. Placeholder thresholds: finance approves a discount up to 5% and a credit note up to THB 5,000; a director approves refunds, instalment plans and purchases up to THB 20,000; above that the owner |
| Credit notes, refunds, counter payments | Working flow. Issued invoices are never edited. Placeholder: card fee simulated at 1.75% and accepted up to 3%. No credit-note or refund document is printed |
| Discounts (`lib/billing.ts`) | Working flow. Placeholder rules: staff child 30% of tuition, discounts add together and apply to tuition only |
| Instalment plans | Working flow. Placeholder rules: 2 to 6 equal monthly instalments, no fee or interest, no automatic cancelling of a plan after a missed instalment |
| Calendar (`lib/calendar.ts`) | Working flow. Sample holidays are illustrative, not the official list. No recurring events, no sync to a phone calendar, no LINE reminder |
| Purchasing and petty cash (`lib/purchasing.ts`) | Working flow. Placeholder: THB 1,000 petty cash limit without a request. No supplier list, no purchase order document, no goods-received step, no link to stock |
| Roster (`lib/roster.ts`) | Working flow for class staffing by year, duties by term and day cover. No specialist-teacher timetable by period, no automatic choice of cover |
| Health and incidents (`lib/wellbeing.ts`) | Working flow. This is sensitive personal data under the PDPA: the real system needs recorded consent, row-level security and a retention rule before any real record goes in. Categories and severity levels are placeholders |
| Overview and audit log | Working screens over the same data. The audit log records actions taken on screen; it is not yet protected against deletion at the database level |
| Login and roles (`lib/auth.ts`, `lib/apps.ts`, `lib/access.ts`) | Dummy-grade. Real passwords are hashed and every page and action checks access, but accounts share one password, there is no two-factor login, no LINE Login, and no database row-level security |
| Portfolio, letters, exit (`lib/students.ts`) | Working flow. Letter wording is a placeholder in English only; the school supplies its own text and a Thai version |
| Roll call and staff attendance (`lib/attendance.ts`) | Working flow. Placeholder rule: late after 08:00. No register on a day the calendar marks as closed |
| HR (`lib/hr.ts`, `lib/hr-rules.ts`) | Working flow. Placeholder rules: leave allowances, one thirtieth of base per unpaid day. No tax or contribution is calculated |
| Shop and stock (`lib/stock.ts`) | Working flow with goods received notes and unit cost. Prices and items are invented; VAT on goods is not handled; stock is not valued for the accounts |
| Programmes (`lib/clubs.ts`, `lib/programmes.ts`, `lib/club-rules.ts`) | Working flow for clubs, after-school care, holiday daycare and camps. Day-rate bookings have no waitlist and one booking per child per weekday. A holiday programme is billed with the term chosen at set-up. Placeholder rules: pro rata by sessions left rounded to THB 100, swaps only within the same club, no refund on withdrawal. Sessions are not created on days the calendar marks as closed |
| CRM (`lib/crm.ts`) | Working flow. Placeholder lists: priorities, sources, lost reasons. Competitor names in the sample data are invented |
| Class moves and progression (`lib/enrolment.ts`) | Working flow. Placeholder rules: move up one level into the same room number; next year's prices are copied unchanged |
| Registration and placement (`lib/registration.ts`, `lib/placement.ts`) | Working flow. Placeholder rules: level by age on 16 May, consent wording, sibling link by student code where the real system uses the parent's LINE login |
| Prices, names, tax IDs, accounts | Invented |

## Not built yet

Real login security (two-factor, LINE Login, row-level security), LINE messaging
and reminders, PDF files generated and stored by the server, Thai interface
text and Thai letters, photos and document upload, withdrawal mid-year with its
refund rule, undoing a progression decision, accounting export, editing a
lead's family details, a public enquiry form, automatic deletion of old lost
leads, parent sign-up for programmes on LINE, refunds or credits for cancelled
sessions, adding instructors on screen, a recorded instructor pay run, a
period-by-period timetable for specialist teachers, supplier records and
purchase orders, withholding tax on purchases, VAT on goods, OPEC reports,
consent records for health data, growth charts against a standard, cancelling
a whole billing bundle, user accounts managed on screen.

## Layout

- `db/` schema, migrations and seed data
- `lib/` settings as properties, billing rules and bill setup, QR payload, collection and matching, approvals and finance, documents and Thai amount in words, calendar, purchasing, roster, programmes, health and incidents, CRM, registration and placement, class moves and progression, HR, stock, database access
- `components/` the side menu, tabs, line-item rows, and the document sheet
- `app/` screens (Next.js)
- `tests/` unit tests for the billing rules, settings, discounts, extra charges, approval thresholds, instalment splits, Thai amount in words, the QR payload, level-by-age, progression, CRM, club and HR rules
- `docs/` screenshots of a full run
