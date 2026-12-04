export function StatusPill({ status, overdue }: { status: string; overdue: boolean }) {
  if (status === 'paid') return <span className="pill good">paid</span>;
  if (overdue) return <span className="pill bad">{status === 'part_paid' ? 'part paid, overdue' : 'overdue'}</span>;
  if (status === 'part_paid') return <span className="pill warn">part paid</span>;
  return <span className="pill info">issued</span>;
}

export function AppStatus({ status }: { status: string }) {
  if (status === 'accepted') return <span className="pill good">accepted</span>;
  if (status === 'declined') return <span className="pill bad">declined</span>;
  if (status === 'waitlisted') return <span className="pill warn">waitlist</span>;
  return <span className="pill info">to review</span>;
}

const LEAD_STYLE: Record<string, [string, string]> = {
  new: ['info', 'New'], contacted: ['info', 'Contacted'], visit_booked: ['warn', 'Visit booked'], visited: ['warn', 'Visited'],
  applied: ['good', 'Applied'], enrolled: ['good', 'Enrolled'], lost: ['bad', 'Lost'],
};

export function LeadStage({ stage }: { stage: string }) {
  const [tone, label] = LEAD_STYLE[stage] ?? ['info', stage];
  return <span className={`pill ${tone}`}>{label}</span>;
}
