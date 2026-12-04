import { PRIORITIES, SCHOOL_STATUS } from '@/lib/crm';

export type QuestionnaireValues = {
  priorities: string[];
  schools: { school_name: string; status: string }[];
  decisionBy: string | null;
};

/** The questionnaire block, shared by the new-enquiry form and the lead page. */
export function QuestionnaireFields({ value }: { value?: QuestionnaireValues }) {
  return (
    <>
      <div className="fields">
        {[1, 2, 3].map((n) => (
          <label key={n}>{['Most important', 'Second', 'Third'][n - 1]} priority
            <select name={`priority${n}`} defaultValue={value?.priorities[n - 1] ?? ''}>
              <option value="">Not answered</option>
              {Object.entries(PRIORITIES).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
        ))}
      </div>
      <p className="muted small" style={{ margin: '14px 0 6px' }}>Other schools the family has attended, applied to or is considering</p>
      {[1, 2, 3].map((n) => (
        <div className="fields" key={n} style={{ marginBottom: 8 }}>
          <label>School {n}<input type="text" name={`school${n}`} defaultValue={value?.schools[n - 1]?.school_name ?? ''} /></label>
          <label>Status
            <select name={`schoolStatus${n}`} defaultValue={value?.schools[n - 1]?.status ?? 'considering'}>
              {Object.entries(SCHOOL_STATUS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
        </div>
      ))}
      <div className="fields">
        <label>Expects to decide by<input type="date" name="decisionBy" defaultValue={value?.decisionBy ?? ''} /></label>
      </div>
    </>
  );
}
