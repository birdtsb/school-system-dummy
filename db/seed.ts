// Invented data only. No real school, family, child, price or bank detail appears here.

import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '../lib/password';

function mulberry32(seedValue: number) {
  let a = seedValue;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Anan', 'Benja', 'Chai', 'Dao', 'Ekk', 'Fah', 'Gun', 'Hom', 'Ing', 'Jai', 'Kaew', 'Lin', 'Mali', 'Nam', 'Ohm',
  'Ploy', 'Pim', 'Rin', 'Som', 'Tan', 'Ton', 'Uma', 'Win', 'Yada', 'Praew', 'Beam', 'Mint', 'Nine', 'Pun', 'Sky'];
const LAST = ['Srisuk', 'Thongdee', 'Jaidee', 'Boonmee', 'Rattanakul', 'Wongsa', 'Kittipong', 'Suwan', 'Phromma',
  'Charoen', 'Intharat', 'Maneerat', 'Somboon', 'Pradit', 'Nakpan', 'Saelim', 'Chaiyo', 'Duangdee'];

const baht = (n: number) => n * 100;

export async function seed(db: PGlite): Promise<void> {
  const rnd = mulberry32(20261201);
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];

  await db.query("insert into app_setting values ('demo_today', '2027-04-05'), ('next_batch', '1')");

  await db.exec(`
    insert into entity (code, name_en, name_th, tax_id, biller_id, bank_account) values
      ('A', 'Dummy School A Co., Ltd.', 'บริษัท โรงเรียนตัวอย่าง เอ จำกัด', '0105500000011', '010550000001100', '111-0-11111-1'),
      ('B', 'Dummy School B Co., Ltd.', 'บริษัท โรงเรียนตัวอย่าง บี จำกัด', '0105500000029', '010550000002900', '222-0-22222-2');
    insert into academic_year (name) values ('AY2027');
    insert into term (year_id, seq, name, start_date, end_date, teaching_weeks, due_date) values
      (1, 1, 'Term 1', '2027-05-17', '2027-10-08', 20, '2027-05-03'),
      (1, 2, 'Term 2', '2027-11-01', '2028-03-17', 19, '2027-10-18');
    insert into level (code, name, sort) values ('N', 'Nursery', 1), ('K1', 'K1', 2), ('K2', 'K2', 3), ('K3', 'K3', 4);
    insert into fee_item (code, name, type, proratable, declared_category) values
      ('TUITION',   'Tuition',            'per_term', true,  'tuition'),
      ('MEALS',     'Meals and snacks',   'per_term', true,  'other'),
      ('MATERIALS', 'Learning materials', 'per_term', false, 'other'),
      ('ADMISSION', 'Admission fee',      'one_off',  false, 'other'),
      ('BUS',       'School bus',         'optional', true,  'other'),
      ('SWIM',      'Swimming programme', 'optional', false, 'other');
    insert into document_sequence (entity_id, doc_type) values (1, 'invoice'), (1, 'receipt'), (2, 'invoice'), (2, 'receipt');
  `);

  // Prices per entity and level (dummy amounts, THB per term).
  const tuition: Record<number, number[]> = { 1: [42000, 45000, 45000, 46000], 2: [36000, 39000, 39000, 40000] };
  const flat: Record<string, number[]> = { MEALS: [9000, 7500], MATERIALS: [3500, 3000], ADMISSION: [15000, 12000], BUS: [8000, 6500], SWIM: [4500, 4000] };
  for (const entityId of [1, 2]) {
    for (let levelId = 1; levelId <= 4; levelId++) {
      await db.query('insert into price_list (entity_id, year_id, level_id, fee_item_id, amount) values ($1, 1, $2, 1, $3)',
        [entityId, levelId, baht(tuition[entityId][levelId - 1])]);
      let itemId = 2;
      for (const code of ['MEALS', 'MATERIALS', 'ADMISSION', 'BUS', 'SWIM']) {
        await db.query('insert into price_list (entity_id, year_id, level_id, fee_item_id, amount) values ($1, 1, $2, $3, $4)',
          [entityId, levelId, itemId++, baht(flat[code][entityId - 1])]);
      }
      await db.query('insert into subsidy_rate values ($1, 1, $2, $3)', [entityId, levelId, baht(7500)]);
    }
  }

  // Classes: School A has two classes per level, School B one.
  const classIds: Record<string, number[]> = {};
  for (const entityId of [1, 2]) {
    for (let levelId = 1; levelId <= 4; levelId++) {
      const rooms = entityId === 1 ? ['1', '2'] : ['1'];
      for (const room of rooms) {
        const levelCode = ['N', 'K1', 'K2', 'K3'][levelId - 1];
        const r = await db.query<{ id: number }>(
          'insert into class (entity_id, year_id, level_id, name, capacity) values ($1, 1, $2, $3, $4) returning id',
          [entityId, levelId, `${levelCode}/${room}`, levelId === 1 ? 15 : 20]);
        (classIds[`${entityId}-${levelId}`] ??= []).push(r.rows[0].id);
      }
    }
  }

  // Families and children.
  const target: Record<number, number> = { 1: 96, 2: 52 };
  for (const entityId of [1, 2]) {
    const ecode = entityId === 1 ? 'A' : 'B';
    let childSeq = 0;
    let familySeq = 0;
    const perClass: Record<number, number> = {};
    while (childSeq < target[entityId]) {
      familySeq++;
      const surname = pick(LAST);
      const fam = await db.query<{ id: number }>(
        'insert into family (entity_id, code, name) values ($1, $2, $3) returning id',
        [entityId, `F-${ecode}-${String(familySeq).padStart(3, '0')}`, `${surname} family`]);
      const kids = rnd() < 0.22 ? 2 : 1;
      for (let k = 1; k <= kids && childSeq < target[entityId]; k++) {
        childSeq++;
        // Pick a level, then its emptiest class; move on if that class is already nearly full.
        let levelId = 1 + Math.floor(rnd() * 4);
        let classId = 0;
        for (let attempt = 0; attempt < 4; attempt++) {
          const rooms = classIds[`${entityId}-${levelId}`];
          classId = rooms.reduce((best, c) => ((perClass[c] ?? 0) < (perClass[best] ?? 0) ? c : best), rooms[0]);
          if ((perClass[classId] ?? 0) < (levelId === 1 ? 14 : 19)) break;
          levelId = (levelId % 4) + 1;
        }
        perClass[classId] = (perClass[classId] ?? 0) + 1;
        const isNew = levelId === 1 || rnd() < 0.12;
        const lateStart = isNew && rnd() < 0.3;
        const startDate = lateStart ? `2027-06-${String(7 + Math.floor(rnd() * 3) * 7).padStart(2, '0')}` : '2027-05-17';
        const birthYear = 2025 - levelId; // born June to December, so age on the cut-off matches the level
        const child = await db.query<{ id: number }>(
          `insert into child (entity_id, family_id, code, name, dob, subsidy_eligible, is_new, sibling_rank)
           values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
          [entityId, fam.rows[0].id, `${entityId}${String(childSeq).padStart(4, '0')}`, `${pick(FIRST)} ${surname}`,
            `${birthYear}-${String(6 + Math.floor(rnd() * 7)).padStart(2, '0')}-15`, rnd() < 0.85, isNew, k]);
        await db.query('insert into enrolment (entity_id, child_id, class_id, start_date, year_id) values ($1, $2, $3, $4, 1)',
          [entityId, child.rows[0].id, classId, startDate]);
        if (rnd() < 0.3) await db.query('insert into fee_assignment values ($1, 5)', [child.rows[0].id]);
        if (rnd() < 0.2) await db.query('insert into fee_assignment values ($1, 6)', [child.rows[0].id]);
      }
    }
  }

  // Three applications waiting in the queue, so the registration flow has something to show.
  const sibling = await db.query<{ code: string }>("select code from child where entity_id = 1 and sibling_rank = 1 order by id limit 1");
  await db.query(
    `insert into application (entity_id, reference, submitted_at, guardian_name, guardian_phone, relationship, child_name, child_dob,
                              thai_national, requested_start, sibling_child_code, medical_notes, consent_general, consent_medical, proposed_level_id)
     values (1, 'A-APP-27-0001', '2027-04-02 10:15:00', 'Dara Example', '080-000-0001', 'Mother', 'Nok Example', '2023-08-20', true, '2027-05-17', null, null, true, false, 2),
            (1, 'A-APP-27-0002', '2027-04-03 14:40:00', 'Somsak Sample', '080-000-0002', 'Father', 'Tee Sample', '2024-07-02', true, '2027-06-14', $1, 'Peanut allergy', true, true, 1),
            (2, 'B-APP-27-0001', '2027-04-04 09:05:00', 'Kanya Placeholder', '080-000-0003', 'Mother', 'Fai Placeholder', '2022-10-11', false, '2027-05-17', null, null, true, false, 3)`,
    [sibling.rows[0].code]);
  await db.exec(`
    insert into application_option values (2, 5);
    insert into document_sequence (entity_id, doc_type, next_no) values (1, 'application', 3), (2, 'application', 2);
  `);

  // CRM: prospective families with questionnaire answers. Competitor names are invented.
  const sources = ['Walk-in', 'Website form', 'LINE', 'Referral', 'Open house', 'Social media'];
  const priorityCodes = ['english', 'play', 'class_size', 'teachers', 'location', 'fees', 'facilities', 'hours', 'pathway', 'community'];
  const weights = [5, 4, 2, 4, 3, 4, 2, 2, 3, 1]; // how often each priority is picked
  const rivals = ['Maple Tree Kindergarten', 'Sunrise Bilingual School', 'Little Lotus Nursery', 'Greenfield Academy', 'Rainbow Bridge Preschool'];
  const stagePlan: Record<number, string[]> = {
    1: ['new', 'new', 'new', 'contacted', 'contacted', 'contacted', 'visit_booked', 'visit_booked', 'visited', 'visited', 'visited', 'lost', 'lost', 'lost', 'lost'],
    2: ['new', 'new', 'contacted', 'visit_booked', 'visited', 'lost', 'lost'],
  };
  const lostReasons = ['Chose another school', 'Chose another school', 'Fees', 'Location', 'Not ready yet'];
  const weighted = () => {
    let r = rnd() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return priorityCodes[i]; }
    return priorityCodes[0];
  };
  const dayIn = (from: string, span: number) => {
    const d = new Date(from + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + Math.floor(rnd() * span));
    return d.toISOString().slice(0, 10);
  };

  for (const entityId of [1, 2]) {
    const ecode = entityId === 1 ? 'A' : 'B';
    let seq = 0;
    for (const stage of stagePlan[entityId]) {
      seq++;
      const surname = pick(LAST);
      const created = dayIn('2027-02-01', 60);
      const nextYear = rnd() < 0.25;
      const lead = await db.query<{ id: number }>(
        `insert into lead (entity_id, reference, created_at, source, stage, owner, guardian_name, guardian_phone, relationship, child_name, child_dob,
                           thai_national, intended_start, decision_by, visit_date, next_follow_up, lost_reason, notes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning id`,
        [entityId, `${ecode}-LEAD-${String(seq).padStart(4, '0')}`, `${created} 10:00:00`, pick(sources), stage, pick(['Kru Ann', 'Kru Bee']),
          `${pick(FIRST)} ${surname}`, `08${Math.floor(10000000 + rnd() * 89999999)}`, pick(['Mother', 'Father', 'Mother', 'Grandparent']),
          `${pick(FIRST)} ${surname}`, `${(nextYear ? 2025 : 2024) - Math.floor(rnd() * 3)}-${String(6 + Math.floor(rnd() * 7)).padStart(2, '0')}-10`,
          rnd() < 0.85, nextYear ? '2028-05-15' : '2027-05-17', rnd() < 0.6 ? dayIn('2027-04-10', 30) : null,
          ['visit_booked', 'visited'].includes(stage) ? dayIn(stage === 'visited' ? '2027-03-10' : '2027-04-07', 12) : null,
          ['new', 'contacted', 'visited'].includes(stage) ? dayIn('2027-03-30', 14) : null,
          stage === 'lost' ? pick(lostReasons) : null, null]);
      const id = lead.rows[0].id;
      const chosen: string[] = [];
      while (chosen.length < 3) { const c = weighted(); if (!chosen.includes(c)) chosen.push(c); }
      if (stage !== 'new' || rnd() < 0.5) {
        for (let r = 0; r < 3; r++) await db.query('insert into lead_priority values ($1, $2, $3)', [id, r + 1, chosen[r]]);
        const others = [pick(rivals), pick(rivals)].filter((v, i, a) => a.indexOf(v) === i).slice(0, rnd() < 0.5 ? 1 : 2);
        for (const name of others) {
          await db.query('insert into lead_school (lead_id, school_name, status) values ($1, $2, $3)', [id, name, pick(['considering', 'considering', 'applied', 'attending'])]);
        }
        if (stage === 'lost') {
          const reason = (await db.query<{ lost_reason: string }>('select lost_reason from lead where id = $1', [id])).rows[0].lost_reason;
          if (reason === 'Chose another school') await db.query('update lead set lost_to_school = $2 where id = $1', [id, others[0]]);
        }
      }
      await db.query("insert into lead_activity (lead_id, at, kind, detail) values ($1, $2, 'created', 'Enquiry recorded')", [id, `${created} 10:00:00`]);
    }
    await db.query("insert into document_sequence (entity_id, doc_type, next_no) values ($1, 'lead', $2)", [entityId, seq + 1]);
  }

  // After-school clubs for Term 1: instructors, clubs, time slots, dated sessions and sign-ups.
  const term1 = (await db.query<{ id: number; start_date: string; end_date: string }>('select id, start_date, end_date from term where year_id = 1 and seq = 1')).rows[0];
  const datesFor = (weekday: number) => {
    const out: string[] = [];
    const d = new Date(term1.start_date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
    while (d.toISOString().slice(0, 10) <= term1.end_date) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 7); }
    return out;
  };
  // name, kind, pay per session (THB)
  const instructorPlan: Record<number, [string, string, number][]> = {
    1: [['Coach Arthit', 'external', 800], ['Ms Hana', 'external', 900], ['Kru Ploy', 'staff', 400], ['Kru Ton', 'staff', 400]],
    2: [['Coach Wit', 'external', 700], ['Kru Fern', 'staff', 350]],
  };
  // club, min level, max level, then slots: [weekday, start, end, room, instructor index, capacity, fee per term (THB)]
  const clubPlan: Record<number, [string, number, number, [number, string, string, string, number, number, number][]][]> = {
    1: [
      ['Football', 2, 4, [[1, '15:30', '16:30', 'Field', 0, 12, 4500], [3, '15:30', '16:30', 'Field', 0, 12, 4500]]],
      ['Art', 1, 4, [[2, '15:30', '16:30', 'Art room', 1, 10, 4800], [4, '15:30', '16:30', 'Art room', 1, 10, 4800]]],
      ['Phonics', 3, 4, [[1, '15:30', '16:15', 'Room K3/1', 2, 8, 5200]]],
      ['Little Chefs', 2, 4, [[5, '15:30', '16:30', 'Kitchen', 3, 8, 5500]]],
    ],
    2: [
      ['Football', 2, 4, [[2, '15:30', '16:30', 'Field', 0, 10, 3800]]],
      ['Art', 1, 4, [[4, '15:30', '16:30', 'Art room', 1, 8, 4000]]],
    ],
  };
  for (const entityId of [1, 2]) {
    const instructorIds: number[] = [];
    for (const [name, kind, rate] of instructorPlan[entityId]) {
      instructorIds.push((await db.query<{ id: number }>(
        'insert into instructor (entity_id, name, kind, phone, rate_per_session) values ($1, $2, $3, $4, $5) returning id',
        [entityId, name, kind, `08${Math.floor(10000000 + rnd() * 89999999)}`, baht(rate)])).rows[0].id);
    }
    const kids = (await db.query<{ id: number; sort: number }>(
      `select c.id, l.sort from child c join child_year cy on cy.child_id = c.id and cy.year_id = 1 join level l on l.id = cy.level_id
        where c.entity_id = $1 order by c.id`, [entityId])).rows;
    const busy = new Map<number, Set<number>>(); // child -> weekdays already taken
    for (const [clubName, minLevel, maxLevel, slots] of clubPlan[entityId]) {
      const clubId = (await db.query<{ id: number }>(
        'insert into club (entity_id, name, min_level, max_level) values ($1, $2, $3, $4) returning id', [entityId, clubName, minLevel, maxLevel])).rows[0].id;
      for (const [weekday, start, end, room, inst, capacity, fee] of slots) {
        const slotId = (await db.query<{ id: number }>(
          `insert into club_slot (entity_id, club_id, term_id, weekday, start_time, end_time, room, instructor_id, capacity, fee_per_term)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
          [entityId, clubId, term1.id, weekday, start, end, room, instructorIds[inst], capacity, baht(fee)])).rows[0].id;
        for (const date of datesFor(weekday)) {
          await db.query('insert into club_session (entity_id, slot_id, session_date, instructor_id) values ($1, $2, $3, $4)', [entityId, slotId, date, instructorIds[inst]]);
        }
        // Sign-ups: the first slot of Football and of Art is oversubscribed, so it has a waitlist.
        const popular = slots[0][0] === weekday && (clubName === 'Football' || clubName === 'Art') && entityId === 1;
        const want = popular ? capacity + 2 : Math.max(2, capacity - 2 - Math.floor(rnd() * 3));
        const eligible = kids.filter((k) => k.sort >= minLevel && k.sort <= maxLevel && !busy.get(k.id)?.has(weekday));
        let placed = 0;
        for (let n = 0; n < want && eligible.length; n++) {
          const k = eligible.splice(Math.floor(rnd() * eligible.length), 1)[0];
          const status = placed < capacity ? 'enrolled' : 'waitlisted';
          await db.query(
            `insert into club_enrolment (entity_id, child_id, slot_id, status, start_date, billed_from, created_at) values ($1, $2, $3, $4, $5, $5, $6)`,
            [entityId, k.id, slotId, status, term1.start_date, `2027-04-0${1 + (n % 4)} 1${n % 10}:00:00`]);
          if (status === 'enrolled') { placed++; (busy.get(k.id) ?? busy.set(k.id, new Set()).get(k.id)!).add(weekday); }
        }
      }
    }
  }

  // The levels each club accepts, as a list (migration 008 fills this for databases that already had clubs).
  await db.exec('update club c set level_ids = array(select l.id from level l where l.sort between c.min_level and c.max_level order by l.sort) where level_ids is null');

  // ---------------------------------------------------------------- staff and HR
  // name, position, kind, monthly salary (THB). Teachers are listed in class order.
  const staffPlan: Record<number, [string, string, string, number][]> = {
    1: [['Khun Siri', 'School director', 'admin', 65000], ['Khun Mai', 'School administrator', 'admin', 28000],
      ['Khun Fon', 'Finance officer', 'admin', 30000], ['Khun Hom', 'HR and payroll officer', 'admin', 28000],
      ['Kru Nok', 'Homeroom teacher', 'teacher', 24000], ['Kru Aom', 'Homeroom teacher', 'teacher', 23000],
      ['Kru Bow', 'Homeroom teacher', 'teacher', 25000], ['Kru Jane', 'Homeroom teacher', 'teacher', 26000],
      ['Kru Ton', 'Homeroom teacher', 'teacher', 27000], ['Kru Mook', 'Homeroom teacher', 'teacher', 24500],
      ['Kru Ploy', 'Homeroom teacher', 'teacher', 28000], ['Kru Gift', 'Homeroom teacher', 'teacher', 25500],
      ['Pa Lek', 'Caretaker', 'support', 14000], ['Khun Daeng', 'Kitchen staff', 'support', 15000]],
    2: [['Khun Wan', 'School director', 'admin', 55000], ['Khun Pim', 'School administrator', 'admin', 26000],
      ['Kru Fern', 'Homeroom teacher', 'teacher', 23000], ['Kru May', 'Homeroom teacher', 'teacher', 22500],
      ['Kru Ice', 'Homeroom teacher', 'teacher', 24000], ['Kru Pat', 'Homeroom teacher', 'teacher', 25000],
      ['Pa Noi', 'Caretaker', 'support', 13500]],
  };
  const staffId: Record<string, number> = {};
  for (const entityId of [1, 2]) {
    const ecode = entityId === 1 ? 'A' : 'B';
    const rooms = (await db.query<{ id: number }>('select id from class where entity_id = $1 and year_id = 1 order by id', [entityId])).rows;
    let teacherNo = 0;
    let n = 0;
    for (const [name, position, kind, salary] of staffPlan[entityId]) {
      n++;
      const id = (await db.query<{ id: number }>(
        `insert into staff (entity_id, code, name, position, kind, start_date, base_salary, contribution_scheme, phone, email)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [entityId, `${ecode}-S${String(n).padStart(2, '0')}`, name, position, kind, `${2019 + Math.floor(rnd() * 7)}-05-01`, baht(salary),
          kind === 'teacher' || position === 'School director' ? "Teachers' welfare fund" : 'Social security',
          `08${Math.floor(10000000 + rnd() * 89999999)}`, `${name.toLowerCase().replace(/[^a-z]/g, '')}@example.com`])).rows[0].id;
      staffId[name] = id;
      if (kind === 'teacher') {
        const room = rooms[teacherNo++].id;
        await db.query('update class set homeroom_staff_id = $1 where id = $2', [id, room]);
        await db.query("insert into staff_assignment (entity_id, staff_id, class_id, role) values ($1, $2, $3, 'homeroom')", [entityId, id, room]);
      }
      await db.query('update instructor set staff_id = $1 where entity_id = $2 and name = $3 and kind = $4', [id, entityId, name, 'staff']);
    }
  }
  const leave = async (entityId: number, who: string, type: number, from: string, to: string, days: number, reason: string, status: string) =>
    db.query(
      `insert into leave_request (entity_id, staff_id, leave_type_id, start_date, end_date, days, reason, status, decided_by, decided_at, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '2027-03-29 09:00:00')`,
      [entityId, staffId[who], type, from, to, days, reason, status, status === 'pending' ? null : 'Khun Siri', status === 'pending' ? null : '2027-03-30 10:00:00']);
  await leave(1, 'Kru Aom', 1, '2027-04-08', '2027-04-09', 2, 'Family trip', 'pending');
  await leave(1, 'Kru Bow', 2, '2027-04-06', '2027-04-06', 1, 'Hospital appointment', 'pending');
  await leave(1, 'Khun Mai', 1, '2027-04-01', '2027-04-02', 2, 'Songkran travel', 'approved');
  await leave(1, 'Pa Lek', 4, '2027-04-19', '2027-04-21', 3, 'Family matter upcountry', 'approved');
  await leave(2, 'Kru May', 3, '2027-04-07', '2027-04-07', 1, 'Bank errand', 'pending');

  // ------------------------------------------------- fuller family and child data
  const jobs = ['Engineer', 'Nurse', 'Shop owner', 'Accountant', 'Civil servant', 'Sales manager', 'Designer', 'Doctor', 'Teacher', 'Programmer'];
  const nick = ['Nong Mai', 'Nong Fah', 'Nong Tee', 'Nong Bam', 'Nong Pun', 'Nong Dao', 'Nong Kao', 'Nong Jom', 'Nong Fai', 'Nong Tonkla'];
  const families = (await db.query<{ id: number; entity_id: number; name: string }>('select id, entity_id, name from family order by id')).rows;
  for (const f of families) {
    const surname = f.name.replace(' family', '');
    await db.query('update family set address = $2 where id = $1',
      [f.id, `${10 + Math.floor(rnd() * 190)}/${1 + Math.floor(rnd() * 40)} Soi Example ${1 + Math.floor(rnd() * 60)}, Bangkok 10${100 + Math.floor(rnd() * 800)}`]);
    for (const rel of ['Mother', 'Father']) {
      await db.query(
        `insert into guardian (entity_id, family_id, name, phone, relationship, email, occupation, nationality) values ($1, $2, $3, $4, $5, $6, $7, 'Thai')`,
        [f.entity_id, f.id, `${pick(FIRST)} ${surname}`, `08${Math.floor(10000000 + rnd() * 89999999)}`, rel, `${rel.toLowerCase()}.${surname.toLowerCase()}${f.id}@example.com`, pick(jobs)]);
    }
  }
  const allKids = (await db.query<{ id: number; entity_id: number; subsidy_eligible: boolean; name: string }>('select id, entity_id, subsidy_eligible, name from child order by id')).rows;
  for (const k of allKids) {
    const thai = k.subsidy_eligible;
    await db.query(
      'update child set nickname = $2, gender = $3, nationality = $4, id_number = $5, blood_type = $6 where id = $1',
      [k.id, pick(nick), rnd() < 0.5 ? 'Female' : 'Male', thai ? 'Thai' : pick(['Japanese', 'British', 'Chinese', 'Korean']),
        thai ? `1${Math.floor(100000000000 + rnd() * 899999999999)}` : `P${Math.floor(1000000 + rnd() * 8999999)}`, pick(['A', 'B', 'O', 'AB'])]);
    await db.query(
      'insert into emergency_contact (entity_id, child_id, name, relationship, phone, authorised_pickup) values ($1, $2, $3, $4, $5, true)',
      [k.entity_id, k.id, `${pick(FIRST)} ${k.name.split(' ').slice(-1)[0]}`, pick(['Grandmother', 'Grandfather', 'Aunt', 'Uncle']), `08${Math.floor(10000000 + rnd() * 89999999)}`]);
  }

  // ------------------------------------------------------------------------ stock
  const shop: [string, string, string, string | null, number][] = [
    ['UNI-POLO', 'Polo shirt', 'uniform', 'S,M,L', 350], ['UNI-SHORT', 'Shorts or skirt', 'uniform', 'S,M,L', 320],
    ['UNI-PE', 'PE set', 'uniform', 'S,M,L', 450], ['UNI-HAT', 'Sun hat', 'uniform', null, 180],
    ['BK-PHON', 'Phonics workbook', 'book', 'K1,K2,K3', 220], ['BK-COMM', 'Communication book', 'book', null, 90],
    ['OT-BAG', 'School bag', 'other', null, 590],
  ];
  for (const entityId of [1, 2]) {
    for (const [sku, name, category, sizes, price] of shop) {
      for (const size of sizes ? sizes.split(',') : [null]) {
        const item = (await db.query<{ id: number }>(
          'insert into stock_item (entity_id, sku, name, category, size, price, reorder_level) values ($1, $2, $3, $4, $5, $6, 10) returning id',
          [entityId, size ? `${sku}-${size}` : sku, name, category, size, baht(price)])).rows[0].id;
        await db.query(
          "insert into stock_movement (entity_id, item_id, qty, kind, note, moved_at, moved_by) values ($1, $2, $3, 'receive', 'Opening stock', '2027-03-15 09:00:00', 'Opening stock')",
          [entityId, item, 6 + Math.floor(rnd() * 34)]);
      }
    }
  }

  // ----------------------------------------------------------------------- logins
  // DUMMY ACCOUNTS. One shared password, shown on the login page. Never do this for real.
  const pw = hashPassword('demo1234');
  const fam = (await db.query<{ id: number }>("select id from family where code = 'F-A-001'")).rows[0].id;
  const coach = (await db.query<{ id: number }>("select id from instructor where entity_id = 1 and name = 'Coach Arthit'")).rows[0].id;
  const users: [string, string, string, number | null, number | null, number | null, number | null][] = [
    ['owner', 'Owner', 'owner', null, null, null, null],
    ['director.a', 'Khun Siri', 'director', 1, staffId['Khun Siri'], null, null],
    ['admin.a', 'Khun Mai', 'admin', 1, staffId['Khun Mai'], null, null],
    ['finance.a', 'Khun Fon', 'finance', 1, staffId['Khun Fon'], null, null],
    ['hr.a', 'Khun Hom', 'hr', 1, staffId['Khun Hom'], null, null],
    ['teacher.a', 'Kru Ploy', 'teacher', 1, staffId['Kru Ploy'], null, null],
    ['coach', 'Coach Arthit', 'instructor', 1, null, coach, null],
    ['parent', 'Wongsa family parent', 'parent', 1, null, null, fam],
    ['director.b', 'Khun Wan', 'director', 2, staffId['Khun Wan'], null, null],
    ['admin.b', 'Khun Pim', 'admin', 2, staffId['Khun Pim'], null, null],
    ['teacher.b', 'Kru Fern', 'teacher', 2, staffId['Kru Fern'], null, null],
  ];
  for (const [username, name, role, entityId, sId, iId, fId] of users) {
    await db.query(
      'insert into app_user (username, password_hash, display_name, role, entity_id, staff_id, instructor_id, family_id) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [username, pw, name, role, entityId, sId, iId, fId]);
  }

  // ------------------------------------------------------------------- calendar
  // title, detail, first day, last day, time, kind, audience, level code, class name, closes the school
  const events: [string, string | null, string, string, string | null, string, string, string | null, string | null, boolean][] = [
    ['Parent orientation', 'Meet the teachers and see the classrooms', '2027-05-14', '2027-05-14', '09:00', 'meeting', 'school', null, null, false],
    ["Queen's Birthday", null, '2027-06-03', '2027-06-03', null, 'holiday', 'school', null, null, true],
    ['Class photo day', 'Full uniform please', '2027-06-11', '2027-06-11', '09:30', 'event', 'class', null, 'N/1', false],
    ['Field trip to the zoo', 'Bus leaves at 08:30. Packed lunch provided', '2027-06-18', '2027-06-18', '08:30', 'event', 'level', 'K3', null, false],
    ['Staff training day', 'No classes. Staff meet in the hall', '2027-07-16', '2027-07-16', null, 'holiday', 'school', null, null, true],
    ['Training: first aid refresher', 'Hall, all teaching staff', '2027-07-16', '2027-07-16', '09:00', 'meeting', 'staff', null, null, false],
    ["King's Birthday", null, '2027-07-28', '2027-07-28', null, 'holiday', 'school', null, null, true],
    ["Mother's Day celebration", 'Mothers are invited to the morning assembly', '2027-08-11', '2027-08-11', '08:30', 'event', 'school', null, null, false],
    ["Mother's Day", null, '2027-08-12', '2027-08-12', null, 'holiday', 'school', null, null, true],
    ['Parent-teacher meetings', 'Book a slot with your homeroom teacher', '2027-09-10', '2027-09-10', '13:00', 'meeting', 'school', null, null, false],
    ['Term reports due from teachers', null, '2027-09-24', '2027-09-24', null, 'deadline', 'staff', null, null, false],
  ];
  for (const entityId of [1, 2]) {
    for (const [title, detail, start, end, time, kind, audience, levelCode, className, closes] of events) {
      await db.query(
        `insert into calendar_event (entity_id, title, detail, start_date, end_date, start_time, kind, audience, level_id, class_id, closes_school, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, (select id from level where code = $9),
                 (select id from class where entity_id = $1 and year_id = 1 and name = $10), $11, 'School office')`,
        [entityId, title, detail, start, end, time, kind, audience, levelCode, className, closes]);
    }
  }
  await db.exec(`
    update club_session cs set status = 'cancelled', note = 'School closed: ' || e.title
      from calendar_event e
     where e.entity_id = cs.entity_id and e.closes_school and e.audience = 'school' and cs.session_date between e.start_date and e.end_date;
  `);

  // ---------------------------------------------------------------------- roster
  for (const entityId of [1, 2]) {
    const teachers = (await db.query<{ id: number; name: string }>("select id, name from staff where entity_id = $1 and kind = 'teacher' order by id", [entityId])).rows;
    const helper = (await db.query<{ id: number }>("select id from staff where entity_id = $1 and kind = 'support' order by id limit 1", [entityId])).rows[0];
    await db.query(
      "insert into staff_assignment (entity_id, staff_id, class_id, role) select $1, $2, id, 'assistant' from class where entity_id = $1 and year_id = 1 order by id limit 1", [entityId, helper.id]);
    let n = 0;
    for (const [name, start, end] of [['Morning gate', '07:15', '08:00'], ['Lunch supervision', '11:30', '12:15'], ['Afternoon gate', '15:00', '15:45']]) {
      const duty = (await db.query<{ id: number }>(
        'insert into duty (entity_id, term_id, name, start_time, end_time) values ($1, $2, $3, $4, $5) returning id', [entityId, term1.id, name, start, end])).rows[0].id;
      for (let weekday = 1; weekday <= 5; weekday++) {
        // Kru Ploy on the Monday afternoon gate clashes with her Phonics club, to show the warning.
        const who = name === 'Afternoon gate' && weekday === 1 && staffId['Kru Ploy'] && entityId === 1 ? staffId['Kru Ploy'] : teachers[n++ % teachers.length].id;
        await db.query('insert into duty_assignment (duty_id, weekday, staff_id) values ($1, $2, $3)', [duty, weekday, who]);
      }
    }
  }

  // ------------------------------------------------- purchase requests, petty cash
  const uid = async (username: string) => (await db.query<{ id: number }>('select id from app_user where username = $1', [username])).rows[0].id;
  await db.exec(`
    insert into petty_cash_txn (entity_id, txn_date, kind, amount, category, description, recorded_by) values
      (1, '2027-04-01', 'float', 1000000, null, 'Opening float', 'Khun Fon'),
      (1, '2027-04-02', 'out', -38000, 'Office', 'Printer paper, two reams', 'Khun Fon'),
      (1, '2027-04-02', 'out', -65000, 'Kitchen', 'Fruit for the week', 'Khun Fon'),
      (1, '2027-04-05', 'out', -24000, 'Classroom supplies', 'Glue sticks and tape', 'Khun Fon'),
      (2, '2027-04-01', 'float', 800000, null, 'Opening float', 'Khun Pim');
  `);
  const pr = async (
    number: string, username: string, name: string, category: string, description: string, supplier: string | null, amount: number, needs: string, status: string,
  ) => {
    const approval = (await db.query<{ id: number }>(
      `insert into approval_request (entity_id, kind, title, amount, payload, reason, needs_role, requested_by_id, requested_by, requested_at, status, decided_by, decided_at)
       values (1, 'purchase_request', $1, $2, $3, $4, $5, $6, $7, '2027-04-02 10:00:00', $8, $9, $10) returning id`,
      [`${number}: ${description} (${category})`, baht(amount), JSON.stringify({ number }), supplier ? `Supplier: ${supplier}` : 'No supplier named', needs, await uid(username), name,
        status === 'pending' ? 'pending' : 'approved', status === 'pending' ? null : 'Khun Siri', status === 'pending' ? null : '2027-04-02 15:00:00'])).rows[0].id;
    await db.query(
      `insert into purchase_request (entity_id, number, requested_by_id, requested_by, requested_on, category, description, supplier, amount, needed_by, status, approval_id)
       values (1, $1, $2, $3, '2027-04-02', $4, $5, $6, $7, '2027-05-10', $8, $9)`,
      [number, await uid(username), name, category, description, supplier, baht(amount), status, approval]);
  };
  await pr('A-PR-27-0001', 'teacher.a', 'Kru Ploy', 'Teaching materials', 'Art paper and paint for K3', 'Craft House', 2400, 'director', 'pending');
  await pr('A-PR-27-0002', 'admin.a', 'Khun Mai', 'Maintenance', 'Replace the soft flooring in the playground', 'PlaySafe Co.', 26000, 'owner', 'pending');
  await pr('A-PR-27-0003', 'admin.a', 'Khun Mai', 'Maintenance', 'Hallway light fittings', 'Bright Electric', 6800, 'director', 'approved');
  await db.query("insert into document_sequence (entity_id, doc_type, next_no) values (1, 'purchase_request', 4)");

  // --------------------------------------------- school details printed on documents
  await db.exec(`
    update entity set address = '99/1 Example Road, Example District, Bangkok 10110', phone = '02-000-0001', email = 'office.a@example.com', licence_no = 'กท 00/0001' where id = 1;
    update entity set address = '25 Sample Lane, Sample District, Nonthaburi 11000', phone = '02-000-0002', email = 'office.b@example.com', licence_no = 'นบ 00/0002' where id = 2;
  `);

  // -------------------------------------------------- extra charges by level and class
  await db.query(
    `insert into fee_charge (entity_id, term_id, scope, level_id, class_id, description, amount, created_by, created_on) values
       (1, $1, 'level', (select id from level where code = 'N'), null, 'Nap set (mat and blanket)', 60000, 'Khun Fon', '2027-04-01'),
       (1, $1, 'class', null, (select id from class where entity_id = 1 and year_id = 1 and name = 'K3/1'), 'Graduation gown and photograph', 120000, 'Khun Fon', '2027-04-01')`, [term1.id]);

  // ------------------------------ programmes beyond clubs: after-school care, holiday daycare, a camp
  const weekdaysIn = (from: string, to: string, weekday: number) => {
    const out: string[] = [];
    const d = new Date(from + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
    while (d.toISOString().slice(0, 10) <= to) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 7); }
    return out;
  };
  const carer = (await db.query<{ id: number }>(
    "insert into instructor (entity_id, name, kind, phone, rate_per_session, staff_id) values (1, 'Kru Gift', 'staff', '0810000000', 30000, $1) returning id", [staffId['Kru Gift']])).rows[0].id;
  const artist = (await db.query<{ id: number }>("select id from instructor where entity_id = 1 and name = 'Ms Hana'")).rows[0].id;
  // name, kind, fee basis, slot fee, day rate, programme fee, open to non-students, own dates, start, end, room, instructor, capacity
  const programmes: [string, string, string, number, number | null, number | null, boolean, string | null, string | null, string, string, string, number, number][] = [
    ['After-school care', 'after_school', 'slot_term', 3000, 250, null, false, null, null, '15:30', '17:30', 'Care room', carer, 20],
    ['October holiday daycare', 'holiday_care', 'day', 0, 450, null, true, '2027-10-11', '2027-10-29', '08:00', '16:00', 'Hall', carer, 25],
    ['October art camp', 'camp', 'programme', 0, null, 4500, true, '2027-10-18', '2027-10-22', '09:00', '12:00', 'Art room', artist, 12],
  ];
  const slotIds: Record<string, number[]> = {};
  for (const [name, kind, basis, slotFee, dayRate, progFee, external, from, to, start, end, room, inst, capacity] of programmes) {
    const clubId = (await db.query<{ id: number }>(
      `insert into club (entity_id, name, min_level, max_level, kind, level_ids, open_to_external, fee_basis, day_rate, programme_fee, start_date, end_date)
       values (1, $1, 1, 4, $2, array(select id from level order by sort), $3, $4, $5, $6, $7, $8) returning id`,
      [name, kind, external, basis, dayRate === null ? null : baht(dayRate), progFee === null ? null : baht(progFee), from, to])).rows[0].id;
    slotIds[name] = [];
    for (let weekday = 1; weekday <= 5; weekday++) {
      const slotId = (await db.query<{ id: number }>(
        `insert into club_slot (entity_id, club_id, term_id, weekday, start_time, end_time, room, instructor_id, capacity, fee_per_term, start_date, end_date)
         values (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
        [clubId, term1.id, weekday, start, end, room, inst, capacity, baht(slotFee), from, to])).rows[0].id;
      slotIds[name].push(slotId);
      for (const date of weekdaysIn(from ?? term1.start_date, to ?? term1.end_date, weekday)) {
        await db.query('insert into club_session (entity_id, slot_id, session_date, instructor_id) values (1, $1, $2, $3)', [slotId, date, inst]);
      }
    }
  }
  await db.exec(`
    update club_session cs set status = 'cancelled', note = 'School closed: ' || e.title
      from calendar_event e
     where e.entity_id = cs.entity_id and e.closes_school and e.audience = 'school' and cs.session_date between e.start_date and e.end_date and cs.status = 'scheduled';
  `);
  // Six children are in after-school care every day; two more on three days.
  const careKids = (await db.query<{ id: number }>(
    `select c.id from child c join child_year cy on cy.child_id = c.id and cy.year_id = 1 where c.entity_id = 1 order by c.id desc limit 8`)).rows;
  for (let i = 0; i < careKids.length; i++) {
    for (const [d, slotId] of slotIds['After-school care'].entries()) {
      if (i >= 6 && d % 2 === 1) continue;
      await db.query(
        `insert into club_enrolment (entity_id, child_id, slot_id, status, start_date, billed_from, created_at) values (1, $1, $2, 'enrolled', $3, $3, '2027-04-02 09:00:00')`,
        [careKids[i].id, slotId, term1.start_date]);
    }
  }
  // A child who is not a student, booked into holiday daycare for one week.
  const visitorFamily = (await db.query<{ id: number }>(
    `insert into family (entity_id, code, name, address) select 1, 'F-A-' || lpad((max(substring(code from '[0-9]+$')::int) + 1)::text, 3, '0'), 'Visitor family', '12 Guest Road, Bangkok 10120'
       from family where entity_id = 1 returning id`)).rows[0].id;
  await db.query("insert into guardian (entity_id, family_id, name, phone, relationship) values (1, $1, 'Nida Visitor', '0890000001', 'Mother')", [visitorFamily]);
  const visitor = (await db.query<{ id: number }>(
    `insert into child (entity_id, family_id, code, name, nickname, dob, subsidy_eligible, is_new, sibling_rank, external, gender, nationality)
     select 1, $1, (max(code::int) + 1)::text, 'Leo Visitor', 'Nong Leo', '2022-09-02', false, false, 1, true, 'Male', 'Thai' from child where entity_id = 1 returning id`, [visitorFamily])).rows[0].id;
  for (const slotId of slotIds['October holiday daycare']) {
    await db.query(
      `insert into club_enrolment (entity_id, child_id, slot_id, status, start_date, end_date, billed_from, created_at) values (1, $1, $2, 'enrolled', '2027-10-11', '2027-10-15', '2027-10-11', '2027-04-03 10:00:00')`,
      [visitor, slotId]);
  }

  // ------------------------------------------------------------- goods received
  await db.exec('update stock_item set cost = round(price * 0.55 / 100) * 100');
  const grn = (await db.query<{ id: number }>(
    `insert into goods_receipt (entity_id, number, received_on, supplier, delivery_ref, note, received_by, created_at)
     values (1, 'A-GRN-27-0001', '2027-03-22', 'Uniform House Co., Ltd.', 'DN-88213', 'Term 1 uniform order, first delivery', 'Khun Mai', '2027-03-22 10:30:00') returning id`)).rows[0].id;
  for (const [sku, qty] of [['UNI-POLO-M', 30], ['UNI-POLO-L', 20], ['UNI-PE-M', 24]] as [string, number][]) {
    const item = (await db.query<{ id: number; cost: number }>('select id, cost from stock_item where entity_id = 1 and sku = $1', [sku])).rows[0];
    await db.query('insert into goods_receipt_line (goods_receipt_id, item_id, qty, unit_cost) values ($1, $2, $3, $4)', [grn, item.id, qty, item.cost]);
    await db.query(
      "insert into stock_movement (entity_id, item_id, qty, kind, note, moved_at, moved_by, goods_receipt_id) values (1, $1, $2, 'receive', 'A-GRN-27-0001 · Uniform House Co., Ltd.', '2027-03-22 10:30:00', 'Khun Mai', $3)",
      [item.id, qty, grn]);
  }
  await db.query("insert into document_sequence (entity_id, doc_type, next_no) values (1, 'grn', 2)");

  // ----------------------------------------------------- health records, incidents
  const k3 = (await db.query<{ id: number; name: string }>(
    `select c.id, c.name from child c join child_year cy on cy.child_id = c.id and cy.year_id = 1 where c.entity_id = 1 and cy.class_name = 'K3/1' order by c.id`)).rows;
  const others = (await db.query<{ id: number }>(
    `select c.id from child c join child_year cy on cy.child_id = c.id and cy.year_id = 1 where c.entity_id = 1 and cy.class_name <> 'K3/1' order by c.id limit 6`)).rows;
  // allergies, conditions, medication, diet
  const healthPlan: [number, string | null, string | null, string | null, string | null][] = [
    [k3[0].id, 'Peanuts', null, null, 'No nuts of any kind'],
    [k3[3].id, null, 'Asthma', 'Inhaler in school bag, two puffs if wheezing', null],
    [k3[7].id, 'Shellfish', null, null, null],
    [others[0].id, 'Dust mites', 'Eczema', 'Moisturising cream after washing hands', null],
    [others[2].id, null, null, null, 'No pork'],
    [others[4].id, 'Egg', null, null, 'No egg, including in baked food'],
  ];
  for (const [childId, allergies, conditions, medications, dietary] of healthPlan) {
    await db.query(
      `insert into health_profile (child_id, entity_id, allergies, conditions, medications, dietary, hospital, vaccinations, updated_by, updated_on)
       values ($1, 1, $2, $3, $4, $5, 'Example Hospital', 'Up to date, book seen at registration', 'Khun Mai', '2027-04-01')`, [childId, allergies, conditions, medications, dietary]);
  }
  for (const [i, k] of k3.entries()) {
    await db.query(
      `insert into health_log (entity_id, child_id, log_date, kind, detail, height_cm, weight_kg, recorded_by, created_at)
       values (1, $1, '2027-04-01', 'growth', 'Height and weight check', $2, $3, 'Kru Ploy', '2027-04-01 09:30:00')`,
      [k.id, 104 + (i * 7) % 11 + 0.5 * (i % 2), 16 + (i * 5) % 6 + 0.1 * (i % 7)]);
  }
  await db.query(
    `insert into incident (entity_id, number, child_id, occurred_on, occurred_time, location, category, severity, description, action_taken, witnesses, parent_informed,
                           parent_informed_at, parent_informed_how, follow_up, status, closed_by, closed_on, closed_note, reported_by, reported_by_id, created_at) values
       (1, 'A-INC-27-0001', $1, '2027-04-01', '10:20', 'Playground, climbing frame', 'injury', 'first_aid', 'Slipped from the lowest rung and grazed the left knee.',
        'Cleaned the graze and put on a plaster. Rested for ten minutes, then went back to play.', 'Kru Ploy', true, '2027-04-01 15:30', 'Told mother at pick-up (Kru Ploy)',
        null, 'closed', 'Khun Mai', '2027-04-02', 'Healing well, no further action.', 'Kru Ploy', $3, '2027-04-01 10:45:00'),
       (1, 'A-INC-27-0002', $2, '2027-04-05', '11:40', 'Classroom K3/1', 'illness', 'minor', 'Complained of a stomach ache before lunch and did not want to eat.',
        'Rested in the sick bay. Temperature 37.2. Drank water.', null, false, null, null, 'Check at pick-up whether it has passed', 'open', null, null, null, 'Kru Ploy', $3, '2027-04-05 11:55:00')`,
    [k3[1].id, k3[4].id, await uid('teacher.a')]);
  await db.query("insert into document_sequence (entity_id, doc_type, next_no) values (1, 'incident', 3)");
}
