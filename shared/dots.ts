// shared/dots.ts — lead pipeline, dot scores (PDF 3.3.2/3.3.3), transitions, sale points.
export const LEAD_STATUSES = [
  'new', 'assigned', 'messaged', 'replied', 'interested', 'convinced', 'sold',
  'no_seen', 'no_reply', 'not_interested', 'spam', 'dnc',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

// Dot value of a lead = value of its CURRENT stage. Intern score = sum over his leads.
export const DOT: Record<LeadStatus, number> = {
  new: 0, assigned: 0, dnc: 0,
  messaged: 1, replied: 2, interested: 3, convinced: 4, sold: 5,
  no_seen: -1, no_reply: -2, not_interested: -3, spam: -4,
};

export const GREEN_PATH = ['assigned', 'messaged', 'replied', 'interested', 'convinced', 'sold'] as const;
export const SOFT_RED = ['no_seen', 'no_reply'] as const;            // can recover
export const HARD_RED = ['not_interested', 'spam', 'dnc'] as const; // terminal
export const RED_STATUSES = ['no_seen', 'no_reply', 'not_interested', 'spam'] as const; // need a reason (dnc = opt-out, no dot)
export const TERMINAL: readonly LeadStatus[] = ['sold', 'not_interested', 'spam', 'dnc'];

const idx = (s: LeadStatus) => GREEN_PATH.indexOf(s as (typeof GREEN_PATH)[number]);
export const isRed = (s: LeadStatus) => (RED_STATUSES as readonly string[]).includes(s);

export function canTransition(from: LeadStatus, to: LeadStatus): boolean {
  if (from === to || from === 'new' || TERMINAL.includes(from)) return false;
  if (from === 'assigned') return to === 'messaged'; // first touch must be a message
  if (to === 'new' || to === 'assigned') return false;
  if ((HARD_RED as readonly string[]).includes(to)) return true;
  if (to === 'no_seen') return from === 'messaged';
  if (to === 'no_reply') return from === 'messaged' || from === 'no_seen';
  const fromIdx = (SOFT_RED as readonly string[]).includes(from) ? idx('messaged') : idx(from);
  return idx(to) > fromIdx; // forward only on the green path
}

export function nextStatuses(from: LeadStatus): LeadStatus[] {
  return LEAD_STATUSES.filter((to) => canTransition(from, to));
}

export interface PipelineSummary {
  total: number;
  dots: number;
  byStatus: Record<LeadStatus, number>;
  sold: number;
  active: number;
  conversionPct: number;
}

/**
 * Pipeline counts, dot score and sold conversion for a set of leads (pure).
 * An unknown status is counted as 'new' so a bad row never skews the total.
 * Promoted from the standalone Nexta core; nothing else from it was worth keeping.
 */
export function pipelineSummary(leads: ReadonlyArray<{ status: string }>): PipelineSummary {
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
  let dots = 0;
  for (const lead of leads) {
    const status = (LEAD_STATUSES as readonly string[]).includes(lead.status) ? (lead.status as LeadStatus) : 'new';
    byStatus[status] += 1;
    dots += DOT[status];
  }
  const total = leads.length;
  const sold = byStatus.sold;
  return {
    total,
    dots,
    byStatus,
    sold,
    active: total - sold - byStatus.not_interested - byStatus.spam - byStatus.dnc,
    conversionPct: total ? Math.round((sold / total) * 100) : 0,
  };
}

export const SALE_PLANS = ['1m', '6m'] as const;
export type SalePlan = (typeof SALE_PLANS)[number];
export const SALE_POINTS: Record<SalePlan, number> = { '1m': 1, '6m': 3 }; // PDF 5.2.1
export const DEFAULT_TARGET_POINTS = 36;                                     // PDF 5.2.1
export const DAILY_MSG_TARGET = 30;                                          // PDF 3.3.1 / 3.3.4
