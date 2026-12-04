import { submitRegistration } from '../actions';
import { currentEntity } from '@/lib/context';
import { one, q } from '@/lib/db';
import { fmt } from '@/lib/money';

export const dynamic = 'force-dynamic';

type Prefill = {
  id: number; reference: string; guardian_name: string; guardian_phone: string; relationship: string; child_name: string;
  child_dob: string; thai_national: boolean; intended_start: string; sibling_child_code: string | null;
};

export default async function Register({ searchParams }: { searchParams: Promise<{ err?: string; lead?: string }> }) {
  const { err, lead: leadParam } = await searchParams;
  const entity = await currentEntity();
  const lead = leadParam
    ? await one<Prefill>("select * from lead where id = $1 and entity_id = $2 and stage not in ('applied', 'enrolled', 'lost')", [Number(leadParam), entity.id])
    : undefined;
  const options = await q<{ id: number; name: string; amount: number }>(
    `select f.id, f.name, min(p.amount)::bigint as amount
       from fee_item f join price_list p on p.fee_item_id = f.id and p.entity_id = $1
      where f.type = 'optional' group by f.id, f.name order by f.id`, [entity.id]);
  const term = (await q<{ start_date: string }>('select start_date from term order by seq limit 1'))[0];

  return (
    <>
      <h1>Apply for a place <span className="pill info">parent view</span></h1>
      <p className="sub">
        {entity.name_en} · {entity.name_th}. This is the page a parent opens from LINE. Use invented details only.
      </p>
      {err && <div className="err">{err}</div>}
      {lead && (
        <div className="msg">
          Prefilled from enquiry {lead.reference}. The parent checks the details, chooses optional items and gives consent.
        </div>
      )}

      <form action={submitRegistration} className="form">
        {lead && <input type="hidden" name="leadId" value={lead.id} />}
        <fieldset>
          <legend>Guardian</legend>
          <div className="fields">
            <label>Full name<input type="text" name="guardianName" required defaultValue={lead?.guardian_name} /></label>
            <label>Mobile phone<input type="tel" name="guardianPhone" required defaultValue={lead?.guardian_phone} /></label>
            <label>Relationship to the child
              <select name="relationship" defaultValue={lead?.relationship ?? 'Mother'}>
                <option>Mother</option><option>Father</option><option>Grandparent</option><option>Legal guardian</option>
              </select>
            </label>
            <label>Email<input type="text" name="g1Email" /></label>
            <label>Occupation<input type="text" name="g1Occupation" /></label>
            <label>Nationality<input type="text" name="g1Nationality" defaultValue="Thai" /></label>
          </div>
        </fieldset>

        <fieldset>
          <legend>Second parent or guardian (optional)</legend>
          <div className="fields">
            <label>Full name<input type="text" name="p2Name" /></label>
            <label>Mobile phone<input type="tel" name="p2Phone" /></label>
            <label>Relationship
              <select name="p2Relationship" defaultValue="Father"><option>Father</option><option>Mother</option><option>Grandparent</option><option>Legal guardian</option></select>
            </label>
            <label>Email<input type="text" name="p2Email" /></label>
            <label>Occupation<input type="text" name="p2Occupation" /></label>
            <label>Nationality<input type="text" name="p2Nationality" defaultValue="Thai" /></label>
          </div>
        </fieldset>

        <fieldset>
          <legend>Home address</legend>
          <label>Address the family lives at<textarea name="address" required /></label>
        </fieldset>

        <fieldset>
          <legend>Child</legend>
          <div className="fields">
            <label>Full name<input type="text" name="childName" required defaultValue={lead?.child_name} /></label>
            <label>Date of birth<input type="date" name="childDob" required defaultValue={lead?.child_dob} /></label>
            <label>Start date<input type="date" name="requestedStart" required defaultValue={lead?.intended_start ?? term.start_date} min="2027-05-17" /></label>
          </div>
          <div className="fields" style={{ marginTop: 12 }}>
            <label>Nickname<input type="text" name="childNickname" /></label>
            <label>Gender<select name="childGender"><option>Female</option><option>Male</option></select></label>
            <label>Nationality<input type="text" name="childNationality" defaultValue="Thai" required /></label>
            <label>National ID or passport number<input type="text" name="childIdNumber" /></label>
            <label>Blood type<select name="childBlood" defaultValue=""><option value="">Not known</option><option>A</option><option>B</option><option>O</option><option>AB</option></select></label>
            <label>Previous school or nursery<input type="text" name="childPrevSchool" /></label>
          </div>
          <p className="muted small" style={{ margin: '10px 0 0' }}>
            The level is proposed from the date of birth. A start date after the first day of term is billed pro rata.
          </p>
          <label className="check">
            <input type="checkbox" name="thaiNational" defaultChecked={lead ? lead.thai_national : true} />
            <span>The child holds Thai nationality <span className="muted">(decides eligibility for the government subsidy)</span></span>
          </label>
        </fieldset>

        <fieldset>
          <legend>Sibling at this school</legend>
          <div className="fields">
            <label>Sibling&apos;s student code, if any<input type="text" name="siblingChildCode" placeholder={`e.g. ${entity.id}0001`} defaultValue={lead?.sibling_child_code ?? ''} /></label>
          </div>
          <p className="muted small" style={{ margin: '10px 0 0' }}>
            Links the children to one family and applies the sibling discount. In the real system the parent&apos;s LINE login does this.
          </p>
        </fieldset>

        <fieldset>
          <legend>Emergency contacts</legend>
          {[1, 2].map((n) => (
            <div key={n} style={{ marginBottom: 10 }}>
              <div className="fields">
                <label>Contact {n} name<input type="text" name={`e${n}Name`} required={n === 1} /></label>
                <label>Relationship<input type="text" name={`e${n}Relationship`} placeholder="e.g. Grandmother" required={n === 1} /></label>
                <label>Phone<input type="tel" name={`e${n}Phone`} required={n === 1} /></label>
              </div>
              <label className="check"><input type="checkbox" name={`e${n}Pickup`} /><span>Authorised to pick the child up</span></label>
            </div>
          ))}
        </fieldset>

        <fieldset>
          <legend>Optional items</legend>
          {options.map((o) => (
            <label className="check" key={o.id}>
              <input type="checkbox" name="option" value={o.id} />
              <span>{o.name} <span className="muted">· THB {fmt(o.amount)} per term</span></span>
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend>Health and consent</legend>
          <label>Allergies or medical notes the school should know (optional)
            <textarea name="medicalNotes" />
          </label>
          <label className="check">
            <input type="checkbox" name="consentMedical" />
            <span>I explicitly consent to the school storing these health details and showing them to my child&apos;s assigned staff only.</span>
          </label>
          <label className="check">
            <input type="checkbox" name="consentGeneral" required />
            <span>I consent to the school processing this application and my child&apos;s details for admission, billing and communication. <span className="muted">(dummy wording, version v1-dummy)</span></span>
          </label>
        </fieldset>

        <div><button className="btn">Submit application</button></div>
      </form>
    </>
  );
}
