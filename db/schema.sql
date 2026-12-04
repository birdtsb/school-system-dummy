-- School system dummy: core schema (subset of spec section 6).
-- Money is integer satang. Every transactional table carries entity_id.
-- Row-level security is not enabled here; it is added when this moves to Supabase.

create table app_setting (
  key   text primary key,
  value text not null
);

-- Organisation -------------------------------------------------------------

create table entity (
  id           serial primary key,
  code         text unique not null,
  name_en      text not null,
  name_th      text not null,
  tax_id       text not null,
  biller_id    text not null,          -- 15 digits: tax ID + 2-digit suffix
  bank_account text not null
);

create table academic_year (
  id   serial primary key,
  name text not null
);

create table term (
  id             serial primary key,
  year_id        int not null references academic_year,
  seq            int not null,
  name           text not null,
  start_date     date not null,
  end_date       date not null,
  teaching_weeks int not null,
  due_date       date not null
);

create table level (
  id   serial primary key,
  code text unique not null,
  name text not null,
  sort int not null
);

create table class (
  id        serial primary key,
  entity_id int not null references entity,
  year_id   int not null references academic_year,
  level_id  int not null references level,
  name      text not null,
  capacity  int not null
);

-- People -------------------------------------------------------------------

create table family (
  id        serial primary key,
  entity_id int not null references entity,
  code      text unique not null,
  name      text not null
);

create table child (
  id               serial primary key,
  entity_id        int not null references entity,
  family_id        int not null references family,
  code             text unique not null,   -- used as Ref1 on bill payment
  name             text not null,
  dob              date not null,
  subsidy_eligible boolean not null,
  is_new           boolean not null,
  sibling_rank     int not null default 1
);

create table enrolment (
  id         serial primary key,
  entity_id  int not null references entity,
  child_id   int not null references child,
  class_id   int not null references class,
  start_date date not null,
  status     text not null default 'active'
);

-- Fees ---------------------------------------------------------------------

create table fee_item (
  id                serial primary key,
  code              text unique not null,
  name              text not null,
  type              text not null check (type in ('per_term', 'one_off', 'optional')),
  proratable        boolean not null,
  declared_category text not null check (declared_category in ('tuition', 'other'))
);

create table price_list (
  id          serial primary key,
  entity_id   int not null references entity,
  year_id     int not null references academic_year,
  level_id    int not null references level,
  fee_item_id int not null references fee_item,
  amount      bigint not null,
  unique (entity_id, year_id, level_id, fee_item_id)
);

create table subsidy_rate (
  entity_id int not null references entity,
  year_id   int not null references academic_year,
  level_id  int not null references level,
  amount    bigint not null,             -- per child per term
  primary key (entity_id, year_id, level_id)
);

create table fee_assignment (               -- optional items a family chose
  child_id    int not null references child,
  fee_item_id int not null references fee_item,
  primary key (child_id, fee_item_id)
);

-- Billing ------------------------------------------------------------------

create table document_sequence (
  entity_id int not null references entity,
  doc_type  text not null,
  next_no   int not null default 1,
  primary key (entity_id, doc_type)
);

create table invoice (
  id         serial primary key,
  entity_id  int not null references entity,
  family_id  int not null references family,
  child_id   int not null references child,
  term_id    int not null references term,
  number     text unique not null,
  issue_date date not null,
  due_date   date not null,
  status     text not null default 'issued' check (status in ('issued', 'part_paid', 'paid')),
  ref1       text not null,
  ref2       text not null,
  total      bigint not null,
  unique (child_id, term_id),
  unique (entity_id, ref1, ref2)
);

create table invoice_line (
  id              serial primary key,
  invoice_id      int not null references invoice,
  fee_item_id     int references fee_item,
  kind            text not null check (kind in ('fee', 'subsidy')),
  description     text not null,
  unit_price      bigint not null,
  proration_num   int not null,
  proration_den   int not null,
  gross           bigint not null,
  discount        bigint not null default 0,
  discount_reason text,
  net             bigint not null
);

create table payment (
  id         serial primary key,
  entity_id  int not null references entity,
  family_id  int not null references family,
  paid_at    timestamp not null,
  amount     bigint not null,
  channel    text not null check (channel in ('bill_payment', 'transfer', 'cash', 'cheque', 'card')),
  status     text not null default 'confirmed',
  bank_ref   text
);

create table payment_allocation (
  id         serial primary key,
  payment_id int not null references payment,
  invoice_id int not null references invoice,
  amount     bigint not null
);

create table receipt (
  id         serial primary key,
  entity_id  int not null references entity,
  payment_id int not null references payment,
  number     text unique not null,
  issued_at  timestamp not null
);

create table family_credit (
  id         serial primary key,
  entity_id  int not null references entity,
  family_id  int not null references family,
  payment_id int references payment,
  amount     bigint not null
);

-- Bank data ----------------------------------------------------------------

create table bill_payment_line (            -- one row of the bank's bill-payment report
  id          serial primary key,
  entity_id   int not null references entity,
  batch       int not null,
  paid_at     timestamp not null,
  amount      bigint not null,
  ref1        text not null,
  ref2        text not null,
  paying_bank text not null,
  bank_ref    text not null,
  payment_id  int references payment
);

create table bank_statement_line (
  id             serial primary key,
  entity_id      int not null references entity,
  batch          int not null,
  txn_at         timestamp not null,
  amount         bigint not null,
  direction      text not null default 'credit',
  description    text not null,
  bank_ref       text,
  classification text not null default 'unmatched'
                 check (classification in ('unmatched', 'receipt', 'non_receipt')),
  note           text
);

create table statement_match (
  statement_line_id int not null references bank_statement_line,
  payment_id        int not null references payment,
  amount            bigint not null,
  method            text not null check (method in ('reference', 'amount', 'manual')),
  primary key (statement_line_id, payment_id)
);

create table audit_log (
  id      serial primary key,
  at      timestamp not null default now(),
  action  text not null,
  subject text not null,
  detail  text
);
