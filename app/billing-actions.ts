'use server';

// Actions for bill setup and bundle issuing.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { guard } from '@/lib/auth';
import { addCharge, addFeeItem, removeCharge, saveChildBilling, savePrices, type PriceCell } from '@/lib/billing-setup';
import { runBilling } from '@/lib/collection';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { q } from '@/lib/db';
import { fmt } from '@/lib/money';

const refresh = () => revalidatePath('/', 'layout');
const go = (path: string, problem: string | null | undefined, ok: string) =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${problem ? `err=${encodeURIComponent(problem)}` : `msg=${encodeURIComponent(ok)}`}`);
const satang = (v: FormDataEntryValue | null) => Math.round(Number(String(v ?? '').replace(/,/g, '')) * 100) || 0;
const clockTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

export async function savePricesAction(formData: FormData) {
  await guard('billing_setup');
  const entity = await currentEntity();
  const year = await currentYear();
  const cells: PriceCell[] = [];
  const subsidies: { levelId: number; amount: number }[] = [];
  for (const [k, v] of formData.entries()) {
    const m = /^price_(\d+)_(\d+)$/.exec(k);
    if (m) cells.push({ levelId: Number(m[1]), feeItemId: Number(m[2]), amount: satang(v) });
    const s = /^subsidy_(\d+)$/.exec(k);
    if (s) subsidies.push({ levelId: Number(s[1]), amount: satang(v) });
  }
  const r = await savePrices(entity.id, year.id, cells, subsidies);
  refresh();
  go('/billing?tab=prices', r.error, r.changed ? `${r.changed} prices changed. Invoices already issued keep their old prices` : 'Nothing was changed');
}

export async function addFeeItemAction(formData: FormData) {
  await guard('billing_setup');
  const entity = await currentEntity();
  const problem = await addFeeItem(entity.id, {
    name: String(formData.get('name') ?? ''), type: String(formData.get('type') ?? ''), proratable: formData.get('proratable') === 'on', category: String(formData.get('category') ?? 'other'),
  });
  refresh();
  go('/billing?tab=prices', problem, 'Item added. Set its price for each level, then save');
}

export async function addChargeAction(formData: FormData) {
  const user = await guard('billing_setup');
  const entity = await currentEntity();
  const termId = Number(formData.get('termId'));
  const [scope, target] = String(formData.get('target') ?? '').split(':');
  const problem = await addCharge(entity.id, { termId, scope, targetId: Number(target), description: String(formData.get('description') ?? ''), amount: satang(formData.get('amount')) }, user.display_name, await demoToday());
  refresh();
  go(String(formData.get('returnTo') || `/billing?tab=charges&term=${termId}`), problem, 'Charge added. It goes on invoices not yet issued');
}

export async function removeChargeAction(formData: FormData) {
  await guard('billing_setup');
  const entity = await currentEntity();
  await removeCharge(entity.id, Number(formData.get('chargeId')));
  refresh();
  go(String(formData.get('returnTo') || '/billing?tab=charges'), null, 'Charge removed');
}

export async function saveChildBillingAction(formData: FormData) {
  const user = await guard('billing_setup');
  const entity = await currentEntity();
  const childId = Number(formData.get('childId'));
  const termId = Number(formData.get('termId'));
  const problem = await saveChildBilling(entity.id, childId, termId, formData.getAll('exclude').map(Number), formData.getAll('optional').map(Number), String(formData.get('reason') ?? ''), user.display_name);
  refresh();
  go(`/billing/child/${childId}?term=${termId}`, problem, 'Saved. The preview below shows the new bill');
}

/** Issue a bundle: the whole school, chosen levels, chosen classes, or one child. */
export async function issueBundleAction(formData: FormData) {
  const user = await guard('billing_setup');
  const entity = await currentEntity();
  const termId = Number(formData.get('termId'));
  const childId = Number(formData.get('childId')) || null;
  const today = await demoToday();
  let classIds: number[] | null = null;
  let label = 'one child';
  if (!childId) {
    classIds = formData.getAll('class').map(Number).filter(Boolean);
    if (classIds.length === 0) go(`/billing?tab=issue&term=${termId}`, 'Tick at least one class.', '');
    const names = await q<{ name: string }>('select name from class where id = any($1::int[]) and entity_id = $2 order by level_id, name', [classIds, entity.id]);
    const all = await q<{ n: number }>('select count(*) as n from class where entity_id = $1 and year_id = (select year_id from term where id = $2)', [entity.id, termId]);
    label = names.length === all[0].n ? 'whole school' : names.map((n) => n.name).join(', ');
  }
  const r = await runBilling(entity.id, termId, today, { childId, classIds }, user.display_name, label, `${today} ${clockTime()}:00`);
  refresh();
  if (childId) {
    const inv = await q<{ id: number }>("select id from invoice where child_id = $1 and term_id = $2 and kind = 'term'", [childId, termId]);
    redirect(inv[0] ? `/invoices/${inv[0].id}` : `/billing/child/${childId}?term=${termId}&err=${encodeURIComponent('Nothing to issue for this child in that term.')}`);
  }
  go(r.runId ? `/billing?tab=issue&term=${termId}&run=${r.runId}` : `/billing?tab=issue&term=${termId}`, r.created ? null : 'Nothing to issue: every child in the selection already has an invoice for this term.',
    `${r.created} invoices issued for ${label}, THB ${fmt(r.total)} in all`);
}
