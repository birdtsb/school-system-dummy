-- Approvals, credit notes, refunds, counter payments, family credit, discounts, instalment plans,
-- calendar, purchasing and petty cash, rostering, and a fuller audit trail.

-- ------------------------------------------------------------------ audit trail
alter table audit_log add column entity_id int references entity;
alter table audit_log add column actor text;

-- --------------------------------------------------------------------- payments
-- A credit note and a use of family credit both settle an invoice without new money arriving.
-- They are stored as payments of their own channel, so every "what is still owed" sum stays one rule.
alter table payment drop constraint payment_channel_check;
alter table payment add constraint payment_channel_check
  check (channel in ('bill_payment', 'transfer', 'cash', 'cheque', 'card', 'credit_note', 'family_credit'));
alter table payment add column recorded_by text;
alter table payment add column reference text;            -- card slip or cash voucher number
alter table bank_statement_line add column fee bigint not null default 0;   -- card fee kept by the bank
alter table family_credit add column note text;
alter table family_credit add column created_on date;

-- -------------------------------------------------------------------- approvals
-- One structure for every decision that needs a second person (spec principle 3).
create table approval_request (
  id              serial primary key,
  entity_id       int not null references entity,
  kind            text not null check (kind in ('discount', 'credit_note', 'refund', 'instalment_plan', 'purchase_request')),
  title           text not null,
  amount          bigint not null default 0,
  family_id       int references family,
  invoice_id      int references invoice,
  payload         jsonb not null,                  -- what to do when approved
  reason          text not null,
  needs_role      text not null check (needs_role in ('finance', 'director', 'owner')),
  requested_by_id int references app_user,
  requested_by    text not null,
  requested_at    timestamp not null,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by      text,
  decided_at      timestamp,
  decision_note   text
);

-- ----------------------------------------------------------------- credit notes
create table credit_note (
  id          serial primary key,
  entity_id   int not null references entity,
  invoice_id  int not null references invoice,
  family_id   int not null references family,
  number      text unique not null,
  issue_date  date not null,
  reason      text not null,
  total       bigint not null,
  payment_id  int references payment,
  approval_id int references approval_request
);

create table credit_note_line (
  id              serial primary key,
  credit_note_id  int not null references credit_note,
  invoice_line_id int not null references invoice_line,
  description     text not null,
  amount          bigint not null
);

create table refund (
  id          serial primary key,
  entity_id   int not null references entity,
  family_id   int not null references family,
  amount      bigint not null,
  reason      text not null,
  method      text not null check (method in ('transfer', 'cash')),
  status      text not null check (status in ('approved', 'paid')),
  approval_id int references approval_request,
  approved_on date not null,
  paid_on     date,
  bank_ref    text,
  paid_by     text
);

-- -------------------------------------------------------------------- discounts
alter table child add column staff_child boolean not null default false;

create table discount_entitlement (
  id          serial primary key,
  entity_id   int not null references entity,
  child_id    int not null references child,
  kind        text not null check (kind in ('scholarship', 'hardship', 'other')),
  percent     numeric,                             -- of tuition, or
  amount      bigint,                              -- a fixed sum per term
  term_id     int references term,                 -- one term only; null means every term from now on
  reason      text not null,
  status      text not null default 'active' check (status in ('active', 'ended')),
  approval_id int references approval_request,
  created_on  date not null
);

-- -------------------------------------------------------------- instalment plans
create table instalment_plan (
  id            serial primary key,
  entity_id     int not null references entity,
  family_id     int not null references family,
  invoice_id    int not null references invoice,
  status        text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  reason        text not null,
  baseline_paid bigint not null,                   -- already paid when the plan began
  approval_id   int references approval_request,
  created_on    date not null
);
create unique index instalment_plan_one_active on instalment_plan (invoice_id) where status = 'active';

create table instalment (
  plan_id  int not null references instalment_plan,
  seq      int not null,
  due_date date not null,
  amount   bigint not null,
  primary key (plan_id, seq)
);

create function invoice_paid(inv int) returns bigint language sql stable as $$
  select coalesce(sum(a.amount), 0)::bigint from payment_allocation a where a.invoice_id = inv
$$;

-- How much of an invoice is overdue on a date. With an instalment plan, only the instalments
-- that have fallen due count, less what has been paid since the plan began.
create function invoice_overdue(inv int, today date) returns bigint language sql stable as $$
  select case
    when p.id is not null then greatest(0, least(i.total - invoice_paid(i.id),
      coalesce((select sum(s.amount) from instalment s where s.plan_id = p.id and s.due_date < today), 0) - (invoice_paid(i.id) - p.baseline_paid)))::bigint
    when i.due_date < today then greatest(0, i.total - invoice_paid(i.id))::bigint
    else 0::bigint end
  from invoice i left join instalment_plan p on p.invoice_id = i.id and p.status = 'active'
  where i.id = inv
$$;

-- The date the oldest unpaid money fell due: the invoice due date, or the first instalment not yet covered.
create function invoice_due_since(inv int) returns date language sql stable as $$
  select coalesce(
    (select min(x.due_date) from (
       select s.due_date, sum(s.amount) over (order by s.seq) as cumulative
         from instalment s where s.plan_id = p.id) x
      where x.cumulative > invoice_paid(i.id) - p.baseline_paid),
    i.due_date)
  from invoice i left join instalment_plan p on p.invoice_id = i.id and p.status = 'active'
  where i.id = inv
$$;

-- --------------------------------------------------------------------- calendar
create table calendar_event (
  id            serial primary key,
  entity_id     int not null references entity,
  title         text not null,
  detail        text,
  start_date    date not null,
  end_date      date not null,
  start_time    text,
  kind          text not null check (kind in ('holiday', 'event', 'meeting', 'deadline')),
  audience      text not null check (audience in ('school', 'level', 'class', 'staff')),
  level_id      int references level,
  class_id      int references class,
  closes_school boolean not null default false,
  created_by    text not null
);

-- -------------------------------------------------- purchase requests, petty cash
create table purchase_request (
  id              serial primary key,
  entity_id       int not null references entity,
  number          text unique not null,
  requested_by_id int references app_user,
  requested_by    text not null,
  requested_on    date not null,
  category        text not null,
  description     text not null,
  supplier        text,
  amount          bigint not null,
  needed_by       date,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'purchased')),
  approval_id     int references approval_request,
  purchased_on    date,
  actual_amount   bigint,
  paid_from       text check (paid_from in ('petty_cash', 'bank')),
  receipt_ref     text
);

create table petty_cash_txn (
  id                  serial primary key,
  entity_id           int not null references entity,
  txn_date            date not null,
  kind                text not null check (kind in ('float', 'out', 'replenish')),
  amount              bigint not null,             -- positive in, negative out
  category            text,
  description         text not null,
  purchase_request_id int references purchase_request,
  recorded_by         text not null,
  replenish_id        int references petty_cash_txn  -- the top-up that reimbursed this voucher
);

-- ----------------------------------------------------------------------- roster
-- Who works with which class for the year, recurring duties for a term, and cover for leave.
create table staff_assignment (
  id        serial primary key,
  entity_id int not null references entity,
  staff_id  int not null references staff,
  class_id  int not null references class,
  role      text not null check (role in ('homeroom', 'co_teacher', 'assistant')),
  unique (class_id, role)
);
insert into staff_assignment (entity_id, staff_id, class_id, role)
  select entity_id, homeroom_staff_id, id, 'homeroom' from class where homeroom_staff_id is not null;

create table duty (
  id         serial primary key,
  entity_id  int not null references entity,
  term_id    int not null references term,
  name       text not null,
  start_time text not null,
  end_time   text not null
);

create table duty_assignment (
  duty_id  int not null references duty,
  weekday  int not null check (weekday between 1 and 5),
  staff_id int not null references staff,
  primary key (duty_id, weekday)
);

create table class_cover (
  id         serial primary key,
  entity_id  int not null references entity,
  class_id   int not null references class,
  cover_date date not null,
  staff_id   int not null references staff,
  unique (class_id, cover_date)
);
