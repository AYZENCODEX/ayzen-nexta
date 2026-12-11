// shared/dashboardBlocks.ts — S28. Which dashboard blocks each admin-group role sees. Pure: used by server, client and tests.
// S29 adds the cm / it blocks to the same registry.
import type { Role } from './roles';

export const BLOCK_IDS = [
  // ceo
  'revenue', 'approvals_waiting', 'report_compliance', 'pow_variance_count', 'payroll_status',
  // president
  'reports_final_review', 'pending_sales', 'approvals_inbox', 'payroll_to_approve', 'pow_variance_list',
  // co_president
  'missing_reports', 'red_dot_reasons', 'green_cases', 'review_queue',
  // cfo
  'payroll_runs', 'unpaid_total',
  // cro
  'funnel', 'sales_vs_target', 'season_hires', 'season_board',
  // cmo
  'my_requests', 'social_pow',
  // cto, pa
  'overview',
] as const;
export type BlockId = (typeof BLOCK_IDS)[number];

/** Title + "Open" link (null = no detail page exists yet). The number on a card comes from the same query as that page. */
export const BLOCK_META: Record<BlockId, { title: string; link: string | null }> = {
  revenue: { title: 'Revenue vs target', link: '/admin/analytics' },
  approvals_waiting: { title: 'Approvals waiting', link: '/admin/approvals' },
  report_compliance: { title: 'Report compliance (last full day)', link: '/admin/analytics' },
  pow_variance_count: { title: 'POW below expectation (today)', link: '/admin/pow' },
  payroll_status: { title: 'Payroll status', link: '/admin/payroll' },
  reports_final_review: { title: 'Reports awaiting final review', link: null },
  pending_sales: { title: 'Pending sales', link: null },
  approvals_inbox: { title: 'Approvals for me', link: '/admin/approvals' },
  payroll_to_approve: { title: 'Payroll to approve', link: '/admin/payroll' },
  pow_variance_list: { title: 'POW variance (today)', link: '/admin/pow' },
  missing_reports: { title: 'Missing reports (last full day)', link: null },
  red_dot_reasons: { title: 'Top red-dot reasons (7 days)', link: null },
  green_cases: { title: 'Green cases to review (30 days)', link: '/admin/green-cases' },
  review_queue: { title: 'HR / manager review queue', link: null },
  payroll_runs: { title: 'Payroll runs by status', link: '/admin/payroll' },
  unpaid_total: { title: 'Approved, not yet paid', link: '/admin/payroll' },
  funnel: { title: 'Funnel (this month)', link: '/admin/analytics' },
  sales_vs_target: { title: 'Sales vs target', link: '/admin/analytics' },
  season_hires: { title: 'Hires this season', link: '/admin/seasons' },
  season_board: { title: 'Season board', link: '/admin/seasons' },
  my_requests: { title: 'My approval requests', link: '/admin/approvals' },
  social_pow: { title: 'Social POW (7 days)', link: null },
  overview: { title: 'Overview', link: '/admin/users' },
};

export const BLOCKS_BY_ROLE: Partial<Record<Role, readonly BlockId[]>> = {
  ceo: ['revenue', 'approvals_waiting', 'report_compliance', 'pow_variance_count', 'payroll_status'],
  president: ['reports_final_review', 'pending_sales', 'approvals_inbox', 'payroll_to_approve', 'pow_variance_list'],
  co_president: ['missing_reports', 'red_dot_reasons', 'green_cases', 'review_queue'],
  cfo: ['payroll_runs', 'unpaid_total', 'approvals_inbox'],
  cro: ['funnel', 'sales_vs_target', 'season_hires', 'season_board'],
  cmo: ['my_requests', 'social_pow'],
  cto: ['overview'],
  pa: ['overview'],
};

export const blocksFor = (role: string): readonly BlockId[] => BLOCKS_BY_ROLE[role as Role] ?? [];
