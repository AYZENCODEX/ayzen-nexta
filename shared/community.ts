// shared/community.ts — S29. Community health report (CM) + one-click task templates (H.T / CIO). Pure.
export const HEALTH_APPROVAL_KIND = 'community_health' as const;

export interface HealthDetail { sentiment: number; badReviews: number; notes: string }
export const SENTIMENT_LABEL: Record<number, string> = { 1: 'Very negative', 2: 'Negative', 3: 'Neutral', 4: 'Positive', 5: 'Very positive' };

/** The `detail` text of a POW entry of kind `report` written by the community health form. null = not (or no longer) a health report. */
export function parseHealthDetail(raw: string | null | undefined): HealthDetail | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const s = o.sentiment, b = o.badReviews;
    if (typeof s !== 'number' || !Number.isInteger(s) || s < 1 || s > 5) return null;
    if (typeof b !== 'number' || !Number.isInteger(b) || b < 0) return null;
    return { sentiment: s, badReviews: b, notes: typeof o.notes === 'string' ? o.notes : '' };
  } catch {
    return null;
  }
}

export const IT_TEMPLATES = [
  {
    id: 'maintainability', title: 'Free-tier maintainability check', dueDays: 7,
    description: 'Check and write the result in the proof note: (1) database + storage size vs the free-tier limit, (2) errors in the logs of the last 7 days, (3) unused packages / dead code, (4) latest backup restores, (5) `npm test` and `npm run typecheck` are green.',
  },
  { id: 'unit_tests', title: 'Add or fix unit tests', dueDays: 7, description: 'Pick the module with the fewest tests, add tests for its main rules and make `npm test` green. Put the PR / commit link in the proof note.' },
  { id: 'cleanup', title: 'Code cleanup', dueDays: 7, description: 'Remove dead code, unused files and unused dependencies; no behaviour change. `npm test`, `npm run typecheck` and `npm run build` must stay green. Put the commit link in the proof note.' },
] as const;
export type ItTemplateId = (typeof IT_TEMPLATES)[number]['id'];
export const IT_TEMPLATE_IDS = IT_TEMPLATES.map((t) => t.id) as ItTemplateId[];
export const templateById = (id: string) => IT_TEMPLATES.find((t) => t.id === id);
