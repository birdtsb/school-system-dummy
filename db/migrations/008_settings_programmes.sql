-- Settings as properties, bill setup by level and class with bundle issuing, programmes
-- (clubs, after-school care, holiday daycare, camps), goods received notes, billing notes,
-- receipts for credit use, health records and incident records.

-- --------------------------------------------------------------------- settings
-- One row per property and scope. scope 0 means "both schools"; otherwise the entity id.
-- The list of properties, their type, unit and default lives in lib/settings.ts.
create table setting_value (
  key        text not null,
  scope      int not null default 0,
  value      text not null,
  updated_by text,
  updated_at timestamp,
  primary key (key, scope)
);

-- What the documents print at the top.
alter table entity add column address text;
alter table entity add column phone text;
alter table entity add column email text;
alter table entity add column licence_no text;      -- school licence number, printed on receipts

-- ------------------------------------------------------------------- bill setup
-- A charge added on top of the price list, for a whole level, one class, or one child.
create table fee_charge (
  id          serial primary key,
  entity_id   int not null references entity,
  term_id     int not null references term,
  scope       text not null check (scope in ('level', 'class', 'child')),
  level_id    int references level,
  class_id    int references class,
  child_id    int references child,
  description text not null,
  amount      bigint not null,                  -- positive adds to the bill, negative takes off
  created_by  text not null,
  created_on  date not null,
  active      boolean not null default true
);

-- A price-list item one child is not charged in one term.
create table fee_exclusion (
  child_id    int not null references child,
  term_id     int not null references term,
  fee_item_id int not null references fee_item,
  reason      text not null,
  created_by  text not null,
  primary key (child_id, term_id, fee_item_id)
);

-- Each press of "issue" is a bundle, so it can be found again and printed together.
create table billing_run (
  id        serial primary key,
  entity_id int not null references entity,
  term_id   int not null references term,
  run_at    timestamp not null,
  run_by    text not null,
  scope     text not null,                      -- what was chosen, in words
  invoices  int not null,
  total     bigint not null
);
alter table invoice add column billing_run_id int references billing_run;

-- ------------------------------------------------------------------- programmes
-- A club becomes one kind of programme. The others reuse its slots, sessions,
-- attendance, instructor pay and invoices.
alter table club add column kind text not null default 'club' check (kind in ('club', 'after_school', 'holiday_care', 'camp'));
alter table club add column level_ids int[];                          -- the levels allowed in
alter table club add column open_to_external boolean not null default false;   -- children who are not students
alter table club add column fee_basis text not null default 'slot_term' check (fee_basis in ('slot_term', 'day', 'programme'));
alter table club add column day_rate bigint;                          -- per day booked, and for a drop-in day
alter table club add column programme_fee bigint;                     -- one fee for the whole programme
alter table club add column start_date date;                          -- holiday programmes run on their own dates
alter table club add column end_date date;
alter table club add column active boolean not null default true;
update club c set level_ids = array(select l.id from level l where l.sort between c.min_level and c.max_level order by l.sort);

alter table club_slot add column start_date date;                     -- null: the term's dates
alter table club_slot add column end_date date;

alter table child add column external boolean not null default false; -- attends programmes only, not a student

-- One paid day for a child who is not a regular member of the slot.
create table club_dropin (
  id         serial primary key,
  entity_id  int not null references entity,
  session_id int not null references club_session,
  child_id   int not null references child,
  fee        bigint not null,
  invoice_id int references invoice,
  created_by text not null,
  created_at timestamp not null,
  unique (session_id, child_id)
);

-- ------------------------------------------------------------- goods received
alter table stock_item add column cost bigint;                        -- last cost per unit
alter table stock_item add column active boolean not null default true;

create table goods_receipt (
  id                  serial primary key,
  entity_id           int not null references entity,
  number              text unique not null,
  received_on         date not null,
  supplier            text not null,
  delivery_ref        text,                      -- the supplier's delivery note or invoice number
  purchase_request_id int references purchase_request,
  note                text,
  received_by         text not null,
  created_at          timestamp not null
);

create table goods_receipt_line (
  id               serial primary key,
  goods_receipt_id int not null references goods_receipt,
  item_id          int not null references stock_item,
  qty              int not null,
  unit_cost        bigint not null default 0
);
alter table stock_movement add column goods_receipt_id int references goods_receipt;

-- ---------------------------------------------------------------- billing notes
-- One document that gathers a family's open invoices (ใบวางบิล).
create table billing_note (
  id         serial primary key,
  entity_id  int not null references entity,
  family_id  int not null references family,
  number     text unique not null,
  issue_date date not null,
  due_date   date not null,
  total      bigint not null,
  created_by text not null
);

create table billing_note_invoice (
  billing_note_id int not null references billing_note,
  invoice_id      int not null references invoice,
  amount          bigint not null,               -- outstanding on the invoice when the note was issued
  primary key (billing_note_id, invoice_id)
);

-- --------------------------------------------------------------------- receipts
-- Every settlement of an invoice now has a receipt. A receipt for family credit used
-- records that no new money arrived: the money was receipted when it first came in.
alter table receipt add column kind text not null default 'money' check (kind in ('money', 'credit'));

do $$
declare p record; n int; code text;
begin
  for p in select pay.id, pay.entity_id, pay.paid_at from payment pay
            where pay.channel = 'family_credit' and not exists (select 1 from receipt r where r.payment_id = pay.id) order by pay.id
  loop
    insert into document_sequence (entity_id, doc_type, next_no) values (p.entity_id, 'receipt', 2)
      on conflict (entity_id, doc_type) do update set next_no = document_sequence.next_no + 1
      returning next_no - 1 into n;
    select e.code into code from entity e where e.id = p.entity_id;
    insert into receipt (entity_id, payment_id, number, issued_at, kind)
      values (p.entity_id, p.id, code || '-RV-' || to_char(p.paid_at, 'YY') || '-' || lpad(n::text, 5, '0'), p.paid_at, 'credit');
  end loop;
end $$;

-- ------------------------------------------------------------- health records
create table health_profile (
  child_id     int primary key references child,
  entity_id    int not null references entity,
  allergies    text,
  conditions   text,
  medications  text,
  dietary      text,
  doctor       text,
  hospital     text,
  insurance    text,
  vaccinations text,
  notes        text,
  updated_by   text,
  updated_on   date
);

create table health_log (
  id          serial primary key,
  entity_id   int not null references entity,
  child_id    int not null references child,
  log_date    date not null,
  kind        text not null check (kind in ('illness', 'medication', 'checkup', 'vaccination', 'growth', 'other')),
  detail      text not null,
  height_cm   numeric,
  weight_kg   numeric,
  temperature numeric,
  action      text,
  recorded_by text not null,
  created_at  timestamp not null
);

-- -------------------------------------------------------------------- incidents
create table incident (
  id                  serial primary key,
  entity_id           int not null references entity,
  number              text unique not null,
  child_id            int not null references child,
  occurred_on         date not null,
  occurred_time       text,
  location            text not null,
  category            text not null check (category in ('injury', 'illness', 'behaviour', 'safeguarding', 'property', 'other')),
  severity            text not null check (severity in ('minor', 'first_aid', 'medical', 'serious')),
  description         text not null,
  action_taken        text not null,
  witnesses           text,
  parent_informed     boolean not null default false,
  parent_informed_at  text,
  parent_informed_how text,
  follow_up           text,
  status              text not null default 'open' check (status in ('open', 'closed')),
  closed_by           text,
  closed_on           date,
  closed_note         text,
  reported_by         text not null,
  reported_by_id      int references app_user,
  created_at          timestamp not null
);
