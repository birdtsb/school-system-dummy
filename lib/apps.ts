// The apps in the system and which roles may use each one. This is the single place
// that decides access: every page and every action checks it through guard().

export type Role = 'owner' | 'director' | 'admin' | 'finance' | 'hr' | 'teacher' | 'instructor' | 'parent';

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner', director: 'School director', admin: 'School administrator', finance: 'Finance officer',
  hr: 'HR and payroll', teacher: 'Homeroom teacher', instructor: 'Club instructor', parent: 'Parent',
};

export type AppKey =
  | 'home' | 'dashboard' | 'crm' | 'admissions' | 'students' | 'explore' | 'progression' | 'rollcall' | 'attendance'
  | 'clubs' | 'club_attendance' | 'billing' | 'billing_setup' | 'collection' | 'ar' | 'invoice_view' | 'stock' | 'hr' | 'payroll' | 'me' | 'search' | 'family'
  | 'approvals' | 'calendar' | 'purchasing' | 'roster' | 'overview' | 'audit' | 'settings' | 'wellbeing';

type AppDef = { name: string; href: string; group: string; blurb: string; roles: Role[]; tile?: boolean };

const STAFF: Role[] = ['owner', 'director', 'admin', 'finance', 'hr', 'teacher'];
const LEADERS: Role[] = ['owner', 'director'];
const MONEY: Role[] = [...LEADERS, 'finance'];

// The order here is the order of the menu and of the home screen. Each app belongs to one group.
export const APPS: Record<AppKey, AppDef> = {
  home: { name: 'Apps', href: '/', group: '', blurb: '', roles: [...STAFF, 'instructor', 'parent'] },

  explore: { name: 'School view', href: '/explore', group: 'Students', blurb: 'Zoom from school to class to student', roles: [...LEADERS, 'admin'], tile: true },
  students: { name: 'Student registry', href: '/children', group: 'Students', blurb: 'Every child from entry to exit, and letters', roles: [...LEADERS, 'admin', 'finance'], tile: true },
  rollcall: { name: 'Roll call', href: '/rollcall', group: 'Students', blurb: 'Take the daily register on a tablet or phone', roles: [...LEADERS, 'admin', 'teacher'], tile: true },
  attendance: { name: 'Attendance today', href: '/attendance', group: 'Students', blurb: 'Who is in school today, by class, and staff', roles: [...LEADERS, 'admin', 'hr'], tile: true },
  wellbeing: { name: 'Health and incidents', href: '/wellbeing', group: 'Students', blurb: 'Health records, growth checks and incident reports', roles: [...LEADERS, 'admin', 'teacher'], tile: true },
  progression: { name: 'Progression', href: '/progression', group: 'Students', blurb: 'Move every child up at year end', roles: [...LEADERS, 'admin'], tile: true },

  crm: { name: 'CRM', href: '/crm', group: 'Admissions', blurb: 'Prospective families and their questionnaire', roles: [...LEADERS, 'admin'], tile: true },
  admissions: { name: 'Applications', href: '/applications', group: 'Admissions', blurb: 'Review, place and accept', roles: [...LEADERS, 'admin'], tile: true },

  clubs: { name: 'Clubs and programmes', href: '/clubs', group: 'Programmes', blurb: 'Clubs, after-school care, holiday daycare and camps', roles: [...LEADERS, 'admin', 'finance'], tile: true },
  club_attendance: { name: 'My sessions', href: '/clubs/mine', group: 'Programmes', blurb: 'Take attendance for the sessions you run', roles: [...LEADERS, 'admin', 'finance', 'teacher', 'instructor'], tile: true },

  billing_setup: { name: 'Bill setup and issue', href: '/billing', group: 'Money in', blurb: 'Prices by level, extra charges by class, issue in bundles', roles: MONEY, tile: true },
  billing: { name: 'Invoices', href: '/invoices', group: 'Money in', blurb: 'Every invoice, its receipts and documents', roles: MONEY, tile: true },
  collection: { name: 'Collection', href: '/collection', group: 'Money in', blurb: 'Bank files, matching and counter takings', roles: MONEY, tile: true },
  ar: { name: 'AR ageing', href: '/reports/ar', group: 'Money in', blurb: 'Who owes what, and for how long', roles: MONEY, tile: true },
  invoice_view: { name: 'Invoice', href: '/invoices', group: '', blurb: '', roles: [...MONEY, 'admin', 'parent'] },

  stock: { name: 'Shop and stock', href: '/stock', group: 'Money out and stock', blurb: 'Sell uniforms and books, receive goods, count stock', roles: [...LEADERS, 'admin', 'finance'], tile: true },
  purchasing: { name: 'Purchasing', href: '/purchasing', group: 'Money out and stock', blurb: 'Purchase requests and petty cash', roles: STAFF, tile: true },
  payroll: { name: 'Payroll input', href: '/hr/payroll', group: 'Money out and stock', blurb: 'Base, club pay and unpaid leave for the accountant', roles: [...MONEY, 'hr'], tile: true },

  roster: { name: 'Roster', href: '/roster', group: 'People', blurb: 'Who teaches which class, duties, and cover for leave', roles: [...LEADERS, 'admin', 'hr'], tile: true },
  hr: { name: 'HR', href: '/hr', group: 'People', blurb: 'Staff records, leave approvals and attendance', roles: [...LEADERS, 'hr'], tile: true },
  me: { name: 'My HR', href: '/me', group: 'People', blurb: 'Clock in, request leave, see your balance', roles: STAFF, tile: true },

  calendar: { name: 'Calendar', href: '/calendar', group: 'School', blurb: 'Holidays, events and meetings for your classes', roles: [...STAFF, 'parent'], tile: true },

  overview: { name: 'Overview', href: '/overview', group: 'Management', blurb: 'The schools side by side: students, money, people', roles: LEADERS, tile: true },
  approvals: { name: 'Approvals', href: '/approvals', group: 'Management', blurb: 'Discounts, credit notes, refunds, plans and purchases to decide', roles: MONEY, tile: true },
  audit: { name: 'Audit log', href: '/audit', group: 'Management', blurb: 'Who did what, and when', roles: LEADERS, tile: true },
  settings: { name: 'Settings', href: '/settings', group: 'Management', blurb: 'School details, terms, holidays, rules and document wording', roles: [...LEADERS, 'admin'], tile: true },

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
