'use server';

// Actions for the settings screen: properties, school details, terms, holidays, leave types.

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { guard } from '@/lib/auth';
import { createEvent, deleteEvent } from '@/lib/calendar';
import { currentEntity, demoToday } from '@/lib/context';
import { saveLeaveTypes, saveSchoolProfile, saveTerm } from '@/lib/school-setup';
import { saveSettings } from '@/lib/settings';

const refresh = () => revalidatePath('/', 'layout');
const back = (tab: string, problem: string | null | undefined, ok: string) =>
  redirect(`/settings?tab=${tab}&${problem ? `err=${encodeURIComponent(problem)}` : `msg=${encodeURIComponent(ok)}`}`);
const clockTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

export async function savePropertiesAction(formData: FormData) {
  const user = await guard('settings');
  const entity = await currentEntity();
  const submitted: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (k.startsWith('p:')) submitted[k.slice(2)] = String(v);
  const r = await saveSettings(entity.id, user.role, user.display_name, submitted, `${await demoToday()} ${clockTime()}:00`);
  refresh();
  back(String(formData.get('tab') ?? 'rules'), r.error, r.changed ? `${r.changed} ${r.changed === 1 ? 'setting' : 'settings'} changed. Each change is in the audit log` : 'Nothing was changed');
}

export async function saveSchoolAction(formData: FormData) {
  const user = await guard('settings');
  if (!['owner', 'director'].includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await saveSchoolProfile(entity.id, {
    nameEn: text('nameEn'), nameTh: text('nameTh'), taxId: text('taxId'), address: text('address'), phone: text('phone'), email: text('email'), licenceNo: text('licenceNo'),
  });
  refresh();
  back('school', problem, 'School details saved. They print at the top of every document');
}

export async function saveTermAction(formData: FormData) {
  await guard('settings');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await saveTerm({
    termId: Number(formData.get('termId')), name: text('name'), startDate: text('startDate'), endDate: text('endDate'),
    teachingWeeks: Number(formData.get('teachingWeeks')), dueDate: text('dueDate'),
  }, entity.id);
  refresh();
  back('year', problem, 'Term saved');
}

export async function addHolidayAction(formData: FormData) {
  const user = await guard('settings');
  const entity = await currentEntity();
  const text = (k: string) => String(formData.get(k) ?? '');
  const problem = await createEvent(entity.id, {
    title: text('title'), detail: '', startDate: text('startDate'), endDate: text('endDate'), startTime: '', kind: 'holiday', audience: 'school',
    levelId: null, classId: null, closesSchool: true,
  }, user.display_name);
  refresh();
  back('year', problem, 'Holiday added. No register is taken and programme sessions on those days are cancelled');
}

export async function removeHolidayAction(formData: FormData) {
  await guard('settings');
  const entity = await currentEntity();
  await deleteEvent(entity.id, Number(formData.get('eventId')));
  refresh();
  back('year', null, 'Holiday removed. Sessions it cancelled stay cancelled until they are rescheduled');
}

export async function saveLeaveTypesAction(formData: FormData) {
  const user = await guard('settings');
  if (!['owner', 'director'].includes(user.role)) redirect('/?denied=1');
  const entity = await currentEntity();
  const ids = [...new Set([...formData.keys()].filter((k) => k.startsWith('lt_name_')).map((k) => k.slice(8)))];
  const rows = ids
    .map((id) => ({ id: id === 'new' ? null : Number(id), name: String(formData.get(`lt_name_${id}`) ?? ''), paid: formData.get(`lt_paid_${id}`) === 'on', days: Number(formData.get(`lt_days_${id}`) || 0) }))
    .filter((r) => r.id !== null || r.name.trim());
  const problem = await saveLeaveTypes(rows, entity.id);
  refresh();
  back('rules', problem, 'Leave types saved');
}
