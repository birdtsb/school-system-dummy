// Settings as properties. Every rule the school can change is one entry in PROPERTIES:
// which group it belongs to, what kind of value it is, its unit, its default, whether each
// school sets its own, and who may change it. The settings screen is drawn from this list,
// and the code reads rules through rulesFor(), never from a constant.
//
// DUMMY DEFAULTS. The values are placeholders until the school confirms its own.

import type { Role } from './apps';
import { log } from './collection';
import { getDb, type Queryable } from './db';

export type PropKind = 'money' | 'percent' | 'number' | 'days' | 'time' | 'text' | 'longtext';
export type Editor = 'owner' | 'leaders';

export const GROUPS = {
  billing: { name: 'Fees and billing rules', blurb: 'How an invoice is worked out from the price list.' },
  collection: { name: 'Collection and payments', blurb: 'Instalments, card payments and reminders.' },
  approvals: { name: 'Approval limits', blurb: 'Who may approve what. Only the owner changes these.' },
  programmes: { name: 'Clubs and programmes', blurb: 'Rules shared by clubs, after-school care, holiday daycare and camps.' },
  people: { name: 'Attendance and HR', blurb: 'Clock-in and leave rules. Leave types are edited below.' },
  purchasing: { name: 'Purchasing and stock', blurb: 'Petty cash and stock defaults.' },
  documents: { name: 'Documents', blurb: 'Numbering and the wording printed on documents.' },
} as const;
export type GroupKey = keyof typeof GROUPS;

export type PropDef = {
  key: string; group: GroupKey; label: string; help: string; kind: PropKind; default: string;
  perSchool: boolean; // true: each school has its own value; false: one value for both
  editor: Editor; min?: number; max?: number;
};

const p = (key: string, group: GroupKey, label: string, help: string, kind: PropKind, def: string, extra: Partial<PropDef> = {}): PropDef =>
  ({ key, group, label, help, kind, default: def, perSchool: true, editor: 'leaders', ...extra });

export const PROPERTIES: PropDef[] = [
  p('billing.sibling_discount_pct', 'billing', 'Sibling discount', 'Taken off tuition for the second child onwards.', 'percent', '5'),
  p('billing.staff_child_discount_pct', 'billing', 'Staff child discount', 'Taken off tuition for a child of a member of staff.', 'percent', '30'),
  p('billing.proration_rounding', 'billing', 'Round a part-term fee to the nearest', 'Used when a child starts after the term has begun.', 'money', '100', { min: 1 }),
  p('billing.late_issue_days', 'billing', 'Days to pay a late-issued term invoice', 'When an invoice is issued after the term due date, it falls due this many days later.', 'days', '7', { min: 1, max: 90 }),
  p('billing.other_invoice_days', 'billing', 'Days to pay a shop or programme invoice', 'Counted from the day the invoice is issued.', 'days', '7', { min: 0, max: 90 }),

  p('collection.max_instalments', 'collection', 'Most instalments in a plan', 'A plan splits what is owed into equal monthly parts.', 'number', '6', { min: 2, max: 12 }),
  p('collection.card_fee_limit_pct', 'collection', 'Largest card fee accepted', 'A card settlement short by more than this is not matched as a fee.', 'percent', '3'),

  p('approvals.finance_discount_pct', 'approvals', 'Finance approves a discount up to', 'A larger percentage, or any fixed amount, goes to a director.', 'percent', '5', { editor: 'owner' }),
  p('approvals.finance_credit_note_limit', 'approvals', 'Finance approves a credit note up to', 'A larger credit note goes to a director.', 'money', '5000', { editor: 'owner' }),
  p('approvals.director_purchase_limit', 'approvals', 'A director approves a purchase up to', 'A larger purchase goes to the owner.', 'money', '20000', { editor: 'owner' }),
  p('approvals.petty_cash_limit', 'approvals', 'Petty cash without a purchase request up to', 'Anything larger needs a purchase request first.', 'money', '1000', { editor: 'owner' }),

  p('programmes.proration_rounding', 'programmes', 'Round a part-term programme fee to the nearest', 'Used when a child joins after the first session.', 'money', '100', { min: 1 }),
  p('programmes.default_capacity', 'programmes', 'Usual number of children per slot', 'Offered when a new programme is set up.', 'number', '10', { min: 1, max: 200 }),

  p('people.late_after', 'people', 'Clock-in counts as late after', 'Applies to staff attendance.', 'time', '08:00'),
  p('people.unpaid_leave_divisor', 'people', 'A day of unpaid leave deducts base pay divided by', 'Thirty means one thirtieth of the month for each day.', 'number', '30', { min: 20, max: 31 }),

  p('stock.reorder_level', 'purchasing', 'Usual reorder level for a new item', 'An item at or under its level is shown as low.', 'number', '10', { min: 0 }),

  p('documents.prefix_invoice', 'documents', 'Invoice number prefix', 'Printed as school code, prefix, year and running number.', 'text', 'INV', { perSchool: false, editor: 'owner' }),
  p('documents.prefix_receipt', 'documents', 'Receipt number prefix', '', 'text', 'RV', { perSchool: false, editor: 'owner' }),
  p('documents.prefix_billing_note', 'documents', 'Billing note number prefix', '', 'text', 'BL', { perSchool: false, editor: 'owner' }),
  p('documents.prefix_grn', 'documents', 'Goods received note prefix', '', 'text', 'GRN', { perSchool: false, editor: 'owner' }),
  p('documents.prefix_credit_note', 'documents', 'Credit note number prefix', '', 'text', 'CN', { perSchool: false, editor: 'owner' }),
  p('documents.signatory', 'documents', 'Signs receipts', 'Printed under the signature line on receipts and billing notes.', 'text', 'Finance officer'),
  p('documents.invoice_terms', 'documents', 'Terms printed on invoices and billing notes', 'One condition per line.', 'longtext',
    'Please pay by the due date by scanning the QR code with any Thai banking app.\nA payment made by QR is matched to this invoice automatically and a receipt is issued.\nFees are not refundable once the term has begun, except as set out in the parent handbook.'),
  p('documents.receipt_note', 'documents', 'Note printed on receipts', '', 'longtext',
    'This receipt is issued by the school system. A cheque or transfer is valid once the bank has confirmed it.'),
];

const BY_KEY = new Map(PROPERTIES.map((d) => [d.key, d]));

/** The rules in the units the code uses: satang for money, plain numbers for the rest. */
export type Rules = {
  siblingDiscountPct: number; staffChildDiscountPct: number; prorationRounding: number; lateIssueDays: number; otherInvoiceDays: number;
  maxInstalments: number; cardFeeLimitPct: number;
  financeDiscountPct: number; financeCreditNoteLimit: number; directorPurchaseLimit: number; pettyCashLimit: number;
  programmeRounding: number; defaultCapacity: number;
  lateAfter: string; unpaidLeaveDivisor: number; reorderLevel: number;
  prefix: { invoice: string; receipt: string; billingNote: string; grn: string; creditNote: string };
  signatory: string; invoiceTerms: string; receiptNote: string;
};

/** Turn stored text values into rules. Anything missing or unreadable falls back to its default. */
export function buildRules(values: Record<string, string>): Rules {
  const raw = (key: string) => values[key] ?? BY_KEY.get(key)!.default;
  const num = (key: string) => { const n = Number(raw(key)); return Number.isFinite(n) ? n : Number(BY_KEY.get(key)!.default); };
  const money = (key: string) => Math.round(num(key) * 100);
  return {
    siblingDiscountPct: num('billing.sibling_discount_pct'), staffChildDiscountPct: num('billing.staff_child_discount_pct'),
    prorationRounding: money('billing.proration_rounding'), lateIssueDays: num('billing.late_issue_days'), otherInvoiceDays: num('billing.other_invoice_days'),
    maxInstalments: num('collection.max_instalments'), cardFeeLimitPct: num('collection.card_fee_limit_pct'),
    financeDiscountPct: num('approvals.finance_discount_pct'), financeCreditNoteLimit: money('approvals.finance_credit_note_limit'),
    directorPurchaseLimit: money('approvals.director_purchase_limit'), pettyCashLimit: money('approvals.petty_cash_limit'),
    programmeRounding: money('programmes.proration_rounding'), defaultCapacity: num('programmes.default_capacity'),
    lateAfter: raw('people.late_after'), unpaidLeaveDivisor: num('people.unpaid_leave_divisor'), reorderLevel: num('stock.reorder_level'),
    prefix: {
      invoice: raw('documents.prefix_invoice'), receipt: raw('documents.prefix_receipt'), billingNote: raw('documents.prefix_billing_note'),
      grn: raw('documents.prefix_grn'), creditNote: raw('documents.prefix_credit_note'),
    },
    signatory: raw('documents.signatory'), invoiceTerms: raw('documents.invoice_terms'), receiptNote: raw('documents.receipt_note'),
  };
}

export const DEFAULT_RULES: Rules = buildRules({});

/** A school's own value wins over the shared value, which wins over the default. */
export async function settingValues(tx: Queryable, entityId: number): Promise<Record<string, string>> {
  const rows = (await tx.query<{ key: string; value: string }>(
    'select key, value from setting_value where scope in (0, $1) order by scope', [entityId])).rows;
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value; // scope 0 first, so the school's row overwrites it
  return out;
}

export async function rulesFor(tx: Queryable, entityId: number): Promise<Rules> {
  return buildRules(await settingValues(tx, entityId));
}

export function canEditProperty(role: Role, def: PropDef): boolean {
  return role === 'owner' || (role === 'director' && def.editor === 'leaders');
}

/** Check one value against its kind. Returns the value as it should be stored, or a problem. */
export function checkValue(def: PropDef, input: string): { value?: string; error?: string } {
  const text = input.trim();
  if (def.kind === 'text') {
    if (!text) return { error: `${def.label}: a value is required.` };
    if (def.key.startsWith('documents.prefix_') && !/^[A-Z]{2,5}$/.test(text)) return { error: `${def.label}: use 2 to 5 capital letters.` };
    return { value: text };
  }
  if (def.kind === 'longtext') return { value: text };
  if (def.kind === 'time') return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? { value: text } : { error: `${def.label}: enter a time as HH:MM.` };
  const n = Number(text.replace(/,/g, ''));
  if (text === '' || !Number.isFinite(n)) return { error: `${def.label}: enter a number.` };
  const whole = def.kind === 'number' || def.kind === 'days';
  if (whole && !Number.isInteger(n)) return { error: `${def.label}: enter a whole number.` };
  const min = def.min ?? 0;
  const max = def.max ?? (def.kind === 'percent' ? 100 : Number.MAX_SAFE_INTEGER);
  if (n < min || n > max) return { error: `${def.label}: must be between ${min} and ${def.kind === 'percent' || def.max ? max : 'any larger number'}.` };
  return { value: String(n) };
}

/** Save the properties a person submitted and may edit. Each change goes to the audit log with its old value. */
export async function saveSettings(entityId: number, role: Role, by: string, submitted: Record<string, string>, now: string): Promise<{ changed: number; error?: string }> {
  const cleaned: { def: PropDef; value: string }[] = [];
  for (const [key, input] of Object.entries(submitted)) {
    const def = BY_KEY.get(key);
    if (!def || !canEditProperty(role, def)) continue;
    const r = checkValue(def, input);
    if (r.error) return { changed: 0, error: r.error };
    cleaned.push({ def, value: r.value! });
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    const current = await settingValues(tx, entityId);
    let changed = 0;
    for (const { def, value } of cleaned) {
      const before = current[def.key] ?? def.default;
      if (before === value) continue;
      const scope = def.perSchool ? entityId : 0;
      await tx.query(
        `insert into setting_value (key, scope, value, updated_by, updated_at) values ($1, $2, $3, $4, $5)
         on conflict (key, scope) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [def.key, scope, value, by, now]);
      const short = (v: string) => (v.length > 60 ? `${v.slice(0, 57)}...` : v).replace(/\n/g, ' / ');
      await log(tx, 'setting_changed', def.label, `${short(before)} -> ${short(value)}${def.perSchool ? '' : ' (both schools)'}`, entityId);
      changed++;
    }
    return { changed };
  });
}
