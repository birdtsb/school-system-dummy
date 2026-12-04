// What each printed document contains, read from the records. The page under /print lays it out.

import { one, q } from './db';

export type School = { id: number; code: string; name_en: string; name_th: string; tax_id: string; biller_id: string; address: string | null; phone: string | null; email: string | null; licence_no: string | null };

export async function schoolOf(entityId: number): Promise<School> {
  return one<School>('select id, code, name_en, name_th, tax_id, biller_id, address, phone, email, licence_no from entity where id = $1', [entityId]);
}

export type InvoiceDoc = {
  id: number; entity_id: number; family_id: number; number: string; kind: string; issue_date: string; due_date: string; ref1: string; ref2: string; total: number; status: string;
  child: string; child_code: string; class_name: string | null; family: string; family_code: string; address: string | null; term: string; paid: number; credited: number;
  lines: { description: string; gross: number; discount: number; discount_reason: string | null; net: number }[];
};

export async function invoiceDoc(invoiceId: number): Promise<InvoiceDoc | null> {
  const inv = await one<Omit<InvoiceDoc, 'lines'>>(
    `select i.id, i.entity_id, i.family_id, i.number, i.kind, i.issue_date, i.due_date, i.ref1, i.ref2, i.total, i.status,
            c.name as child, c.code as child_code, cy.class_name, f.name as family, f.code as family_code, f.address, y.name || ' ' || t.name as term,
            invoice_paid(i.id) as paid, coalesce((select sum(n.total) from credit_note n where n.invoice_id = i.id), 0)::bigint as credited
       from invoice i join child c on c.id = i.child_id join family f on f.id = i.family_id join term t on t.id = i.term_id join academic_year y on y.id = t.year_id
       left join child_year cy on cy.child_id = c.id and cy.year_id = t.year_id
      where i.id = $1`, [invoiceId]);
  if (!inv) return null;
  const lines = await q<InvoiceDoc['lines'][number]>('select description, gross, discount, discount_reason, net from invoice_line where invoice_id = $1 order by id', [invoiceId]);
  return { ...inv, lines };
}

export type ReceiptDoc = {
  id: number; entity_id: number; family_id: number; number: string; issued_at: string; kind: string; channel: string; amount: number; bank_ref: string | null; reference: string | null; recorded_by: string | null;
  family: string; family_code: string; address: string | null; to_credit: number;
  invoices: { invoice: InvoiceDoc; applied: number; balance_after: number }[];
};

export async function receiptDoc(receiptId: number): Promise<ReceiptDoc | null> {
  const r = await one<Omit<ReceiptDoc, 'invoices'> & { payment_id: number }>(
    `select r.id, r.entity_id, p.family_id, r.number, r.issued_at, r.kind, p.channel, p.amount, p.bank_ref, p.reference, p.recorded_by, p.id as payment_id,
            f.name as family, f.code as family_code, f.address,
            coalesce((select sum(fc.amount) from family_credit fc where fc.payment_id = p.id and fc.amount > 0), 0)::bigint as to_credit
       from receipt r join payment p on p.id = r.payment_id join family f on f.id = p.family_id where r.id = $1`, [receiptId]);
  if (!r) return null;
  const allocs = await q<{ invoice_id: number; applied: number; settled_to_here: number }>(
    `select a.invoice_id, a.amount as applied,
            (select coalesce(sum(a2.amount), 0) from payment_allocation a2 where a2.invoice_id = a.invoice_id and a2.payment_id <= a.payment_id)::bigint as settled_to_here
       from payment_allocation a where a.payment_id = $1 order by a.id`, [r.payment_id]);
  const invoices = [];
  for (const a of allocs) {
    const invoice = await invoiceDoc(a.invoice_id);
    if (invoice) invoices.push({ invoice, applied: a.applied, balance_after: invoice.total - a.settled_to_here });
  }
  return { ...r, invoices };
}

export type BillingNoteDoc = {
  id: number; entity_id: number; number: string; issue_date: string; due_date: string; total: number; created_by: string; family: string; family_code: string; address: string | null;
  rows: { number: string; child: string; kind: string; term: string; issue_date: string; due_date: string; total: number; amount: number }[];
};

export async function billingNoteDoc(id: number): Promise<BillingNoteDoc | null> {
  const b = await one<Omit<BillingNoteDoc, 'rows'>>(
    `select b.id, b.entity_id, b.number, b.issue_date, b.due_date, b.total, b.created_by, f.name as family, f.code as family_code, f.address
       from billing_note b join family f on f.id = b.family_id where b.id = $1`, [id]);
  if (!b) return null;
  const rows = await q<BillingNoteDoc['rows'][number]>(
    `select i.number, c.name as child, i.kind, y.name || ' ' || t.name as term, i.issue_date, i.due_date, i.total, x.amount
       from billing_note_invoice x join invoice i on i.id = x.invoice_id join child c on c.id = i.child_id join term t on t.id = i.term_id join academic_year y on y.id = t.year_id
      where x.billing_note_id = $1 order by i.id`, [id]);
  return { ...b, rows };
}

export type GrnDoc = {
  id: number; entity_id: number; number: string; received_on: string; supplier: string; delivery_ref: string | null; note: string | null; received_by: string; pr: string | null; pr_description: string | null;
  lines: { sku: string; name: string; size: string | null; qty: number; unit_cost: number }[];
};

export async function grnDoc(id: number): Promise<GrnDoc | null> {
  const g = await one<Omit<GrnDoc, 'lines'>>(
    `select g.id, g.entity_id, g.number, g.received_on, g.supplier, g.delivery_ref, g.note, g.received_by, p.number as pr, p.description as pr_description
       from goods_receipt g left join purchase_request p on p.id = g.purchase_request_id where g.id = $1`, [id]);
  if (!g) return null;
  const lines = await q<GrnDoc['lines'][number]>(
    'select i.sku, i.name, i.size, l.qty, l.unit_cost from goods_receipt_line l join stock_item i on i.id = l.item_id where l.goods_receipt_id = $1 order by l.id', [id]);
  return { ...g, lines };
}

export type CreditNoteDoc = {
  id: number; entity_id: number; number: string; issue_date: string; reason: string; total: number; invoice_number: string; invoice_id: number;
  child: string; child_code: string; family: string; family_code: string; address: string | null; approved_by: string | null; requested_by: string | null;
  lines: { description: string; amount: number }[];
};

export async function creditNoteDoc(id: number): Promise<CreditNoteDoc | null> {
  const n = await one<Omit<CreditNoteDoc, 'lines'>>(
    `select n.id, n.entity_id, n.number, n.issue_date, n.reason, n.total, i.number as invoice_number, i.id as invoice_id, c.name as child, c.code as child_code,
            f.name as family, f.code as family_code, f.address, a.decided_by as approved_by, a.requested_by
       from credit_note n join invoice i on i.id = n.invoice_id join child c on c.id = i.child_id join family f on f.id = n.family_id
       left join approval_request a on a.id = n.approval_id where n.id = $1`, [id]);
  if (!n) return null;
  const lines = await q<CreditNoteDoc['lines'][number]>('select description, amount from credit_note_line where credit_note_id = $1 order by id', [id]);
  return { ...n, lines };
}
