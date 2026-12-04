'use server';

// Actions for money decisions: credit notes, refunds, discounts, instalment plans,
// counter payments, family credit and approvals.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { guard, type User } from '@/lib/auth';
import { applyFamilyCredit, log } from '@/lib/collection';
import { currentEntity, demoToday } from '@/lib/context';
import { getDb } from '@/lib/db';
import {
  decideApproval, endDiscount, issueBillingNote, markRefundPaid, matchCounterDeposit, recordCounterPayment, requestCreditNote, requestDiscount,
  requestInstalmentPlan, requestRefund, setStaffChild, type Person,
} from '@/lib/finance';

const refresh = () => revalidatePath('/', 'layout');
const back = (path: string, problem: string | null | undefined, ok?: string) =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${problem ? `err=${encodeURIComponent(problem)}` : ok ? `msg=${encodeURIComponent(ok)}` : ''}`);
const clockTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
const person = (u: User): Person => ({ id: u.id, name: u.display_name, role: u.role });
const satang = (v: FormDataEntryValue | null) => Math.round(Number(String(v ?? '').replace(/,/g, '')) * 100) || 0;
const stamp = async () => `${await demoToday()} ${clockTime()}:00`;
const SENT = 'Sent for approval. It takes effect once someone else approves it';

export async function requestCreditNoteAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const invoiceId = Number(formData.get('invoiceId'));
  const lines = [...formData.entries()].filter(([k]) => k.startsWith('cn_')).map(([k, v]) => ({ invoiceLineId: Number(k.slice(3)), amount: satang(v) }));
  const problem = await requestCreditNote(entity.id, invoiceId, lines, String(formData.get('reason') ?? ''), person(user), await stamp());
  refresh();
  back(`/invoices/${invoiceId}`, problem, SENT);
}

export async function counterPaymentAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const invoiceId = Number(formData.get('invoiceId'));
  const problem = await recordCounterPayment(entity.id, invoiceId, satang(formData.get('amount')), String(formData.get('channel') ?? ''),
    String(formData.get('reference') ?? ''), await stamp(), user.display_name);
  refresh();
  back(String(formData.get('returnTo') || `/invoices/${invoiceId}`), problem, 'Payment recorded and receipt issued');
}

export async function applyCreditAction(formData: FormData) {
  await guard('billing');
  const entity = await currentEntity();
  const familyId = Number(formData.get('familyId'));
  const invoiceId = Number(formData.get('invoiceId'));
  const today = await demoToday();
  const db = await getDb();
  const used = await db.transaction(async (tx) => {
    const ok = (await tx.query<{ number: string }>('select number from invoice where id = $1 and entity_id = $2 and family_id = $3', [invoiceId, entity.id, familyId])).rows[0];
    if (!ok) return -1;
    const n = await applyFamilyCredit(tx, entity.id, familyId, invoiceId, today);
    if (n > 0) await log(tx, 'family_credit_used', ok.number, `THB ${(n / 100).toFixed(2)}`, entity.id);
    return n;
  });
  refresh();
  back(`/families/${familyId}?tab=invoices`, used < 0 ? 'Choose one of this family\'s invoices.' : used === 0 ? 'There is no credit to use, or nothing left to pay on that invoice.' : null, 'Family credit used on the invoice');
}

export async function requestRefundAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const familyId = Number(formData.get('familyId'));
  const problem = await requestRefund(entity.id, familyId, satang(formData.get('amount')), String(formData.get('method') ?? ''), String(formData.get('reason') ?? ''), person(user), await stamp());
  refresh();
  back(`/families/${familyId}?tab=credit`, problem, SENT);
}

export async function markRefundPaidAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const familyId = Number(formData.get('familyId'));
  const problem = await markRefundPaid(entity.id, Number(formData.get('refundId')), await demoToday(), String(formData.get('bankRef') ?? ''), user.display_name);
  refresh();
  back(`/families/${familyId}?tab=credit`, problem, 'Refund marked as paid');
}

export async function requestDiscountAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const familyId = Number(formData.get('familyId'));
  const percent = Number(formData.get('percent')) || null;
  const amount = satang(formData.get('amount')) || null;
  const problem = await requestDiscount(entity.id, {
    childId: Number(formData.get('childId')), kind: String(formData.get('kind') ?? ''), percent, amount, termId: Number(formData.get('termId')) || null,
  }, String(formData.get('reason') ?? ''), person(user), await stamp());
  refresh();
  back(`/families/${familyId}?tab=discounts`, problem, SENT);
}

export async function staffChildAction(formData: FormData) {
  const user = await guard('billing');
  if (user.role === 'finance') redirect('/?denied=1'); // a rule that cuts fees is set by a director, not by finance
  const entity = await currentEntity();
  await setStaffChild(entity.id, Number(formData.get('childId')), formData.get('value') === 'on');
  refresh();
  back(`/families/${Number(formData.get('familyId'))}?tab=discounts`, null, 'Staff-child rule updated. It applies from the next invoice');
}

export async function endDiscountAction(formData: FormData) {
  const user = await guard('billing');
  if (user.role === 'finance') redirect('/?denied=1');
  const entity = await currentEntity();
  await endDiscount(entity.id, Number(formData.get('entitlementId')));
  refresh();
  back(`/families/${Number(formData.get('familyId'))}?tab=discounts`, null, 'Discount ended. Invoices already issued are not changed');
}

export async function requestPlanAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const invoiceId = Number(formData.get('invoiceId'));
  const problem = await requestInstalmentPlan(entity.id, invoiceId, Number(formData.get('count')), String(formData.get('firstDue') ?? ''), String(formData.get('reason') ?? ''), person(user), await stamp());
  refresh();
  back(`/invoices/${invoiceId}`, problem, SENT);
}

export async function decideApprovalAction(formData: FormData) {
  const user = await guard('approvals');
  const approve = formData.get('decision') === 'approve';
  const problem = await decideApproval(Number(formData.get('approvalId')), approve, String(formData.get('note') ?? ''), person(user), user.entity_id, await demoToday(), await stamp());
  refresh();
  back('/approvals', problem, approve ? 'Approved and carried out' : 'Rejected');
}

export async function billingNoteAction(formData: FormData) {
  const user = await guard('billing');
  const entity = await currentEntity();
  const familyId = Number(formData.get('familyId'));
  const r = await issueBillingNote(entity.id, familyId, formData.getAll('invoice').map(Number).filter(Boolean), user.display_name, await demoToday());
  refresh();
  if (r.id) redirect(`/print/billing-note/${r.id}`);
  back(`/families/${familyId}?tab=invoices`, r.error);
}

export async function matchCounterDepositAction(formData: FormData) {
  await guard('billing');
  const entity = await currentEntity();
  const problem = await matchCounterDeposit(entity.id, Number(formData.get('lineId')), String(formData.get('channel') ?? ''));
  refresh();
  back('/collection', problem, 'Bank credit matched to the counter takings');
}
