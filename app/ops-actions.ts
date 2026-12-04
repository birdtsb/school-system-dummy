'use server';

// Actions for daily operations: roll call, staff attendance, HR and stock.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { rollCallClasses } from '@/lib/access';
import { clock, saveRollCall, simulateRollCall, simulateStaffDay } from '@/lib/attendance';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { createEvent, deleteEvent } from '@/lib/calendar';
import { cancelLeave, decideLeave, registerAsInstructor, requestLeave } from '@/lib/hr';
import { addDuty, copyStaffing, saveClassStaffing, saveDuties, setCover } from '@/lib/roster';
import { createPurchaseRequest, markPurchased, pettyCashOut, replenishPettyCash, setPettyCashFloat } from '@/lib/purchasing';
import { addStockItem, moveStock, receiveGoods, sellToChild } from '@/lib/stock';

const refresh = () => revalidatePath('/', 'layout');
const back = (path: string, problem: string | null | undefined, ok?: string) =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${problem ? `err=${encodeURIComponent(problem)}` : ok ? `msg=${encodeURIComponent(ok)}` : ''}`);
/** The real time of day, stamped onto the demo date. */
const clockTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

// --------------------------------------------------------------------- roll call

export async function saveRollCallAction(formData: FormData) {
  const user = await guard('rollcall');
  const entity = await currentEntity();
  const classId = Number(formData.get('classId'));
  const date = String(formData.get('date') ?? '');
  const allowed = await rollCallClasses(user, entity.id, (await currentYear()).id, date);
  if (!allowed.some((c) => c.id === classId)) redirect('/?denied=1');
  const marks: Record<number, { status: string; note: string }> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith('att_')) marks[Number(key.slice(4))] = { status: String(value), note: String(formData.get(`note_${key.slice(4)}`) ?? '') };
  }
  const problem = await saveRollCall(entity.id, classId, date, marks, user.display_name, `${date} ${clockTime()}:00`);
  refresh();
  back(`/rollcall/${classId}?date=${date}`, problem, 'Register saved');
}

export async function simulateRollCallAction(formData: FormData) {
  await guard('attendance');
  const entity = await currentEntity();
  const date = String(formData.get('date') ?? (await demoToday()));
  const n = await simulateRollCall(entity.id, (await currentYear()).id, date, `${date} 08:15:00`);
  const s = await simulateStaffDay(entity.id, date);
  refresh();
  back(`/attendance?date=${date}`, null, n || s ? `Filled in ${n} class registers and ${s} staff clock-ins` : 'Nothing to fill in for this day');
}

// --------------------------------------------------------------------------- HR

export async function clockAction(formData: FormData) {
  const user = await guard('me');
  if (!user.staff_id) redirect('/me');
  const entity = await currentEntity();
  const problem = await clock(entity.id, user.staff_id, await demoToday(), clockTime(), formData.get('direction') === 'out' ? 'out' : 'in');
  refresh();
  back('/me', problem, formData.get('direction') === 'out' ? 'Clocked out' : 'Clocked in');
}

export async function requestLeaveAction(formData: FormData) {
  const user = await guard('me');
  if (!user.staff_id) redirect('/me');
  const entity = await currentEntity();
  const today = await demoToday();
  const problem = await requestLeave(entity.id, user.staff_id, Number(formData.get('typeId')), String(formData.get('start') ?? ''), String(formData.get('end') ?? ''),
    String(formData.get('reason') ?? ''), `${today} ${clockTime()}:00`);
  refresh();
  back('/me', problem, 'Leave request sent for approval');
}

export async function cancelLeaveAction(formData: FormData) {
  const user = await guard('me');
  if (user.staff_id) await cancelLeave(user.staff_id, Number(formData.get('requestId')));
  refresh();
  back('/me', null, 'Request cancelled');
}

export async function decideLeaveAction(formData: FormData) {
  const user = await guard('hr');
  const entity = await currentEntity();
  const today = await demoToday();
  const approve = formData.get('decision') === 'approve';
  const problem = await decideLeave(entity.id, Number(formData.get('requestId')), approve, user.staff_id, user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  back('/hr', problem, approve ? 'Leave approved' : 'Leave rejected');
}

export async function registerInstructorAction(formData: FormData) {
  await guard('hr');
  const entity = await currentEntity();
  const staffId = Number(formData.get('staffId'));
  const problem = await registerAsInstructor(entity.id, staffId, Math.round(Number(formData.get('rate')) * 100));
  refresh();
  back(`/hr/staff/${staffId}`, problem, 'Registered as a club instructor. They can now be given a time slot under Clubs');
}

// ------------------------------------------------------------------------ stock

export async function stockMoveAction(formData: FormData) {
  const user = await guard('stock');
  const entity = await currentEntity();
  const today = await demoToday();
  const problem = await moveStock(entity.id, Number(formData.get('itemId')), Number(formData.get('qty')), 'adjust', String(formData.get('note') ?? ''), user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  back('/stock?tab=stock', problem, 'Stock adjusted');
}

const money = (v: FormDataEntryValue | null | undefined) => Math.round(Number(String(v ?? '').replace(/,/g, '')) * 100) || 0;

export async function sellAction(formData: FormData) {
  const user = await guard('stock');
  const entity = await currentEntity();
  const today = await demoToday();
  const items = formData.getAll('item');
  const qtys = formData.getAll('qty');
  const lines = items.map((it, i) => ({ itemId: Number(it), qty: Number(qtys[i] || (it ? 1 : 0)) }));
  const descs = formData.getAll('otherDesc');
  const amounts = formData.getAll('otherAmount');
  const others = descs.map((d, i) => ({ description: String(d), amount: money(amounts[i]) }));
  const r = await sellToChild(entity.id, Number(formData.get('childId')), lines, today, user.display_name, `${today} ${clockTime()}:00`, others);
  refresh();
  if (r.invoiceId) redirect(user.role === 'admin' ? `/stock?tab=sell&msg=${encodeURIComponent('Sale recorded. An invoice with a QR code was created for the family')}` : `/invoices/${r.invoiceId}`);
  back('/stock?tab=sell', r.error);
}

export async function receiveGoodsAction(formData: FormData) {
  const user = await guard('stock');
  const entity = await currentEntity();
  const today = await demoToday();
  const items = formData.getAll('item');
  const qtys = formData.getAll('qty');
  const costs = formData.getAll('cost');
  const r = await receiveGoods(entity.id, {
    supplier: String(formData.get('supplier') ?? ''), deliveryRef: String(formData.get('deliveryRef') ?? ''), purchaseRequestId: Number(formData.get('purchaseRequestId')) || null,
    note: String(formData.get('note') ?? ''), receivedOn: String(formData.get('receivedOn') || today),
    lines: items.map((it, i) => ({ itemId: Number(it), qty: Number(qtys[i] || 0), unitCost: money(costs[i]) })),
  }, user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  if (r.id) redirect(`/print/grn/${r.id}?msg=${encodeURIComponent(`${r.number} recorded and added to stock`)}`);
  back('/stock?tab=receive', r.error);
}

export async function addStockItemAction(formData: FormData) {
  await guard('stock');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await addStockItem(entity.id, { sku: text('sku'), name: text('name'), category: text('category'), size: text('size'), price: money(formData.get('price')), reorderLevel: Number(formData.get('reorderLevel') || 0) });
  refresh();
  back('/stock?tab=stock', problem, 'Item added. Receive a delivery to put it in stock');
}

// --------------------------------------------------------------------- calendar

export async function createEventAction(formData: FormData) {
  const user = await guard('calendar');
  if (!['owner', 'director', 'admin'].includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await createEvent(entity.id, {
    title: text('title'), detail: text('detail'), startDate: text('startDate'), endDate: text('endDate'), startTime: text('startTime'), kind: text('kind'),
    audience: text('audience').split(':')[0], levelId: text('audience').startsWith('level:') ? Number(text('audience').slice(6)) : null,
    classId: text('audience').startsWith('class:') ? Number(text('audience').slice(6)) : null, closesSchool: formData.get('closesSchool') === 'on',
  }, user.display_name);
  refresh();
  back(`/calendar?month=${text('startDate').slice(0, 7) || ''}`, problem, 'Added to the calendar');
}

export async function deleteEventAction(formData: FormData) {
  const user = await guard('calendar');
  if (!['owner', 'director', 'admin'].includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  await deleteEvent(entity.id, Number(formData.get('eventId')));
  refresh();
  back(`/calendar?month=${String(formData.get('month') ?? '')}`, null, 'Removed from the calendar');
}

// ------------------------------------------------------------------- purchasing

export async function createPrAction(formData: FormData) {
  const user = await guard('purchasing');
  const entity = await currentEntity();
  const today = await demoToday();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await createPurchaseRequest(entity.id, {
    category: text('category'), description: text('description'), supplier: text('supplier'), amount: Math.round(Number(text('amount').replace(/,/g, '')) * 100) || 0, neededBy: text('neededBy'),
  }, { id: user.id, name: user.display_name, role: user.role }, today, `${today} ${clockTime()}:00`);
  refresh();
  back('/purchasing?tab=requests', problem, 'Request sent for approval');
}

const moneyRoles = ['owner', 'director', 'finance'];

export async function markPurchasedAction(formData: FormData) {
  const user = await guard('purchasing');
  if (!moneyRoles.includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  const problem = await markPurchased(entity.id, Number(formData.get('requestId')), Math.round(Number(String(formData.get('actual') ?? '').replace(/,/g, '')) * 100) || 0,
    String(formData.get('paidFrom') ?? ''), String(formData.get('receiptRef') ?? ''), await demoToday(), user.display_name);
  refresh();
  back('/purchasing?tab=requests', problem, 'Marked as bought');
}

export async function pettyCashAction(formData: FormData) {
  const user = await guard('purchasing');
  if (!moneyRoles.includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  const today = await demoToday();
  const what = String(formData.get('what') ?? '');
  const amount = Math.round(Number(String(formData.get('amount') ?? '').replace(/,/g, '')) * 100) || 0;
  const problem = what === 'replenish' ? await replenishPettyCash(entity.id, today, user.display_name)
    : what === 'float' ? await setPettyCashFloat(entity.id, amount, today, user.display_name)
      : await pettyCashOut(entity.id, amount, String(formData.get('category') ?? ''), String(formData.get('description') ?? ''), today, user.display_name);
  refresh();
  back('/purchasing?tab=cash', problem, what === 'replenish' ? 'Petty cash topped up to the float' : what === 'float' ? 'Float set' : 'Petty cash expense recorded');
}

// ----------------------------------------------------------------------- roster

const rosterRoles = ['owner', 'director', 'admin', 'hr'];

export async function saveStaffingAction(formData: FormData) {
  const user = await guard('roster');
  if (!rosterRoles.includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  const year = await currentYear();
  const ids = [...new Set([...formData.keys()].filter((k) => k.startsWith('homeroom_')).map((k) => Number(k.slice(9))))];
  const rows = ids.map((id) => ({ classId: id, homeroom: Number(formData.get(`homeroom_${id}`)), co_teacher: Number(formData.get(`co_teacher_${id}`)), assistant: Number(formData.get(`assistant_${id}`)) }));
  const problem = await saveClassStaffing(entity.id, year.id, rows);
  refresh();
  back('/roster?tab=classes', problem, 'Class staffing saved for the year');
}

export async function copyStaffingAction(formData: FormData) {
  await guard('roster');
  const entity = await currentEntity();
  const n = await copyStaffing(entity.id, Number(formData.get('fromYearId')), (await currentYear()).id);
  refresh();
  back('/roster?tab=classes', null, n ? `${n} assignments carried forward` : 'Nothing to carry forward');
}

export async function saveDutiesAction(formData: FormData) {
  await guard('roster');
  const entity = await currentEntity();
  const termId = Number(formData.get('termId'));
  const grid = [...formData.entries()].filter(([k]) => k.startsWith('duty_')).map(([k, v]) => {
    const [, dutyId, weekday] = k.split('_');
    return { dutyId: Number(dutyId), weekday: Number(weekday), staffId: Number(v) };
  });
  await saveDuties(entity.id, termId, grid);
  refresh();
  back(`/roster?tab=duties&term=${termId}`, null, 'Duties saved for the term');
}

export async function addDutyAction(formData: FormData) {
  await guard('roster');
  const entity = await currentEntity();
  const termId = Number(formData.get('termId'));
  const problem = await addDuty(entity.id, termId, String(formData.get('name') ?? ''), String(formData.get('start') ?? ''), String(formData.get('end') ?? ''));
  refresh();
  back(`/roster?tab=duties&term=${termId}`, problem, 'Duty added. Now choose who does it each day');
}

export async function setCoverAction(formData: FormData) {
  await guard('roster');
  const entity = await currentEntity();
  const problem = await setCover(entity.id, Number(formData.get('classId')), String(formData.get('date') ?? ''), Number(formData.get('staffId')));
  refresh();
  back('/roster?tab=cover', problem, 'Cover saved. That person can take the class register on the day');
}
