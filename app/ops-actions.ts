'use server';

// Actions for daily operations: roll call, staff attendance, HR and stock.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { rollCallClasses } from '@/lib/access';
import { clock, saveRollCall, simulateRollCall, simulateStaffDay } from '@/lib/attendance';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { cancelLeave, decideLeave, registerAsInstructor, requestLeave } from '@/lib/hr';
import { moveStock, sellToChild } from '@/lib/stock';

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
  const allowed = await rollCallClasses(user, entity.id, (await currentYear()).id);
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
  const kind = formData.get('kind') === 'adjust' ? 'adjust' : 'receive';
  const problem = await moveStock(entity.id, Number(formData.get('itemId')), Number(formData.get('qty')), kind, String(formData.get('note') ?? ''), user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  back('/stock', problem, kind === 'receive' ? 'Delivery recorded' : 'Stock adjusted');
}

export async function sellAction(formData: FormData) {
  const user = await guard('stock');
  const entity = await currentEntity();
  const today = await demoToday();
  const lines = [1, 2, 3, 4].map((n) => ({ itemId: Number(formData.get(`item${n}`)), qty: Number(formData.get(`qty${n}`)) }));
  const r = await sellToChild(entity.id, Number(formData.get('childId')), lines, today, user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  if (r.invoiceId) redirect(user.role === 'admin' ? `/stock?msg=${encodeURIComponent('Sale recorded. An invoice with a QR code was created for the family')}` : `/invoices/${r.invoiceId}`);
  back('/stock', r.error);
}
