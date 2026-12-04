import Link from 'next/link';
import { notFound } from 'next/navigation';
import { saveRollCallAction } from '../../ops-actions';
import { rollCallClasses } from '@/lib/access';
import { classRegister, isWeekend } from '@/lib/attendance';
import { closureOn } from '@/lib/calendar';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb, one } from '@/lib/db';

export const dynamic = 'force-dynamic';

const LABEL: Record<string, string> = { present: 'Present', late: 'Late', absent: 'Absent', leave: 'Leave' };

export default async function ClassRegister({ params, searchParams }: { params: Promise<{ classId: string }>; searchParams: Promise<{ date?: string; msg?: string; err?: string }> }) {
  const user = await guard('rollcall');
  const { classId } = await params;
  const { date: dateParam, msg, err } = await searchParams;
  const entity = await currentEntity();
  const year = await currentYear();
  const today = await demoToday();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam ?? '') ? dateParam! : today;

  const allowed = await rollCallClasses(user, entity.id, year.id, date);
  const cls = allowed.find((c) => c.id === Number(classId));
  if (!cls) notFound();
  const register = await classRegister(await getDb(), cls.id, date);
  const taken = await one<{ submitted_by: string; submitted_at: string }>('select submitted_by, submitted_at from roll_call where class_id = $1 and att_date = $2::date', [cls.id, date]);
  const count = (s: string) => register.filter((r) => r.status === s).length;
  const closure = await closureOn(await getDb(), entity.id, date);

  return (
    <div className="register">
      {user.role !== 'teacher' && <p className="small"><Link href={`/rollcall?date=${date}`}>← All classes</Link></p>}
      <h1>{cls.name} register</h1>
      <p className="sub">{date} · {cls.teacher ?? 'no homeroom teacher'} · {register.length} children</p>
      {msg && <div className="msg">{msg}</div>}
      {err && <div className="err">{err}</div>}
      {isWeekend(date) && <div className="err">This date is a weekend. There is no register to take.</div>}
      {closure && <div className="err">The school is closed on this date ({closure}). There is no register to take.</div>}
      {taken && (
        <div className="panel">
          Taken by {taken.submitted_by} at {taken.submitted_at.slice(11, 16)}: {count('present')} present, {count('late')} late, {count('absent')} absent, {count('leave')} on leave.
          Saving again replaces it.
        </div>
      )}

      <form action={saveRollCallAction}>
        <input type="hidden" name="classId" value={cls.id} />
        <input type="hidden" name="date" value={date} />
        <div className="reg-list">
          {register.map((r) => (
            <div className="reg-row" key={r.child_id}>
              <div className="reg-name">
                <strong>{r.name}</strong>
                <span className="muted small">{r.nickname ? `${r.nickname} · ` : ''}{r.code}{r.has_medical ? ' · medical note' : ''}</span>
              </div>
              <div className="seg">
                {Object.entries(LABEL).map(([value, label]) => (
                  <label key={value} className={`seg-${value}`}>
                    <input type="radio" name={`att_${r.child_id}`} value={value} defaultChecked={(r.status ?? 'present') === value} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <input type="text" name={`note_${r.child_id}`} className="reg-note" placeholder="Note (optional)" defaultValue={r.note ?? ''} />
            </div>
          ))}
        </div>
        <div className="reg-save">
          <button className="btn" disabled={register.length === 0 || isWeekend(date)}>{taken ? 'Save changes' : `Save register for ${register.length} children`}</button>
        </div>
      </form>
    </div>
  );
}
