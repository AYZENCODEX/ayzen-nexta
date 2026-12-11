// db/queries/notifications.ts — S25. Every function is bound to ONE user id: nobody can read or touch another user's rows.
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { notifications } from '../schema';
import { DomainError } from '../errors';
import type { DB } from '../types';

export async function listNotifications(db: DB, userId: string, o: { unread?: boolean; page: number; pageSize: number }) {
  const where = and(eq(notifications.userId, userId), o.unread ? isNull(notifications.readAt) : undefined);
  const [items, [t]] = await Promise.all([
    db.select({
      id: notifications.id, kind: notifications.kind, title: notifications.title, body: notifications.body,
      link: notifications.link, readAt: notifications.readAt, createdAt: notifications.createdAt,
    }).from(notifications).where(where)
      .orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(o.pageSize).offset((o.page - 1) * o.pageSize),
    db.select({ n: count() }).from(notifications).where(where),
  ]);
  return { items, total: Number(t?.n ?? 0), page: o.page, pageSize: o.pageSize };
}

export async function unreadCount(db: DB, userId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(r?.n ?? 0);
}

/** Marks one of the user's own notifications as read. Someone else's / unknown id -> 404. Already read -> unchanged (first read time is kept). */
export async function markRead(db: DB, userId: string, id: string): Promise<void> {
  const [own] = await db.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
  if (!own) throw new DomainError('not_found', 'Notification not found');
  await db.update(notifications).set({ readAt: sql`now()` }).where(and(eq(notifications.id, id), eq(notifications.userId, userId), isNull(notifications.readAt)));
}

export async function markAllRead(db: DB, userId: string): Promise<number> {
  const r = await db.update(notifications).set({ readAt: sql`now()` }).where(and(eq(notifications.userId, userId), isNull(notifications.readAt))).returning({ id: notifications.id });
  return r.length;
}
