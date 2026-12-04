-- Registration: parent application, guardian, consent, placement decision.

create table guardian (
  id           serial primary key,
  entity_id    int not null references entity,
  family_id    int not null references family,
  name         text not null,
  phone        text not null,
  relationship text not null
);

create table consent (
  id        serial primary key,
  entity_id int not null references entity,
  family_id int not null references family,
  purpose   text not null check (purpose in ('general', 'medical')),
  version   text not null,
  given_by  text not null,
  given_at  timestamp not null
);

alter table child add column medical_notes text;

create table application (
  id                 serial primary key,
  entity_id          int not null references entity,
  reference          text unique not null,
  submitted_at       timestamp not null,
  status             text not null default 'submitted'
                     check (status in ('submitted', 'waitlisted', 'accepted', 'declined')),
  guardian_name      text not null,
  guardian_phone     text not null,
  relationship       text not null,
  child_name         text not null,
  child_dob          date not null,
  thai_national      boolean not null,
  requested_start    date not null,
  sibling_child_code text,
  medical_notes      text,
  consent_general    boolean not null,
  consent_medical    boolean not null,
  proposed_level_id  int references level,
  decided_at         timestamp,
  family_id          int references family,
  child_id           int references child,
  class_id           int references class
);

create table application_option (
  application_id int not null references application,
  fee_item_id    int not null references fee_item,
  primary key (application_id, fee_item_id)
);
