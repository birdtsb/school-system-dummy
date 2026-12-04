// Invoice run, payment posting, bank import and matching (spec sections 7 and 8).

import { computeInvoiceLines, invoiceTotal, type Line, type PricedItem } from './billing';
import { getDb, type Queryable } from './db';
import { addDays } from './money';

// DUMMY RULE: an invoice issued after the term's due date falls due this many days after issue.
const LATE_ISSUE_DAYS = 7;

export async function nextNumber(tx: Queryable, entityId: number, docType: 'invoice' | 'receipt' | 'application' | 'lead' | 'letter'): Promise<number> {
  const r = await tx.query<{ n: number }>(
    `insert into document_sequence (entity_id, doc_type, next_no) values ($1, $2, 2)
     on conflict (entity_id, doc_type) do update set next_no = document_sequence.next_no + 1
     returning next_no - 1 as n`,
    [entityId, docType]);
  return r.rows[0].n;
}

export async function log(tx: Queryable, action: string, subject: string, detail = ''): Promise<void> {
  await tx.query('insert into audit_log (action, subject, detail) values ($1, $2, $3)', [action, subject, detail]);
}

// ---------------------------------------------------------------- invoice run

type ToBill = {
  child_id: number; family_id: number; code: string; level_id: number; start_date: string;
  subsidy_eligible: boolean; is_new: boolean; sibling_rank: number; prior_invoices: number;
};
type TermRow = { id: number; year_id: number; year_name: string; seq: number; name: string; start_date: string; end_date: string; teaching_weeks: number; due_date: string };

const TERM_SQL = 'select t.*, y.name as year_name from term t join academic_year y on y.id = t.year_id';

// child_year gives the child's current class in that year and the date they first joined it,
// so a class move mid-year does not restart proration.
const TO_BILL_SQL = `
  select c.id as child_id, c.family_id, c.code, cy.level_id, cy.joined_date as start_date, c.subsidy_eligible, c.is_new, c.sibling_rank,
         (select count(*) from invoice i where i.child_id = c.id and i.kind = 'term') as prior_invoices
    from child c
    join child_year cy on cy.child_id = c.id and cy.status = 'active'`;

/** Price list, optional choices and subsidy for one child, run through the billing rules. */
async function linesForChild(tx: Queryable, entityId: number, term: TermRow, c: ToBill): Promise<Line[]> {
  const items = (await tx.query<PricedItem>(
    `select f.id as "feeItemId", f.code, f.name, f.type, f.proratable, f.declared_category as "declaredCategory", p.amount
       from price_list p join fee_item f on f.id = p.fee_item_id
      where p.entity_id = $1 and p.year_id = $2 and p.level_id = $3 order by f.id`,
    [entityId, term.year_id, c.level_id])).rows;
  const optional = (await tx.query<{ fee_item_id: number }>(
    'select fee_item_id from fee_assignment where child_id = $1', [c.child_id])).rows.map((r) => r.fee_item_id);
  const subsidy = (await tx.query<{ amount: number }>(
    'select amount from subsidy_rate where entity_id = $1 and year_id = $2 and level_id = $3',
    [entityId, term.year_id, c.level_id])).rows[0]?.amount ?? 0;
  return computeInvoiceLines({
    items, optionalItemIds: optional, firstInvoice: c.is_new && c.prior_invoices === 0,
    termStart: term.start_date, termWeeks: term.teaching_weeks, startDate: c.start_date,
    siblingRank: c.sibling_rank, subsidyEligible: c.subsidy_eligible, subsidyAmount: subsidy,
  });
}

/** The first term a child attends: the earliest term that has not ended by their start date. */
export async function firstTermFor(tx: Queryable, startDate: string): Promise<TermRow | undefined> {
  return (await tx.query<TermRow>(`${TERM_SQL} where t.end_date >= $1::date order by t.start_date limit 1`, [startDate])).rows[0];
}

/** What the first invoice would contain, without issuing anything. */
export async function previewFirstInvoice(entityId: number, childId: number): Promise<{ term: TermRow; lines: Line[]; total: number } | null> {
  const db = await getDb();
  const first = (await db.query<{ d: string | null }>('select min(start_date)::text as d from enrolment where child_id = $1 and entity_id = $2', [childId, entityId])).rows[0];
  if (!first?.d) return null;
  const term = await firstTermFor(db, first.d);
  if (!term) return null;
  const c = (await db.query<ToBill>(`${TO_BILL_SQL} where c.entity_id = $1 and c.id = $2 and cy.year_id = $3`, [entityId, childId, term.year_id])).rows[0];
  if (!c) return null;
  const lines = await linesForChild(db, entityId, term, c);
  return { term, lines, total: invoiceTotal(lines) };
}

/**
 * B1: one invoice per child per term. Bills every child enrolled in the term's year, skipping
 * children already invoiced and children who join after the term ends. Pass childId to bill one child.
 */
export async function generateInvoices(entityId: number, termId: number, issueDate: string, childId: number | null = null): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [entityId])).rows[0];
    const term = (await tx.query<TermRow>(`${TERM_SQL} where t.id = $1`, [termId])).rows[0];
    const yy = term.year_name.slice(-2);
    const children = (await tx.query<ToBill>(
      `${TO_BILL_SQL}
        where c.entity_id = $1
          and cy.year_id = $5
          and ($3::int is null or c.id = $3)
          and cy.joined_date <= $4::date
          and not exists (select 1 from invoice i where i.child_id = c.id and i.term_id = $2 and i.kind = 'term')
        order by c.code`, [entityId, termId, childId, term.end_date, term.year_id])).rows;

    let created = 0;
    for (const c of children) {
      const lines = await linesForChild(tx, entityId, term, c);
      const seq = await nextNumber(tx, entityId, 'invoice');
      const number = `${entity.code}-INV-${yy}-${String(seq).padStart(5, '0')}`;
      const ref2 = `${yy}${term.seq}${String(seq).padStart(5, '0')}`;
      const inv = await tx.query<{ id: number }>(
        `insert into invoice (entity_id, family_id, child_id, term_id, number, issue_date, due_date, ref1, ref2, total)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [entityId, c.family_id, c.child_id, termId, number, issueDate, term.due_date > issueDate ? term.due_date : addDays(issueDate, LATE_ISSUE_DAYS), c.code, ref2, invoiceTotal(lines)]);
      for (const l of lines) {
        await tx.query(
          `insert into invoice_line (invoice_id, fee_item_id, kind, description, unit_price, proration_num, proration_den, gross, discount, discount_reason, net)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [inv.rows[0].id, l.feeItemId, l.kind, l.description, l.unitPrice, l.prorationNum, l.prorationDen, l.gross, l.discount, l.discountReason, l.net]);
      }
      created++;
    }
    await log(tx, 'invoice_run', `entity ${entityId} term ${termId}`, `${created} invoices`);
    return created;
  });
}

// ------------------------------------------------------------ posting payments

async function outstanding(tx: Queryable, invoiceId: number): Promise<number> {
  const r = await tx.query<{ due: number }>(
    `select i.total - coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)::bigint as due
       from invoice i where i.id = $1`, [invoiceId]);
  return r.rows[0].due;
}

type PostArgs = {
  entityId: number; familyId: number; invoiceId: number; amount: number;
  channel: 'bill_payment' | 'transfer' | 'cash'; paidAt: string; bankRef: string | null;
};

/** B5 and B8: allocate to the named invoice; anything over becomes family credit. One receipt per payment. */
export async function postPayment(tx: Queryable, a: PostArgs): Promise<number> {
  const pay = await tx.query<{ id: number }>(
    `insert into payment (entity_id, family_id, paid_at, amount, channel, bank_ref) values ($1, $2, $3, $4, $5, $6) returning id`,
    [a.entityId, a.familyId, a.paidAt, a.amount, a.channel, a.bankRef]);
  const paymentId = pay.rows[0].id;

  const due = await outstanding(tx, a.invoiceId);
  const toInvoice = Math.min(a.amount, Math.max(due, 0));
  if (toInvoice > 0) {
    await tx.query('insert into payment_allocation (payment_id, invoice_id, amount) values ($1, $2, $3)', [paymentId, a.invoiceId, toInvoice]);
  }
  if (a.amount > toInvoice) {
    await tx.query('insert into family_credit (entity_id, family_id, payment_id, amount) values ($1, $2, $3, $4)',
      [a.entityId, a.familyId, paymentId, a.amount - toInvoice]);
  }
  await tx.query(`update invoice set status = $2 where id = $1`, [a.invoiceId, due - toInvoice <= 0 ? 'paid' : 'part_paid']);

  const entity = (await tx.query<{ code: string }>('select code from entity where id = $1', [a.entityId])).rows[0];
  const seq = await nextNumber(tx, a.entityId, 'receipt');
  await tx.query('insert into receipt (entity_id, payment_id, number, issued_at) values ($1, $2, $3, $4)',
    [a.entityId, paymentId, `${entity.code}-RC-27-${String(seq).padStart(5, '0')}`, a.paidAt]);
  return paymentId;
}

// ------------------------------------------------------------------ bank import

export type BillPaymentRow = { paidAt: string; amount: number; ref1: string; ref2: string; payingBank: string; bankRef: string };
export type StatementRow = { txnAt: string; amount: number; description: string; bankRef: string | null };
export type ImportResult = { batch: number; billPayments: number; autoMatched: number; exceptions: number };

/**
 * Import one day's bill-payment report and bank statement for an entity.
 * - A report line whose Ref1/Ref2 names an invoice posts a payment and a receipt automatically.
 * - A statement credit backed by such a line is confirmed by reference.
 * - Everything else waits in the exception queue as an unidentified receipt.
 */
export async function importBankDay(entityId: number, report: BillPaymentRow[], statement: StatementRow[]): Promise<ImportResult> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const b = await tx.query<{ value: string }>(
      "update app_setting set value = (value::int + 1)::text where key = 'next_batch' returning (value::int - 1)::text as value");
    const batch = Number(b.rows[0].value);
    let autoMatched = 0;

    for (const row of report) {
      const inv = (await tx.query<{ id: number; family_id: number }>(
        'select id, family_id from invoice where entity_id = $1 and ref1 = $2 and ref2 = $3', [entityId, row.ref1, row.ref2])).rows[0];
      let paymentId: number | null = null;
      if (inv) {
        paymentId = await postPayment(tx, {
          entityId, familyId: inv.family_id, invoiceId: inv.id, amount: row.amount,
          channel: 'bill_payment', paidAt: row.paidAt, bankRef: row.bankRef,
        });
        autoMatched++;
      }
      await tx.query(
        `insert into bill_payment_line (entity_id, batch, paid_at, amount, ref1, ref2, paying_bank, bank_ref, payment_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [entityId, batch, row.paidAt, row.amount, row.ref1, row.ref2, row.payingBank, row.bankRef, paymentId]);
    }

    let exceptions = 0;
    for (const row of statement) {
      const line = await tx.query<{ id: number }>(
        `insert into bank_statement_line (entity_id, batch, txn_at, amount, description, bank_ref) values ($1, $2, $3, $4, $5, $6) returning id`,
        [entityId, batch, row.txnAt, row.amount, row.description, row.bankRef]);
      const backing = row.bankRef
        ? (await tx.query<{ payment_id: number | null }>(
          'select payment_id from bill_payment_line where entity_id = $1 and bank_ref = $2', [entityId, row.bankRef])).rows[0]
        : undefined;
      if (backing?.payment_id) {
        await tx.query("insert into statement_match values ($1, $2, $3, 'reference')", [line.rows[0].id, backing.payment_id, row.amount]);
        await tx.query("update bank_statement_line set classification = 'receipt' where id = $1", [line.rows[0].id]);
      } else {
        exceptions++;
      }
    }
    await log(tx, 'bank_import', `entity ${entityId} batch ${batch}`, `${autoMatched} auto-matched, ${exceptions} exceptions`);
    return { batch, billPayments: report.length, autoMatched, exceptions };
  });
}

/** Finance confirms a suggested match: the credit becomes a transfer payment against the invoice. */
export async function matchStatementLine(entityId: number, lineId: number, invoiceId: number): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const line = (await tx.query<{ amount: number; txn_at: string; bank_ref: string | null; classification: string }>(
      'select * from bank_statement_line where id = $1 and entity_id = $2', [lineId, entityId])).rows[0];
    const inv = (await tx.query<{ family_id: number; total: number }>(
      'select family_id, total from invoice where id = $1 and entity_id = $2', [invoiceId, entityId])).rows[0];
    if (!line || !inv || line.classification !== 'unmatched') return;
    const due = await outstanding(tx, invoiceId);
    const paymentId = await postPayment(tx, {
      entityId, familyId: inv.family_id, invoiceId, amount: line.amount, channel: 'transfer', paidAt: line.txn_at, bankRef: line.bank_ref,
    });
    await tx.query('insert into statement_match values ($1, $2, $3, $4)', [lineId, paymentId, line.amount, line.amount === due ? 'amount' : 'manual']);
    await tx.query("update bank_statement_line set classification = 'receipt' where id = $1", [lineId]);
    await log(tx, 'manual_match', `statement line ${lineId}`, `invoice ${invoiceId}`);
  });
}

export async function markNonReceipt(entityId: number, lineId: number, note: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.query(
      "update bank_statement_line set classification = 'non_receipt', note = $3 where id = $1 and entity_id = $2 and classification = 'unmatched'",
      [lineId, entityId, note]);
    await log(tx, 'non_receipt', `statement line ${lineId}`, note);
  });
}

// --------------------------------------------------------- simulated bank files

type OpenInvoice = { id: number; ref1: string; ref2: string; due: number };

/**
 * Invent one day of bank files for an entity. This stands in for BBL's real
 * bill-payment report and statement export until their formats are known.
 */
export async function simulateBankDay(entityId: number, day: string): Promise<ImportResult | null> {
  const db = await getDb();
  const open = (await db.query<OpenInvoice>(
    `select * from (
       select i.id, i.ref1, i.ref2,
              i.total - coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)::bigint as due
         from invoice i where i.entity_id = $1) x
      where due > 0 order by random()`, [entityId])).rows;
  if (open.length === 0) return null;

  const banks = ['BBL', 'KBANK', 'SCB', 'KTB', 'BAY', 'TTB'];
  const stamp = () => `${day} ${String(8 + Math.floor(Math.random() * 12)).padStart(2, '0')}:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}:00`;
  const ref = () => `TX${day.replaceAll('-', '')}${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;

  const report: BillPaymentRow[] = [];
  const statement: StatementRow[] = [];
  const byQr = open.slice(0, Math.max(1, Math.ceil(open.length * 0.4)));
  const byTransfer = open.slice(byQr.length, byQr.length + Math.min(3, open.length - byQr.length));

  byQr.forEach((inv, n) => {
    let amount = inv.due;
    if (n === 1 && inv.due > 2_000_00) amount = Math.round(inv.due / 2 / 100) * 100; // a part payment
    if (n === 2) amount = inv.due + 500_00; // an overpayment
    const row = { paidAt: stamp(), amount, ref1: inv.ref1, ref2: inv.ref2, payingBank: banks[n % banks.length], bankRef: ref() };
    report.push(row);
    statement.push({ txnAt: row.paidAt, amount, description: `BILL PAYMENT ${row.ref1}/${row.ref2} ${row.payingBank}`, bankRef: row.bankRef });
  });

  // A QR scanned with a reference the system does not know.
  const stray = { paidAt: stamp(), amount: 12_345_00, ref1: '99999', ref2: '2799999', payingBank: 'KBANK', bankRef: ref() };
  report.push(stray);
  statement.push({ txnAt: stray.paidAt, amount: stray.amount, description: `BILL PAYMENT ${stray.ref1}/${stray.ref2} KBANK`, bankRef: stray.bankRef });

  // Plain transfers with no reference: parents who ignored the QR.
  for (const inv of byTransfer) {
    statement.push({ txnAt: stamp(), amount: inv.due, description: `TRANSFER FROM XXX-X-X${Math.floor(1000 + Math.random() * 9000)}-X`, bankRef: null });
  }
  statement.push({ txnAt: stamp(), amount: 7_777_00, description: 'TRANSFER FROM XXX-X-X4821-X', bankRef: null });
  statement.push({ txnAt: `${day} 23:59:00`, amount: 18_42, description: 'INTEREST', bankRef: null });

  return importBankDay(entityId, report, statement);
}

/** Dummy only: one parent scans the QR on one invoice and pays what is outstanding. */
export async function simulateQrPayment(entityId: number, invoiceId: number, day: string): Promise<ImportResult | null> {
  const db = await getDb();
  const inv = (await db.query<OpenInvoice>(
    `select i.id, i.ref1, i.ref2,
            i.total - coalesce((select sum(a.amount) from payment_allocation a where a.invoice_id = i.id), 0)::bigint as due
       from invoice i where i.entity_id = $1 and i.id = $2`, [entityId, invoiceId])).rows[0];
  if (!inv || inv.due <= 0) return null;
  const bankRef = `TX${day.replaceAll('-', '')}${Math.floor(Math.random() * 1e8).toString().padStart(8, '0')}`;
  const paidAt = `${day} 12:00:00`;
  return importBankDay(entityId,
    [{ paidAt, amount: inv.due, ref1: inv.ref1, ref2: inv.ref2, payingBank: 'KBANK', bankRef }],
    [{ txnAt: paidAt, amount: inv.due, description: `BILL PAYMENT ${inv.ref1}/${inv.ref2} KBANK`, bankRef }]);
}
