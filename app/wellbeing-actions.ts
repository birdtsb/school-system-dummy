'use server';

// Actions for health records and incident records.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { guard } from '@/lib/auth';
import { currentEntity, currentYear, demoToday } from '@/lib/context';
import { getDb } from '@/lib/db';
import { addHealthLog, canSeeChildHealth, closeIncident, healthClassIds, markParentInformed, reportIncident, saveClassGrowth, saveHealthProfile } from '@/lib/wellbeing';

const refresh = () => revalidatePath('/', 'layout');
const go = (path: string, problem: string | null | undefined, ok: string) =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${problem ? `err=${encodeURIComponent(problem)}` : `msg=${encodeURIComponent(ok)}`}`);
const clockTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
const num = (v: FormDataEntryValue | null) => { const n = Number(String(v ?? '').trim()); return String(v ?? '').trim() && Number.isFinite(n) ? n : null; };

async function allowed(childId: number) {
  const user = await guard('wellbeing');
  if (!(await canSeeChildHealth(await getDb(), user, childId))) redirect('/?denied=1');
  return user;
}

export async function saveHealthProfileAction(formData: FormData) {
  const childId = Number(formData.get('childId'));
  const user = await allowed(childId);
  if (user.role === 'teacher') redirect('/?denied=1'); // a teacher reads the profile and adds log entries; the office edits it
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await saveHealthProfile(entity.id, childId, {
    allergies: text('allergies'), conditions: text('conditions'), medications: text('medications'), dietary: text('dietary'), doctor: text('doctor'),
    hospital: text('hospital'), insurance: text('insurance'), vaccinations: text('vaccinations'), notes: text('notes'),
  }, user.display_name, await demoToday());
  refresh();
  go(`/children/${childId}?tab=health`, problem, 'Health record saved');
}

export async function addHealthLogAction(formData: FormData) {
  const childId = Number(formData.get('childId'));
  const user = await allowed(childId);
  const entity = await currentEntity();
  const today = await demoToday();
  const problem = await addHealthLog(entity.id, childId, {
    date: String(formData.get('date') || today), kind: String(formData.get('kind') ?? ''), detail: String(formData.get('detail') ?? ''),
    heightCm: num(formData.get('height')), weightKg: num(formData.get('weight')), temperature: num(formData.get('temperature')), action: String(formData.get('action') ?? ''),
  }, user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  go(`/children/${childId}?tab=health`, problem, 'Added to the health log');
}

export async function saveClassGrowthAction(formData: FormData) {
  const user = await guard('wellbeing');
  const entity = await currentEntity();
  const classId = Number(formData.get('classId'));
  const mine = await healthClassIds(await getDb(), user, (await currentYear()).id);
  if (mine && !mine.includes(classId)) redirect('/?denied=1');
  const today = await demoToday();
  const ids = [...new Set([...formData.keys()].filter((k) => k.startsWith('h_')).map((k) => Number(k.slice(2))))];
  const r = await saveClassGrowth(entity.id, classId, String(formData.get('date') || today),
    ids.map((id) => ({ childId: id, heightCm: num(formData.get(`h_${id}`)), weightKg: num(formData.get(`w_${id}`)) })), user.display_name, `${today} ${clockTime()}:00`);
  refresh();
  go(`/wellbeing?tab=growth&class=${classId}`, r.error, r.saved ? `Height and weight saved for ${r.saved} children` : 'Nothing was entered');
}

export async function reportIncidentAction(formData: FormData) {
  const childId = Number(formData.get('childId'));
  const user = await allowed(childId);
  const entity = await currentEntity();
  const today = await demoToday();
  const text = (k: string) => String(formData.get(k) ?? '');
  const r = await reportIncident(entity.id, {
    childId, date: text('date') || today, time: text('time'), location: text('location'), category: text('category'), severity: text('severity'), description: text('description'),
    actionTaken: text('actionTaken'), witnesses: text('witnesses'), parentInformed: formData.get('parentInformed') === 'on', parentHow: text('parentHow'), followUp: text('followUp'),
  }, { id: user.id, name: user.display_name }, `${today} ${clockTime()}:00`);
  refresh();
  if (r.id) redirect(`/wellbeing/incidents/${r.id}?msg=${encodeURIComponent('Incident recorded')}`);
  go('/wellbeing?tab=report', r.error, '');
}

export async function parentInformedAction(formData: FormData) {
  const user = await guard('wellbeing');
  const entity = await currentEntity();
  const id = Number(formData.get('incidentId'));
  const problem = await markParentInformed(entity.id, id, String(formData.get('how') ?? ''), user.display_name, `${await demoToday()} ${clockTime()}:00`);
  refresh();
  go(`/wellbeing/incidents/${id}`, problem, 'Recorded that the parent has been told');
}

export async function closeIncidentAction(formData: FormData) {
  const user = await guard('wellbeing');
  const entity = await currentEntity();
  const id = Number(formData.get('incidentId'));
  const problem = await closeIncident(entity.id, id, String(formData.get('note') ?? ''), { name: user.display_name, role: user.role }, await demoToday());
  refresh();
  go(`/wellbeing/incidents/${id}`, problem, 'Incident closed');
}
