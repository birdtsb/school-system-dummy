import Link from 'next/link';
import { guard } from '@/lib/auth';
import { createLeadAction } from '../../actions';
import { QuestionnaireFields } from '@/components/QuestionnaireFields';
import { currentEntity, demoToday } from '@/lib/context';
import { SOURCES } from '@/lib/crm';
import { addDays } from '@/lib/money';

export const dynamic = 'force-dynamic';

export default async function NewLead({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const user = await guard('crm');
  const { err } = await searchParams;
  const entity = await currentEntity();
  const today = await demoToday();

  return (
    <>
      <p className="small"><Link href="/crm">← CRM</Link></p>
      <h1>Record an enquiry</h1>
      <p className="sub">School {entity.code}. Filled by admissions during a call, visit or chat. Use invented details only.</p>
      {err && <div className="err">{err}</div>}

      <form action={createLeadAction} className="form">
        <fieldset>
          <legend>Enquiry</legend>
          <div className="fields">
            <label>Source<select name="source">{SOURCES.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label>Handled by<input type="text" name="owner" defaultValue="Kru Ann" /></label>
            <label>Next follow-up<input type="date" name="nextFollowUp" defaultValue={addDays(today, 3)} /></label>
          </div>
        </fieldset>

        <fieldset>
          <legend>Family</legend>
          <div className="fields">
            <label>Guardian name<input type="text" name="guardianName" required /></label>
            <label>Mobile phone<input type="tel" name="guardianPhone" required /></label>
            <label>Relationship
              <select name="relationship" defaultValue="Mother"><option>Mother</option><option>Father</option><option>Grandparent</option><option>Legal guardian</option></select>
            </label>
            <label>Child name<input type="text" name="childName" required /></label>
            <label>Child date of birth<input type="date" name="childDob" required /></label>
            <label>Intended start<input type="date" name="intendedStart" required defaultValue="2027-05-17" /></label>
            <label>Sibling&apos;s student code, if any<input type="text" name="siblingChildCode" /></label>
          </div>
          <label className="check"><input type="checkbox" name="thaiNational" defaultChecked /><span>The child holds Thai nationality</span></label>
        </fieldset>

        <fieldset>
          <legend>Questionnaire</legend>
          <QuestionnaireFields />
        </fieldset>

        <fieldset>
          <legend>Notes</legend>
          <label>Anything else said<textarea name="notes" /></label>
        </fieldset>

        <div><button className="btn">Save enquiry</button></div>
      </form>
    </>
  );
}
