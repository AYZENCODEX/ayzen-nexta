// shared/roles.ts — single source of truth for roles, pools, portals, org rules.
export const ROLES = [
  'ceo', 'pa', 'cto', 'president', 'co_president', 'cfo', 'cmo', 'cro',
  'cio', 'ht', 'hr', 'manager', 'cm', 'intern', 'it_intern',
] as const;
export type Role = (typeof ROLES)[number];

// Intern pools (PDF 2.4.2): marketing = sales interns, community, support (CS team), it
export const POOLS = ['marketing', 'community', 'support', 'it'] as const;
export type Pool = (typeof POOLS)[number];

export const PORTALS = ['admin', 'hr', 'manager', 'intern', 'cm', 'it'] as const;
export type Portal = (typeof PORTALS)[number];

export const ROLE_PORTAL: Record<Role, Portal> = {
  ceo: 'admin', pa: 'admin', cto: 'admin', president: 'admin',
  co_president: 'admin', cfo: 'admin', cmo: 'admin', cro: 'admin',
  cio: 'it', ht: 'it', hr: 'hr', manager: 'manager', cm: 'cm',
  intern: 'intern', it_intern: 'intern',
};

export const ADMIN_GROUP: readonly Role[] = [
  'ceo', 'pa', 'cto', 'president', 'co_president', 'cfo', 'cmo', 'cro',
];
export const INTERN_ROLES: readonly Role[] = ['intern', 'it_intern'];

// Who may be the direct parent (reports_to) of a role. Empty = top of tree.
export const PARENT_ROLES: Record<Role, readonly Role[]> = {
  ceo: [],
  pa: ['ceo'],
  cto: ['ceo'], president: ['ceo'], cfo: ['ceo'], cmo: ['ceo'], cro: ['ceo'],
  co_president: ['president'],
  hr: ['co_president', 'president'],
  manager: ['hr'],
  intern: ['manager'],
  cm: ['co_president', 'president', 'cmo'],
  cio: ['cto'],
  ht: ['cio', 'cto'],
  it_intern: ['ht'],
};

// Who may create which roles (admin UI + API guard).
export const CREATABLE_ROLES: Record<Role, readonly Role[]> = {
  ceo: ROLES, president: ROLES,
  co_president: ['hr', 'manager', 'intern', 'cm'],
  hr: ['manager', 'intern'],
  cio: ['ht', 'it_intern'], ht: ['it_intern'],
  pa: [], cto: [], cfo: [], cmo: [], cro: [], manager: [], cm: [], intern: [], it_intern: [],
};

// Data visibility. all = everyone; hr = manager/cm/intern roles; subtree = self + descendants; self = only self.
export type ScopeKind = 'all' | 'hr' | 'subtree' | 'self';
export const SCOPE: Record<Role, ScopeKind> = {
  ceo: 'all', pa: 'all', cto: 'all', president: 'all', co_president: 'all',
  cfo: 'all', cmo: 'all', cro: 'all',
  hr: 'hr',
  manager: 'subtree', cm: 'subtree', cio: 'subtree', ht: 'subtree',
  intern: 'self', it_intern: 'self',
};
export const HR_SCOPE_ROLES: readonly Role[] = ['manager', 'cm', 'intern'];

export const MAX_INTERNS_PER_MANAGER = 5; // PDF org chart: M1..M5 x 5 interns
