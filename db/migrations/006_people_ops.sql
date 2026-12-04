-- Login and roles, staff and HR, fuller family records, daily attendance, letters, stock.

-- ------------------------------------------------------------------ staff and HR
create table staff (
  id                  serial primary key,
  entity_id           int not null references entity,
  code                text unique not null,
  name                text not null,
  position            text not null,
  kind                text not null check (kind in ('teacher', 'admin', 'support')),
  start_date          date not null,
  base_salary         bigint not null,          -- satang per month
  contribution_scheme text not null,            -- teachers' welfare fund or social security
  phone               text,
  email               text,
  active              boolean not null default true
);

alter table class add column homeroom_staff_id int references staff;
alter table instructor add column staff_id int references staff;   -- a staff member registered to teach clubs

create table leave_type (
  id            serial primary key,
  name          text not null,
  paid          boolean not null,
  days_per_year numeric not null               -- 0 means no fixed allowance
);

-- DUMMY ALLOWANCES. The school sets its own leave types and days.
insert into leave_type (name, paid, days_per_year) values
  ('Annual leave', true, 10), ('Sick leave', true, 30), ('Personal leave', true, 3), ('Unpaid leave', false, 0);

create table leave_request (
  id            serial primary key,
  entity_id     int not null references entity,
  staff_id      int not null references staff,
  leave_type_id int not null references leave_type,
  start_date    date not null,
  end_date      date not null,
  days          numeric not null,
  reason        text not null,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    text,
  decided_at    timestamp,
  created_at    timestamp not null
);

create table staff_attendance (
  staff_id  int not null references staff,
  work_date date not null,
  check_in  text,                               -- 'HH:MM'
  check_out text,
  status    text not null check (status in ('present', 'late', 'absent')),
  primary key (staff_id, work_date)
);

-- ------------------------------------------------------------------------ login
create table app_user (
  id            serial primary key,
  username      text unique not null,
  password_hash text not null,
  display_name  text not null,
  role          text not null check (role in ('owner', 'director', 'admin', 'finance', 'hr', 'teacher', 'instructor', 'parent')),
  entity_id     int references entity,          -- null: every entity (the owner)
  staff_id      int references staff,
  instructor_id int references instructor,
  family_id     int references family,
  active        boolean not null default true
);

create table session (
  token      text primary key,
  user_id    int not null references app_user,
  expires_at timestamp not null
);

-- ------------------------------------------------------- fuller family and child
alter table family add column address text;
alter table guardian add column email text;
alter table guardian add column occupation text;
alter table guardian add column nationality text;

alter table child add column nickname text;
alter table child add column gender text;
alter table child add column nationality text;
alter table child add column id_number text;        -- national ID or passport
alter table child add column blood_type text;
alter table child add column previous_school text;
alter table child add column exit_date date;
alter table child add column exit_reason text;
alter table child add column exit_destination text;

create table emergency_contact (
  id                serial primary key,
  entity_id         int not null references entity,
  child_id          int not null references child,
  name              text not null,
  relationship      text not null,
  phone             text not null,
  authorised_pickup boolean not null default false
);

alter table application add column details jsonb;   -- the extra registration answers, copied to the tables on acceptance

-- ---------------------------------------------------------------------- letters
create table letter (
  id              serial primary key,
  entity_id       int not null references entity,
  child_id        int not null references child,
  number          text unique not null,
  kind            text not null,
  addressed_to    text not null,
  purpose         text not null,
  title           text not null,
  body            text not null,                -- the wording as issued; never changed afterwards
  signatory_name  text not null,
  signatory_title text not null,
  issued_on       date not null,
  issued_by       text not null
);

-- ------------------------------------------------------------- daily attendance
create table student_attendance (
  child_id  int not null references child,
  att_date  date not null,
  entity_id int not null references entity,
  class_id  int not null references class,
  status    text not null check (status in ('present', 'late', 'absent', 'leave')),
  note      text,
  primary key (child_id, att_date)
);

create table roll_call (
  class_id     int not null references class,
  att_date     date not null,
  submitted_by text not null,
  submitted_at timestamp not null,
  primary key (class_id, att_date)
);

-- ------------------------------------------------------------------------ stock
create table stock_item (
  id            serial primary key,
  entity_id     int not null references entity,
  sku           text not null,
  name          text not null,
  category      text not null check (category in ('uniform', 'book', 'other')),
  size          text,
  price         bigint not null,
  reorder_level int not null default 0,
  unique (entity_id, sku)
);

create table stock_movement (
  id         serial primary key,
  entity_id  int not null references entity,
  item_id    int not null references stock_item,
  qty        int not null,                      -- positive in, negative out
  kind       text not null check (kind in ('receive', 'sale', 'adjust')),
  invoice_id int references invoice,
  note       text,
  moved_at   timestamp not null,
  moved_by   text not null
);

-- Shop sales go through the same invoices as tuition and clubs.
alter table invoice drop constraint invoice_kind_check;
alter table invoice add constraint invoice_kind_check check (kind in ('term', 'club', 'shop'));
alter table invoice_line drop constraint invoice_line_kind_check;
alter table invoice_line add constraint invoice_line_kind_check check (kind in ('fee', 'subsidy', 'club', 'shop'));
