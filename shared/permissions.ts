// shared/permissions.ts — role -> permission map. Used by server (requirePerm) and client (hide UI).
import type { Role } from './roles';

export const PERMS = {
  // people
  'user:read':        ['ceo','pa','cto','president','co_president','cfo','cmo','cro','hr','manager','cm','cio','ht'],
  'user:create':      ['ceo','president','co_president','hr','cio','ht'],
  'user:update':      ['ceo','president','co_president','hr','cio','ht'],
  'team:manage':      ['ceo','president','co_president','hr'],
  'profile:read':     ['ceo','pa','cto','president','co_president','cfo','cmo','cro','hr','manager','cm','cio','ht'],
  // leads
  'lead:import':      ['manager','hr','president'],
  'lead:assign':      ['manager','hr','president'],
  'lead:read':        ['ceo','president','co_president','cro','hr','manager'],
  'lead:claim':       ['intern'],
  'lead:work':        ['intern'],
  // reports
  'report:submit':    ['intern','it_intern'],
  'report:review':    ['manager','hr','co_president','president','ht','cio'], // S29: H.T / CIO review IT interns
  'report:review_hr': ['hr','co_president','president'],
  'report:missing':   ['hr','co_president','president','manager','ht','cio'], // S29
  // tasks
  'task:assign':      ['manager','hr','co_president','president','cmo','cro','ht','cio','cm'],
  'task:review':      ['manager','hr','co_president','president','ht','cio','cm'],
  'task:work':        ['intern','it_intern'],
  // sales / salary
  'sale:create':      ['intern'],
  'sale:verify':      ['manager','hr','cro'],
  'salary:prepare':   ['hr'],
  'salary:approve':   ['president'],
  'salary:pay':       ['cfo'],
  'salary:read_all':  ['ceo','president','co_president','cfo','hr'],
  // governance
  'case:review':      ['hr','co_president','president'],
  'approval:create':  ['cmo','cfo','cro','cm','hr','co_president'],
  'approval:read_all':['ceo','president','co_president','cfo'],
  'pow:log':          ['ceo','cto','president','co_president','cfo','cmo','cro','cio','ht','hr','manager','cm'],
  'pow:review':       ['ceo','president','co_president','hr','cio'],
  'fire:intern':      ['president'],
  'fire:vote:start':  ['ceo'], // PDF 3.2.2: fire vote for CMO+CRO / CFO+COO / CEO's PA needs CEO permission
  'season:manage':    ['hr','cro','president','co_president'],
  'analytics:read':   ['ceo','pa','cto','president','co_president','cfo','cmo','cro','hr'],
  'settings:edit':    ['ceo','president'],
  'audit:read':       ['ceo','president','co_president'],
} as const satisfies Record<string, readonly Role[]>;

export type Perm = keyof typeof PERMS;

export function can(role: Role, perm: Perm): boolean {
  return (PERMS[perm] as readonly Role[]).includes(role);
}
export function canAny(role: Role, perms: Perm[]): boolean {
  return perms.some((p) => can(role, p));
}
