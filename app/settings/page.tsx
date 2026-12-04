import Link from 'next/link';
import { addHolidayAction, removeHolidayAction, saveLeaveTypesAction, savePropertiesAction, saveSchoolAction, saveTermAction } from '../settings-actions';
import { pickTab, Tabs } from '@/components/Tabs';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear } from '@/lib/context';
import { getDb, q } from '@/lib/db';
import { canEditProperty, GROUPS, PROPERTIES, settingValues, type GroupKey, type PropDef } from '@/lib/settings';

export const dynamic = 'force-dynamic';

const TABS = ['school', 'year', 'rules', 'approvals', 'documents'] as const;
const TAB_GROUPS: Record<string, GroupKey[]> = { rules: ['billing', 'collection', 'programmes', 'people', 'purchasing'], approvals: ['approvals'], documents: ['documents'] };
const UNIT: Record<string, string> = { money: 'THB', percent: '%', days: 'days', number: '', time: '', text: '', longtext: '' };

type Term = { id: number; name: string; seq: number; start_date: string; end_date: string; teaching_weeks: number; due_date: string; invoices: number };
type Closure = { id: number; title: string; start_date: string; end_date: string; created_by: string };
type LeaveType = { id: number; name: string; paid: boolean; days: number };

export default async function Settings({ searchParams }: { searchParams: Promise<{ tab?: string; msg?: string; err?: string }> }) {
  const user = await guard('settings');
  const sp = await searchParams;
  const tab = pickTab(sp.tab, TABS);
  const entity = await currentEntity();
  const year = await currentYear();
  const leader = ['owner', 'director'].includes(user.role);
  const values = await settingValues(await getDb(), entity.id);
  const stored = await q<{ key: string; scope: number; updated_by: string | null; updated_at: string | null }>(
    'select key, scope, updated_by, updated_at from setting_value where scope in (0, $1)', [entity.id]);
  const lastChange = (key: string) => stored.filter((s) => s.key === key).sort((a, b) => b.scope - a.scope)[0];

  const school = (await q<{ name_en: string; name_th: string; tax_id: string; biller_id: string; bank_account: string; address: string | null; phone: string | null; email: string | null; licence_no: string | null }>(
    'select * from entity where id = $1', [entity.id]))[0];
  const terms = tab === 'year' ? await q<Term>(
    `select t.id, t.name, t.seq, t.start_date, t.end_date, t.teaching_weeks, t.due_date,
            (select count(*) from invoice i where i.term_id = t.id and i.kind = 'term') as invoices
       from term t where t.year_id = $1 order by t.seq`, [year.id]) : [];
  const closures = tab === 'year' ? await q<Closure>(
    `select e.id, e.title, e.start_date, e.end_date, e.created_by from calendar_event e
      where e.entity_id = $1 and e.closes_school
        and e.end_date >= (select min(start_date) - 60 from term where year_id = $2) and e.start_date <= (select max(end_date) + 60 from term where year_id = $2)
      order by e.start_date`, [entity.id, year.id]) : [];
  const leaveTypes = tab === 'rules' ? await q<LeaveType>('select id, name, paid, days_per_year::float as days from leave_type order by id') : [];

  const Field = ({ d }: { d: PropDef }) => {
    const value = values[d.key] ?? d.default;
    const can = canEditProperty(user.role, d);
    const changed = value !== d.default;
    const last = lastChange(d.key);
    return (
      <div className="prop">
        <div>
          <div className="prop-name">{d.label} {!d.perSchool && <span className="pill info">both schools</span>} {changed && <span className="pill warn">changed</span>}</div>
          {d.help && <div className="prop-help">{d.help}</div>}
          <div className="prop-help">
            Default: {d.kind === 'longtext' ? 'standard wording' : `${d.default}${UNIT[d.kind] ? ` ${UNIT[d.kind]}` : ''}`}
            {last?.updated_by && <> · last changed by {last.updated_by} on {last.updated_at?.slice(0, 10)}</>}
            {!can && <> · {d.editor === 'owner' ? 'only the owner changes this' : 'a director or the owner changes this'}</>}
          </div>
        </div>
        <div>
          {d.kind === 'longtext' ? (
            <textarea name={`p:${d.key}`} defaultValue={value} rows={4} disabled={!can} aria-label={d.label} />
          ) : (
            <div className="unit">
              <input type={d.kind === 'time' ? 'time' : 'text'} name={`p:${d.key}`} defaultValue={value} disabled={!can} aria-label={d.label} inputMode={d.kind === 'text' || d.kind === 'time' ? undefined : 'decimal'} />
              {UNIT[d.kind] && <span>{UNIT[d.kind]}</span>}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <h1>Settings</h1>
      <p className="sub">School {entity.code} · {year.name} · what the school decides once and the system then follows</p>
      {sp.msg && <div className="msg">{sp.msg}</div>}
      {sp.err && <div className="err">{sp.err}</div>}
      <Tabs base="/settings" current={tab} tabs={[
        { key: 'school', label: 'School details' }, { key: 'year', label: 'Terms and holidays' }, { key: 'rules', label: 'Rules' },
        { key: 'approvals', label: 'Approval limits' }, { key: 'documents', label: 'Documents' },
      ]} />

      {tab === 'school' && (
        <>
          <form action={saveSchoolAction} className="form wide">
            <fieldset>
              <legend>The legal entity</legend>
              <div className="fields">
                <label>Name in English<input type="text" name="nameEn" defaultValue={school.name_en} disabled={!leader} required /></label>
                <label>Name in Thai<input type="text" name="nameTh" defaultValue={school.name_th} disabled={!leader} required /></label>
                <label>Tax ID (13 digits)<input type="text" name="taxId" defaultValue={school.tax_id} disabled={!leader} required /></label>
                <label>School licence number<input type="text" name="licenceNo" defaultValue={school.licence_no ?? ''} disabled={!leader} /></label>
              </div>
            </fieldset>
            <fieldset>
              <legend>Contact, printed on documents</legend>
              <div className="fields">
                <label>Phone<input type="text" name="phone" defaultValue={school.phone ?? ''} disabled={!leader} /></label>
                <label>Email<input type="text" name="email" defaultValue={school.email ?? ''} disabled={!leader} /></label>
              </div>
              <label style={{ marginTop: 12 }}>Address<textarea name="address" defaultValue={school.address ?? ''} rows={2} disabled={!leader} /></label>
            </fieldset>
            <fieldset>
              <legend>Bank, set with the bank and not here</legend>
              <dl className="kv">
                <dt>Biller ID for QR</dt><dd>{school.biller_id}</dd>
                <dt>Collection account</dt><dd>{school.bank_account}</dd>
              </dl>
            </fieldset>
            {leader && <div><button className="btn">Save school details</button></div>}
          </form>
          <div className="panel" style={{ marginTop: 20 }}>
            <h2>Set up in its own place</h2>
            <div className="row">
              <Link className="btn ghost" href="/billing">Prices and charges by level and class</Link>
              <Link className="btn ghost" href="/clubs?tab=setup">Clubs, care and camps</Link>
              <Link className="btn ghost" href="/roster">Class staffing and duties</Link>
              <Link className="btn ghost" href="/calendar">Events and meetings</Link>
            </div>
          </div>
        </>
      )}

      {tab === 'year' && (
        <>
          <div className="panel scroll">
            <h2>Terms in {year.name}</h2>
            <p className="muted small" style={{ marginTop: 0 }}>Terms are shared by both schools. Teaching weeks drive the part-term fee for a child who starts late.</p>
            <table>
              <thead><tr><th>Term</th><th>First day</th><th>Last day</th><th>Teaching weeks</th><th>Fees due</th><th /></tr></thead>
              <tbody>
                {terms.map((t) => (
                  <tr key={t.id}>
                    <td colSpan={6} style={{ padding: 0 }}>
                      <form action={saveTermAction} className="row" style={{ padding: '8px 10px' }}>
                        <input type="hidden" name="termId" value={t.id} />
                        <input type="text" name="name" className="date" style={{ width: 110 }} defaultValue={t.name} aria-label="Term name" />
                        <input type="date" name="startDate" className="date" defaultValue={t.start_date} aria-label={`${t.name} first day`} />
                        <input type="date" name="endDate" className="date" defaultValue={t.end_date} aria-label={`${t.name} last day`} />
                        <input type="text" name="teachingWeeks" className="date" style={{ width: 64 }} defaultValue={t.teaching_weeks} aria-label={`${t.name} teaching weeks`} />
                        <input type="date" name="dueDate" className="date" defaultValue={t.due_date} aria-label={`${t.name} fees due`} />
                        <button className="btn small ghost">Save</button>
                        {t.invoices > 0 && <span className="pill info">{t.invoices} invoices issued</span>}
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="panel scroll">
            <h2>School holidays and closures</h2>
            <p className="muted small" style={{ marginTop: 0 }}>
              On these days no register is taken, programme sessions are not held, and the day is not counted as leave. Events that do not close the school are on the <Link href="/calendar">calendar</Link>.
            </p>
            {closures.length === 0 ? <p className="muted">No closures set.</p> : (
              <table>
                <thead><tr><th>Holiday</th><th>From</th><th>To</th><th>Added by</th><th /></tr></thead>
                <tbody>
                  {closures.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.title}</strong></td><td>{c.start_date}</td><td>{c.end_date !== c.start_date ? c.end_date : ''}</td><td className="muted">{c.created_by}</td>
                      <td><form action={removeHolidayAction}><input type="hidden" name="eventId" value={c.id} /><button className="btn small ghost">Remove</button></form></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <form action={addHolidayAction} className="row" style={{ marginTop: 14 }}>
              <input type="text" name="title" className="reason" placeholder="Holiday, e.g. Songkran" required />
              <input type="date" name="startDate" className="date" required aria-label="First day" />
              <input type="date" name="endDate" className="date" aria-label="Last day, if more than one" />
              <button className="btn">Add holiday</button>
            </form>
          </div>
        </>
      )}

      {TAB_GROUPS[tab] && (
        <form action={savePropertiesAction} className="form wide">
          <input type="hidden" name="tab" value={tab} />
          {TAB_GROUPS[tab].map((g) => (
            <fieldset key={g}>
              <legend>{GROUPS[g].name}</legend>
              <p className="muted small" style={{ margin: '0 0 4px' }}>{GROUPS[g].blurb}</p>
              {PROPERTIES.filter((d) => d.group === g).map((d) => <Field key={d.key} d={d} />)}
            </fieldset>
          ))}
          {PROPERTIES.some((d) => TAB_GROUPS[tab].includes(d.group) && canEditProperty(user.role, d))
            ? <div><button className="btn">Save {tab === 'approvals' ? 'limits' : tab === 'documents' ? 'document settings' : 'rules'}</button> <span className="muted small">Changes apply from the next invoice, request or document. Nothing already issued is changed.</span></div>
            : <p className="muted">Your role can see these settings but not change them.</p>}
        </form>
      )}

      {tab === 'rules' && (
        <form action={saveLeaveTypesAction} className="panel scroll" style={{ marginTop: 20 }}>
          <h2>Leave types</h2>
          <p className="muted small" style={{ marginTop: 0 }}>Shared by both schools. Zero days means no fixed allowance.</p>
          <table>
            <thead><tr><th>Leave</th><th>Paid</th><th>Days a year</th></tr></thead>
            <tbody>
              {[...leaveTypes.map((t) => ({ ...t, key: String(t.id) })), { key: 'new', name: '', paid: true, days: 0 }].map((t) => (
                <tr key={t.key}>
                  <td><input type="text" name={`lt_name_${t.key}`} defaultValue={t.name} placeholder={t.key === 'new' ? 'Add a leave type' : ''} style={{ width: 220 }} disabled={!leader} aria-label="Leave type" /></td>
                  <td><input type="checkbox" name={`lt_paid_${t.key}`} defaultChecked={t.paid} disabled={!leader} aria-label="Paid" /></td>
                  <td><input type="text" name={`lt_days_${t.key}`} defaultValue={t.key === 'new' ? '' : t.days} style={{ width: 70 }} disabled={!leader} aria-label="Days a year" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {leader && <button className="btn" style={{ marginTop: 12 }}>Save leave types</button>}
        </form>
      )}
    </>
  );
}
