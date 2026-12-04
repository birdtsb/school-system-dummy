-- After-school clubs: instructors, time slots, sessions, enrolment with waitlist,
-- swaps, attendance, and club invoices through the one billing engine.

-- A child can now have a term invoice and club invoices in the same term.
alter table invoice drop constraint invoice_child_id_term_id_key;
alter table invoice add column kind text not null default 'term' check (kind in ('term', 'club'));
create unique index invoice_one_term_invoice on invoice (child_id, term_id) where kind = 'term';

alter table invoice_line drop constraint invoice_line_kind_check;
alter table invoice_line add constraint invoice_line_kind_check check (kind in ('fee', 'subsidy', 'club'));

create table instructor (
  id               serial primary key,
  entity_id        int not null references entity,
  name             text not null,
  kind             text not null check (kind in ('external', 'staff')),
  phone            text,
  rate_per_session bigint not null,       -- satang paid for each session taught
  active           boolean not null default true
);

create table club (
  id          serial primary key,
  entity_id   int not null references entity,
  name        text not null,
  description text,
  min_level   int not null,               -- level.sort bounds: who may join
  max_level   int not null
);

-- A time slot: one club, one weekday and time, one room, one instructor, a seat limit and a fee.
create table club_slot (
  id            serial primary key,
  entity_id     int not null references entity,
  club_id       int not null references club,
  term_id       int not null references term,
  weekday       int not null check (weekday between 1 and 5),   -- 1 = Monday
  start_time    text not null,            -- 'HH:MM'
  end_time      text not null,
  room          text not null,
  instructor_id int not null references instructor,
  capacity      int not null,
  fee_per_term  bigint not null
);

-- One dated meeting of a slot. The instructor here is who actually taught, so a substitute is paid.
create table club_session (
  id                 serial primary key,
  entity_id          int not null references entity,
  slot_id            int not null references club_slot,
  session_date       date not null,
  status             text not null default 'scheduled' check (status in ('scheduled', 'held', 'cancelled')),
  instructor_id      int not null references instructor,
  instructor_present boolean,
  note               text,
  unique (slot_id, session_date)
);

create table club_enrolment (
  id              serial primary key,
  entity_id       int not null references entity,
  child_id        int not null references child,
  slot_id         int not null references club_slot,
  status          text not null check (status in ('enrolled', 'waitlisted', 'swapped_out', 'withdrawn')),
  start_date      date not null,
  end_date        date,
  billed_from     date not null,          -- proration runs from here; a swap keeps the original date
  invoice_id      int references invoice,
  swapped_from_id int references club_enrolment,
  reason          text,
  created_at      timestamp not null
);
create unique index club_enrolment_one_live on club_enrolment (child_id, slot_id) where status in ('enrolled', 'waitlisted');

create table club_attendance (
  session_id int not null references club_session,
  child_id   int not null references child,
  status     text not null check (status in ('present', 'absent', 'excused')),
  primary key (session_id, child_id)
);

-- A one-off change: the child misses one session and attends another session of the same club instead.
create table club_makeup (
  id              serial primary key,
  entity_id       int not null references entity,
  child_id        int not null references child,
  from_session_id int not null references club_session,
  to_session_id   int not null references club_session,
  reason          text not null,
  created_at      timestamp not null,
  unique (child_id, from_session_id)
);
