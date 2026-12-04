'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { firstTermFor, generateInvoices, markNonReceipt, matchStatementLine, simulateBankDay, simulateQrPayment } from '@/lib/collection';
import { acceptApplication, setApplicationStatus, submitApplication, validateApplication, type ApplicationInput } from '@/lib/registration';
import { cancelSession, createSlot, enrolInClub, issueClubInvoices, makeUpSession, saveAttendance, simulateAttendance, swapSlot, withdrawFromClub } from '@/lib/clubs';
import { canTeachSession } from '@/lib/access';
import { canSeeEntity, guard, type User } from '@/lib/auth';
import { amountToAsk } from '@/lib/finance';
import { issueLetter, recordExit } from '@/lib/students';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { addLeadNote, createLead, saveQuestionnaire, setLeadStage, validateLead, type LeadInput, type Questionnaire, type Stage } from '@/lib/crm';
import { moveChild, runProgression, setUpNextYear } from '@/lib/enrolment';
import { getDb, one, q, resetDb } from '@/lib/db';
import { addDays } from '@/lib/money';

function refresh() {
  revalidatePath('/', 'layout');
}

export async function setEntity(formData: FormData) {
  const user = await guard('home');
  if (user.entity_id !== null) return;
  (await cookies()).set('entity', String(formData.get('entity')));
  refresh();
}

export async function runInvoices(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const n = await generateInvoices(entity.id, Number(formData.get('termId')), await demoToday());
  refresh();
  redirect(`/invoices?msg=${encodeURIComponent(`${n} invoices issued`)}`);
}

export async function simulateDay() {
  const user = await guard('billing');
  const entity = await currentEntity();
  const r = await simulateBankDay(entity.id, await demoToday());
  refresh();
  const msg = r
    ? `Bank day imported: ${r.autoMatched} of ${r.billPayments} QR payments matched and receipted automatically, ${r.exceptions} credits need a decision`
    : 'Nothing to collect: no open invoices';
  redirect(`/collection?msg=${encodeURIComponent(msg)}`);
}

export async function advanceDays(formData: FormData) {
  const user = await guard('dashboard');
  const next = addDays(await demoToday(), Number(formData.get('days')));
  await q("update app_setting set value = $1 where key = 'demo_today'", [next]);
  refresh();
}

export async function matchLine(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  await matchStatementLine(entity.id, Number(formData.get('lineId')), Number(formData.get('invoiceId')));
  refresh();
}

export async function nonReceipt(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  await markNonReceipt(entity.id, Number(formData.get('lineId')), String(formData.get('note') || 'Not a receipt'));
  refresh();
}

export async function resetDemo() {
  const user = await guard('dashboard');
  await resetDb();
  refresh();
  redirect('/login');
}

// ---------------------------------------------------------------- registration

export async function submitRegistration(formData: FormData) {
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const emergency = [1, 2]
    .map((n) => ({ name: text(`e${n}Name`), relationship: text(`e${n}Relationship`), phone: text(`e${n}Phone`), pickup: formData.get(`e${n}Pickup`) === 'on' }))
    .filter((e) => e.name && e.phone);
  const input: ApplicationInput = {
    details: {
      child: { nickname: text('childNickname'), gender: text('childGender'), nationality: text('childNationality'), idNumber: text('childIdNumber'), bloodType: text('childBlood'), previousSchool: text('childPrevSchool') },
      address: text('address'),
      parent1: { email: text('g1Email'), occupation: text('g1Occupation'), nationality: text('g1Nationality') },
      parent2: text('p2Name') ? { name: text('p2Name'), relationship: text('p2Relationship'), phone: text('p2Phone'), email: text('p2Email'), occupation: text('p2Occupation'), nationality: text('p2Nationality') } : null,
      emergency,
    },
    guardianName: text('guardianName'), guardianPhone: text('guardianPhone'), relationship: text('relationship'),
    childName: text('childName'), childDob: text('childDob'), thaiNational: formData.get('thaiNational') === 'on',
    requestedStart: text('requestedStart'), siblingChildCode: text('siblingChildCode') || null,
    medicalNotes: text('medicalNotes') || null,
    consentGeneral: formData.get('consentGeneral') === 'on', consentMedical: formData.get('consentMedical') === 'on',
    optionalItemIds: formData.getAll('option').map(Number),
  };
  const leadId = Number(formData.get('leadId')) || null;
  const problem = validateApplication(input);
  if (problem) redirect(`/register?err=${encodeURIComponent(problem)}${leadId ? `&lead=${leadId}` : ''}`);
  const reference = await submitApplication(entity.id, input, `${await demoToday()} 09:00:00`, leadId);
  refresh();
  redirect(`/register/thanks?ref=${encodeURIComponent(reference)}`);
}

export async function acceptApp(formData: FormData) {
  const user = await guard('admissions');
  const entity = await currentEntity();
  const id = Number(formData.get('applicationId'));
  const problem = await acceptApplication(entity.id, id, Number(formData.get('classId')), `${await demoToday()} 10:00:00`);
  refresh();
  redirect(`/applications/${id}${problem ? `?err=${encodeURIComponent(problem)}` : ''}`);
}

export async function decideApp(formData: FormData) {
  const user = await guard('admissions');
  const entity = await currentEntity();
  const id = Number(formData.get('applicationId'));
  const status = formData.get('status') === 'declined' ? 'declined' : 'waitlisted';
  await setApplicationStatus(entity.id, id, status, `${await demoToday()} 10:00:00`);
  refresh();
  redirect(`/applications/${id}`);
}

export async function issueFirstInvoice(formData: FormData) {
  const user = await guard('admissions');
  const entity = await currentEntity();
  const childId = Number(formData.get('childId'));
  const child = await one<{ start_date: string | null }>(
    'select min(e.start_date)::text as start_date from enrolment e where e.child_id = $1 and e.entity_id = $2', [childId, entity.id]);
  const term = child?.start_date ? await firstTermFor(await getDb(), child.start_date) : undefined;
  if (term) await generateInvoices(entity.id, term.id, await demoToday(), childId);
  const inv = await one<{ id: number }>("select id from invoice where child_id = $1 and kind = 'term' order by id limit 1", [childId]);
  refresh();
  redirect(inv ? `/invoices/${inv.id}` : '/invoices');
}

export async function payInvoiceByQr(formData: FormData) {
  const user = await guard('invoice_view');
  const entity = await currentEntity();
  const invoiceId = Number(formData.get('invoiceId'));
  if (user.role === 'parent' && !(await one<{ id: number }>('select id from invoice where id = $1 and family_id = $2', [invoiceId, user.family_id]))) redirect('/?denied=1');
  const today = await demoToday();
  await simulateQrPayment(entity.id, invoiceId, today, await amountToAsk(await getDb(), invoiceId, today));
  refresh();
  redirect(`/invoices/${invoiceId}`);
}

// ------------------------------------------------------- years, moves, progression

export async function setYear(formData: FormData) {
  const user = await guard('home');
  (await cookies()).set('year', String(formData.get('year')));
  refresh();
}

export async function setDemoDate(formData: FormData) {
  const user = await guard('dashboard');
  const date = String(formData.get('date') ?? '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) await q("update app_setting set value = $1 where key = 'demo_today'", [date]);
  refresh();
}

/** The school a child belongs to, if this user may act there. */
async function childEntityId(user: User, childId: number): Promise<number> {
  const c = await one<{ entity_id: number }>('select entity_id from child where id = $1', [childId]);
  if (!c || !canSeeEntity(user, c.entity_id)) redirect('/?denied=1');
  return c.entity_id;
}

export async function moveChildAction(formData: FormData) {
  const user = await guard('students');
  if (user.role === 'finance') redirect('/?denied=1');
  const childId = Number(formData.get('childId'));
  const problem = await moveChild(await childEntityId(user, childId), childId, Number(formData.get('classId')), String(formData.get('moveDate') ?? ''), String(formData.get('reason') ?? ''));
  refresh();
  redirect(`/children/${childId}?tab=journey&${problem ? `err=${encodeURIComponent(problem)}` : `msg=${encodeURIComponent('Moved. The old class is kept in the history below')}`}`);
}

export async function issueLetterAction(formData: FormData) {
  const user = await guard('students');
  if (user.role === 'finance') redirect('/?denied=1');
  const childId = Number(formData.get('childId'));
  const text = (k: string) => String(formData.get(k) ?? '');
  const r = await issueLetter(await childEntityId(user, childId), childId, (await currentYear()).id,
    { kind: text('kind'), addressedTo: text('addressedTo'), purpose: text('purpose'), signatoryName: text('signatoryName'), signatoryTitle: text('signatoryTitle') },
    await demoToday(), user.display_name);
  refresh();
  redirect(r.id ? `/letters/${r.id}` : `/children/${childId}?tab=journey&err=${encodeURIComponent(r.error ?? 'Could not issue the letter')}`);
}

export async function recordExitAction(formData: FormData) {
  const user = await guard('students');
  if (user.role === 'finance') redirect('/?denied=1');
  const childId = Number(formData.get('childId'));
  const problem = await recordExit(await childEntityId(user, childId), childId, String(formData.get('exitDate') ?? ''), String(formData.get('reason') ?? ''), String(formData.get('destination') ?? ''));
  refresh();
  redirect(`/children/${childId}?tab=journey&${problem ? `err=${encodeURIComponent(problem)}` : `msg=${encodeURIComponent('Exit recorded. The full record is kept')}`}`);
}

export async function setUpNextYearAction() {
  const user = await guard('progression');
  await setUpNextYear((await currentYear()).id);
  refresh();
  redirect('/progression');
}

export async function confirmProgression(formData: FormData) {
  const user = await guard('progression');
  const entity = await currentEntity();
  const year = await currentYear();
  const decisions: Record<number, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith('decision_') && value) decisions[Number(key.slice(9))] = String(value);
  }
  const r = await runProgression(entity.id, year.id, decisions, `${await demoToday()} 15:00:00`);
  refresh();
  const msg = `${r.promoted} promoted, ${r.repeating} repeating, ${r.graduated} graduated, ${r.leaving} leaving`;
  const err = r.refused.length ? `&err=${encodeURIComponent(`Not placed: ${r.refused.join('; ')}`)}` : '';
  redirect(`/progression?msg=${encodeURIComponent(msg)}${err}`);
}

// -------------------------------------------------------------------------- CRM

function readQuestionnaire(formData: FormData): Questionnaire {
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  return {
    priorities: [1, 2, 3].map((n) => text(`priority${n}`)).filter(Boolean),
    schools: [1, 2, 3].map((n) => ({ name: text(`school${n}`), status: text(`schoolStatus${n}`) })).filter((x) => x.name),
    decisionBy: text('decisionBy') || null,
  };
}

export async function createLeadAction(formData: FormData) {
  const user = await guard('crm');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const input: LeadInput = {
    ...readQuestionnaire(formData),
    source: text('source'), owner: text('owner'),
    guardianName: text('guardianName'), guardianPhone: text('guardianPhone'), relationship: text('relationship'),
    childName: text('childName'), childDob: text('childDob'), thaiNational: formData.get('thaiNational') === 'on',
    intendedStart: text('intendedStart'), siblingChildCode: text('siblingChildCode') || null,
    notes: text('notes') || null, nextFollowUp: text('nextFollowUp') || null,
  };
  const problem = validateLead(input);
  if (problem) redirect(`/crm/new?err=${encodeURIComponent(problem)}`);
  const id = await createLead(entity.id, input, `${await demoToday()} 11:00:00`);
  refresh();
  redirect(`/crm/${id}`);
}

export async function saveQuestionnaireAction(formData: FormData) {
  const user = await guard('crm');
  const entity = await currentEntity();
  const id = Number(formData.get('leadId'));
  const problem = await saveQuestionnaire(entity.id, id, readQuestionnaire(formData), `${await demoToday()} 11:30:00`);
  refresh();
  redirect(`/crm/${id}${problem ? `?err=${encodeURIComponent(problem)}` : ''}`);
}

export async function leadStageAction(formData: FormData) {
  const user = await guard('crm');
  const entity = await currentEntity();
  const id = Number(formData.get('leadId'));
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const problem = await setLeadStage(entity.id, id, text('stage') as Stage,
    { visitDate: text('visitDate'), lostReason: text('lostReason'), lostTo: text('lostTo') }, `${await demoToday()} 12:00:00`);
  refresh();
  redirect(`/crm/${id}${problem ? `?err=${encodeURIComponent(problem)}` : ''}`);
}

export async function leadNoteAction(formData: FormData) {
  const user = await guard('crm');
  const entity = await currentEntity();
  const id = Number(formData.get('leadId'));
  await addLeadNote(entity.id, id, String(formData.get('note') ?? ''), String(formData.get('followUp') ?? '') || null, `${await demoToday()} 12:30:00`);
  refresh();
  redirect(`/crm/${id}`);
}

// ------------------------------------------------------------------------ clubs

const back = (path: string, problem: string | null | undefined, ok?: string) =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${problem ? `err=${encodeURIComponent(problem)}` : ok ? `msg=${encodeURIComponent(ok)}` : ''}`);

export async function createSlotAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '').trim();
  const termId = Number(formData.get('termId'));
  const problem = await createSlot(entity.id, {
    clubId: Number(formData.get('clubId')), termId, weekday: Number(formData.get('weekday')), startTime: text('startTime'), endTime: text('endTime'),
    room: text('room'), instructorId: Number(formData.get('instructorId')), capacity: Number(formData.get('capacity')),
    feePerTerm: Math.round(Number(formData.get('fee')) * 100), startDate: text('slotStart') || null, endDate: text('slotEnd') || null,
  });
  refresh();
  back(text('returnTo') || `/clubs?term=${termId}`, problem, 'Day added with its sessions');
}

export async function clubEnrolAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const slotId = Number(formData.get('slotId'));
  const today = await demoToday();
  const r = await enrolInClub(entity.id, Number(formData.get('childId')), slotId, today, `${today} 13:00:00`);
  refresh();
  back(`/clubs/slots/${slotId}`, r.error, r.status === 'waitlisted' ? 'The slot is full, so the child was added to the waitlist' : 'Enrolled');
}

export async function clubWithdrawAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const slotId = Number(formData.get('slotId'));
  const problem = await withdrawFromClub(entity.id, Number(formData.get('enrolmentId')), await demoToday(), String(formData.get('reason') ?? ''));
  refresh();
  back(`/clubs/slots/${slotId}`, problem, 'Withdrawn. A free seat goes to the first child on the waitlist');
}

export async function clubSwapAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const slotId = Number(formData.get('slotId'));
  const problem = await swapSlot(entity.id, Number(formData.get('enrolmentId')), Number(formData.get('toSlotId')),
    String(formData.get('date') ?? ''), String(formData.get('reason') ?? ''), `${await demoToday()} 13:30:00`);
  refresh();
  back(`/clubs/slots/${slotId}`, problem, 'Swapped to the other time slot. Nothing extra is billed');
}

export async function clubMakeupAction(formData: FormData) {
  const user = await guard('club_attendance');
  const entity = await currentEntity();
  const sessionId = Number(formData.get('sessionId'));
  if (!(await canTeachSession(user, sessionId))) redirect('/?denied=1');
  const problem = await makeUpSession(entity.id, Number(formData.get('childId')), sessionId, Number(formData.get('toSessionId')),
    String(formData.get('reason') ?? ''), `${await demoToday()} 14:00:00`);
  refresh();
  back(`/clubs/sessions/${sessionId}`, problem, 'Moved for this one session');
}

export async function saveAttendanceAction(formData: FormData) {
  const user = await guard('club_attendance');
  const entity = await currentEntity();
  const sessionId = Number(formData.get('sessionId'));
  if (!(await canTeachSession(user, sessionId))) redirect('/?denied=1');
  const marks: Record<number, string> = {};
  for (const [key, value] of formData.entries()) if (key.startsWith('att_')) marks[Number(key.slice(4))] = String(value);
  const problem = await saveAttendance(entity.id, sessionId, marks, Number(formData.get('instructorId')), formData.get('instructorPresent') === 'on', String(formData.get('note') ?? ''));
  refresh();
  back(`/clubs/sessions/${sessionId}`, problem, 'Attendance saved');
}

export async function cancelSessionAction(formData: FormData) {
  const user = await guard('club_attendance');
  const entity = await currentEntity();
  const sessionId = Number(formData.get('sessionId'));
  if (!(await canTeachSession(user, sessionId))) redirect('/?denied=1');
  const problem = await cancelSession(entity.id, sessionId, String(formData.get('reason') ?? ''));
  refresh();
  back(`/clubs/sessions/${sessionId}`, problem, 'Session cancelled');
}

export async function issueClubInvoicesAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const termId = Number(formData.get('termId'));
  const n = await issueClubInvoices(entity.id, termId, await demoToday());
  refresh();
  back(`/clubs?term=${termId}`, null, `${n} programme invoices issued`);
}

export async function simulateAttendanceAction(formData: FormData) {
  const user = await guard('clubs');
  const entity = await currentEntity();
  const n = await simulateAttendance(entity.id, await demoToday());
  refresh();
  back(`/clubs?term=${Number(formData.get('termId'))}`, null, n ? `Attendance filled in for ${n} past sessions` : 'No past sessions to fill in. Move the date into the term first');
}
