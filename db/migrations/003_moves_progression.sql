-- Class moves with history, and year-end progression.

alter table enrolment add column year_id int references academic_year;
update enrolment e set year_id = cl.year_id from class cl where cl.id = e.class_id;
alter table enrolment alter column year_id set not null;
alter table enrolment add column end_date date;
alter table enrolment add column reason text;

-- A child has at most one active enrolment in any academic year. A move closes one and opens another.
create unique index enrolment_one_active_per_year on enrolment (child_id, year_id) where status = 'active';

-- One row per child per year: the latest class, and the date the child first joined that year.
-- Billing prorates from joined_date, so a class move never changes what a family owes for the term.
create view child_year as
select distinct on (e.child_id, e.year_id)
       e.child_id, e.entity_id, e.year_id, e.id as enrolment_id, e.class_id, cl.level_id, cl.name as class_name, e.status,
       min(e.start_date) over (partition by e.child_id, e.year_id) as joined_date
  from enrolment e
  join class cl on cl.id = e.class_id
 order by e.child_id, e.year_id, e.start_date desc, e.id desc;

create table progression_decision (
  id           serial primary key,
  entity_id    int not null references entity,
  child_id     int not null references child,
  from_year_id int not null references academic_year,
  to_year_id   int not null references academic_year,
  action       text not null check (action in ('promote', 'repeat', 'graduate', 'leave')),
  to_class_id  int references class,
  decided_at   timestamp not null,
  unique (child_id, from_year_id)
);
