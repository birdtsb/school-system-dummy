'use server';

// Actions for setting up and changing programmes: clubs, after-school care, holiday daycare, camps.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { canTeachSession } from '@/lib/access';
import { guard } from '@/lib/auth';
import { currentEntity, demoToday } from '@/lib/context';
import { addDropIn, addExternalChild, bookProgramme, createProgramme, moveSession, saveConditions, updateSlot } from '@/lib/programmes';

const refresh = () => revalidatePath('/', 'layout');
const go = (path: string, problem: string | null | undefined, ok: string) =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${problem ? `err=${encodeURIComponent(problem)}` : `msg=${encodeURIComponent(ok)}`}`);
const satang = (v: FormDataEntryValue | null) => Math.round(Number(String(v ?? '').replace(/,/g, '')) * 100) || 0;
const clockTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

export async function createProgrammeAction(formData: FormData) {
  await guard('clubs');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const termId = Number(formData.get('termId'));
  const r = await createProgramme(entity.id, {
    name: text('name'), kind: text('kind'), description: text('description'), levelIds: formData.getAll('level').map(Number), openToExternal: formData.get('openToExternal') === 'on',
    feeBasis: text('feeBasis'), fee: satang(formData.get('fee')), dropInRate: satang(formData.get('dropInRate')),
    termId, startDate: text('startDate'), endDate: text('endDate'), weekdays: formData.getAll('weekday').map(Number),
    startTime: text('startTime'), endTime: text('endTime'), room: text('room'), instructorId: Number(formData.get('instructorId')), capacity: Number(formData.get('capacity')),
  });
  refresh();
  if (r.error) go(`/clubs?tab=setup&term=${termId}`, r.error, '');
  const warn = r.warnings.length ? `&err=${encodeURIComponent(`Created, with clashes to sort out: ${r.warnings.join(' ')}`)}` : '';
  redirect(`/clubs/programmes/${r.clubId}?term=${termId}&msg=${encodeURIComponent('Programme set up. Its slots and sessions were created from the days you chose')}${warn}`);
}

export async function saveConditionsAction(formData: FormData) {
  await guard('clubs');
  const entity = await currentEntity();
  const clubId = Number(formData.get('clubId'));
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const problem = await saveConditions(entity.id, clubId, {
    name: text('name'), description: text('description'), levelIds: formData.getAll('level').map(Number), openToExternal: formData.get('openToExternal') === 'on',
    fee: satang(formData.get('fee')), dropInRate: satang(formData.get('dropInRate')), active: formData.get('active') === 'on',
  });
  refresh();
  go(`/clubs/programmes/${clubId}?term=${Number(formData.get('termId'))}`, problem, 'Conditions saved. They apply to new bookings and to invoices not yet issued');
}

export async function updateSlotAction(formData: FormData) {
  await guard('clubs');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const r = await updateSlot(entity.id, Number(formData.get('slotId')), {
    weekday: Number(formData.get('weekday')), startTime: text('startTime'), endTime: text('endTime'), room: text('room'),
    instructorId: Number(formData.get('instructorId')), capacity: Number(formData.get('capacity')), feePerTerm: satang(formData.get('fee')),
  }, await demoToday());
  refresh();
  const where = `/clubs/programmes/${Number(formData.get('clubId'))}?term=${Number(formData.get('termId'))}`;
  if (r.error) go(where, r.error, '');
  if (r.warning) redirect(`${where}&msg=${encodeURIComponent('Slot changed')}&err=${encodeURIComponent(`It now clashes: ${r.warning}`)}`);
  go(where, null, r.moved ? `Slot changed. ${r.moved} sessions still to be held were moved to the new day` : 'Slot changed');
}

export async function moveSessionAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const sessionId = Number(formData.get('sessionId'));
  if (!(await canTeachSession(user, sessionId))) redirect('/?denied=1');
  const problem = await moveSession(entity.id, sessionId, String(formData.get('newDate') ?? ''), String(formData.get('reason') ?? ''));
  refresh();
  go(`/clubs/sessions/${sessionId}`, problem, 'Session moved to the new date');
}

export async function dropInAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const sessionId = Number(formData.get('sessionId'));
  const problem = await addDropIn(entity.id, sessionId, Number(formData.get('childId')), user.display_name, `${await demoToday()} ${clockTime()}:00`);
  refresh();
  go(`/clubs/sessions/${sessionId}`, problem, 'Drop-in added. The day is charged on the next programme invoice run');
}

export async function bookProgrammeAction(formData: FormData) {
  await guard('clubs');
  const entity = await currentEntity();
  const clubId = Number(formData.get('clubId'));
  const termId = Number(formData.get('termId'));
  const today = await demoToday();
  const from = String(formData.get('from') ?? '');
  const to = String(formData.get('to') ?? '');
  const r = await bookProgramme(entity.id, clubId, Number(formData.get('childId')), termId, formData.getAll('weekday').map(Number), from && to ? { from, to } : null, today, `${today} ${clockTime()}:00`);
  refresh();
  go(`/clubs/programmes/${clubId}?term=${termId}`, r.error, r.waitlisted ? `Booked on ${r.booked} days; on the waitlist for ${r.waitlisted} that are full` : `Booked on ${r.booked} ${r.booked === 1 ? 'day' : 'days'} a week`);
}

export async function addExternalChildAction(formData: FormData) {
  await guard('clubs');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const r = await addExternalChild(entity.id, {
    name: text('name'), nickname: text('nickname'), dob: text('dob'), guardianName: text('guardianName'), guardianPhone: text('guardianPhone'),
    relationship: text('relationship'), medicalNotes: text('medicalNotes'),
  });
  refresh();
  go(`/clubs?tab=children&term=${Number(formData.get('termId'))}`, r.error, 'Child registered for programmes. They can now be booked into any programme open to children who are not students');
}
