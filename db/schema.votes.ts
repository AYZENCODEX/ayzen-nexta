// db/schema.votes.ts — S30. Two NEW tables; no existing table is touched.
// drizzle.config.ts: schema: ['./db/schema.ts', './db/schema.votes.ts']  ->  npm run db:generate
import { pgTable, pgEnum, uuid, text, numeric, timestamp, uniqueIndex, index, primaryKey } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './schema';
import { VOTE_STATUSES, VOTE_CHOICES } from '../shared/votes';

const tstz = (name: string) => timestamp(name, { withTimezone: true });

export const voteStatusEnum = pgEnum('vote_status', VOTE_STATUSES);
export const voteChoiceEnum = pgEnum('vote_choice', VOTE_CHOICES);

export const votes = pgTable('votes', {
  id: uuid('id').primaryKey().defaultRandom(),
  subjectUserId: uuid('subject_user_id').notNull().references(() => users.id),
  reason: text('reason').notNull(),
  status: voteStatusEnum('status').notNull().default('awaiting_ceo'),
  startedBy: uuid('started_by').notNull().references(() => users.id),
  ceoApprovedBy: uuid('ceo_approved_by').references(() => users.id),
  closesAt: tstz('closes_at'), // set when the CEO approves
  createdAt: tstz('created_at').notNull().defaultNow(),
}, (t) => [
  // at most one running vote (awaiting_ceo / open) per person
  uniqueIndex('votes_one_active_uq').on(t.subjectUserId).where(sql`${t.status} in ('awaiting_ceo', 'open')`),
  index('votes_status_idx').on(t.status, t.createdAt),
]);

export const voteBallots = pgTable('vote_ballots', {
  voteId: uuid('vote_id').notNull().references(() => votes.id, { onDelete: 'cascade' }),
  voterId: uuid('voter_id').notNull().references(() => users.id),
  choice: voteChoiceEnum('choice').notNull(),
  weight: numeric('weight', { precision: 12, scale: 2 }).notNull(), // snapshot of vote_weights at the time of the ballot
  createdAt: tstz('created_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.voteId, t.voterId] })]); // one ballot per voter
