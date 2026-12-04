// The apps in the system and which roles may use each one. This is the single place
// that decides access: every page and every action checks it through guard().

export type Role = 'owner' | 'director' | 'admin' | 'finance' | 'hr' | 'teacher' | 'instructor' | 'parent';

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner', director: 'School director', admin: 'School administrator', finance: 'Finance officer',
  hr: 'HR and payroll', teacher: 'Homeroom teacher', instructor: 'Club instructor', parent: 'Parent',
};

export type AppKey =
  | 'home' | 'dashboard' | 'crm' | 'admissions' | 'students' | 'explore' | 'progression' | 'rollcall' | 'attendance'
  | 'clubs' | 'club_attendance' | 'billing' | 'invoice_view' | 'stock' | 'hr' | 'payroll' | 'me' | 'search' | 'family'
  | 'approvals' | 'calendar' | 'purchasing' | 'roster' | 'overview' | 'audit';

type AppDef = { name: string; href: string; group: string; blurb: string; roles: Role[]; tile?: boolean };

const STAFF: Role[] = ['owner', 'director', 'admin', 'finance', 'hr', 'teacher'];
const LEADERS: Role[] = ['owner', 'director'];

export const APPS: Record<AppKey, AppDef> = {
  home: { name: 'Apps', href: '/', group: '', blurb: '', roles: [...STAFF, 'instructor', 'parent'] },
  explore: { name: 'School view', href: '/explore', group: 'Students', blurb: 'Zoom from school to class to student', roles: [...LEADERS, 'admin'], tile: true },
  students: { name: 'Student registry', href: '/children', group: 'Students', blurb: 'Every child from entry to exit, and letters', roles: [...LEADERS, 'admin', 'finance'], tile: true },
  rollcall: { name: 'Roll call', href: '/rollcall', group: 'Students', blurb: 'Take the daily register on a tablet or phone', roles: [...LEADERS, 'admin', 'teacher'], tile: true },
  attendance: { name: 'Attendance today', href: '/attendance', group: 'Students', blurb: 'Who is in school today, by class, and staff', roles: [...LEADERS, 'admin', 'hr'], tile: true },
  progression: { name: 'Progression', href: '/progression', group: 'Students', blurb: 'Move every child up at year end', roles: [...LEADERS, 'admin'], tile: true },
  crm: { name: 'CRM', href: '/crm', group: 'Admissions', blurb: 'Prospective families and their questionnaire', roles: [...LEADERS, 'admin'], tile: true },
  admissions: { name: 'Applications', href: '/applications', group: 'Admissions', blurb: 'Review, place and accept', roles: [...LEADERS, 'admin'], tile: true },
  clubs: { name: 'Clubs', href: '/clubs', group: 'Clubs', blurb: 'Time slots, sign-up, swaps and club invoices', roles: [...LEADERS, 'admin', 'finance'], tile: true },
  club_attendance: { name: 'My club sessions', href: '/clubs/mine', group: 'Clubs', blurb: 'Take attendance for the sessions you teach', roles: [...LEADERS, 'admin', 'finance', 'teacher', 'instructor'], tile: true },
  overview: { name: 'Overview', href: '/overview', group: 'Management', blurb: 'The schools side by side: students, money, people', roles: LEADERS, tile: true },
  approvals: { name: 'Approvals', href: '/approvals', group: 'Management', blurb: 'Discounts, credit notes, refunds, plans and purchases to decide', roles: [...LEADERS, 'finance'], tile: true },
  audit: { name: 'Audit log', href: '/audit', group: 'Management', blurb: 'Who did what, and when', roles: LEADERS, tile: true },
  billing: { name: 'Billing', href: '/invoices', group: 'Finance', blurb: 'Invoices, collection and AR ageing', roles: [...LEADERS, 'finance'], tile: true },
  invoice_view: { name: 'Invoice', href: '/invoices', group: '', blurb: '', roles: [...LEADERS, 'finance', 'admin', 'parent'] },
  stock: { name: 'Shop and stock', href: '/stock', group: 'Finance', blurb: 'Uniforms and books: stock, sales and low-stock alerts', roles: [...LEADERS, 'admin', 'finance'], tile: true },
  purchasing: { name: 'Purchasing', href: '/purchasing', group: 'Finance', blurb: 'Purchase requests and petty cash', roles: STAFF, tile: true },
  payroll: { name: 'Payroll input', href: '/hr/payroll', group: 'Finance', blurb: 'Base, club pay and unpaid leave for the accountant', roles: [...LEADERS, 'finance', 'hr'], tile: true },
  roster: { name: 'Roster', href: '/roster', group: 'People', blurb: 'Who teaches which class, duties, and cover for leave', roles: [...LEADERS, 'admin', 'hr'], tile: true },
  hr: { name: 'HR', href: '/hr', group: 'People', blurb: 'Staff records, leave approvals and attendance', roles: [...LEADERS, 'hr'], tile: true },
  me: { name: 'My HR', href: '/me', group: 'People', blurb: 'Clock in, request leave, see your balance', roles: STAFF, tile: true },
  calendar: { name: 'Calendar', href: '/calendar', group: 'School', blurb: 'Holidays, events and meetings for your classes', roles: [...STAFF, 'parent'], tile: true },
  family: { name: 'My family', href: '/my', group: 'Family', blurb: 'Your children, invoices and clubs', roles: ['parent'], tile: true },
  search: { name: 'Search', href: '/search', group: '', blurb: '', roles: [...LEADERS, 'admin', 'finance', 'hr'] },
  dashboard: { name: 'Demo walkthrough', href: '/dashboard', group: 'Demo', blurb: 'Step-by-step tour and the demo clock', roles: [...LEADERS, 'admin', 'finance'], tile: true },
};

export function can(role: Role, app: AppKey): boolean {
  return APPS[app].roles.includes(role);
}

/** The apps a role sees on its home screen, in display order. */
export function appsFor(role: Role): (AppDef & { key: AppKey })[] {
  return (Object.keys(APPS) as AppKey[]).filter((k) => APPS[k].tile && can(role, k)).map((k) => ({ key: k, ...APPS[k] }));
}
