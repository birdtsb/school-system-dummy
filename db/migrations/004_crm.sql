-- CRM: prospective families, their questionnaire answers, and the trail to registration.

create table lead (
  id                 serial primary key,
  entity_id          int not null references entity,
  reference          text unique not null,
  created_at         timestamp not null,
  source             text not null,
  stage              text not null default 'new'
                     check (stage in ('new', 'contacted', 'visit_booked', 'visited', 'applied', 'enrolled', 'lost')),
  owner              text not null,
  guardian_name      text not null,
  guardian_phone     text not null,
  relationship       text not null,
  child_name         text not null,
  child_dob          date not null,
  thai_national      boolean not null default true,
  intended_start     date not null,
  sibling_child_code text,
  decision_by        date,
  visit_date         date,
  next_follow_up     date,
  lost_reason        text,
  lost_to_school     text,
  notes              text,
  application_id     int references application
);

-- Questionnaire, part 1: what matters most to the family, ranked 1 to 3.
create table lead_priority (
  lead_id int not null references lead,
  rank    int not null check (rank between 1 and 3),
  code    text not null,
  primary key (lead_id, rank)
);

-- Questionnaire, part 2: other schools the family has attended, applied to or is considering.
create table lead_school (
  id          serial primary key,
  lead_id     int not null references lead,
  school_name text not null,
  status      text not null check (status in ('considering', 'applied', 'attending', 'attended'))
);

create table lead_activity (
  id      serial primary key,
  lead_id int not null references lead,
  at      timestamp not null,
  kind    text not null,
  detail  text not null
);

alter table application add column lead_id int references lead;
