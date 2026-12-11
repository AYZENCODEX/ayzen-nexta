// Small helpers shared by the lead screens (pool, my users).
import type { LeadStatus } from '../../../shared/dots';

export type Tone = 'gray' | 'green' | 'red' | 'yellow' | 'blue' | 'indigo';

export function statusTone(s: LeadStatus): Tone {
  if (s === 'sold') return 'green';
  if (s === 'assigned') return 'blue';
  if (s === 'messaged' || s === 'replied' || s === 'interested' || s === 'convinced') return 'indigo';
  if (s === 'no_seen' || s === 'no_reply') return 'yellow';
  if (s === 'not_interested' || s === 'spam') return 'red';
  return 'gray'; // new, dnc
}

export const statusLabel = (s: string) => s.replace(/_/g, ' ');
