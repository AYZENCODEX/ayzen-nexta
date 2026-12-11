// S16 — pure helpers behind the task screens (overdue, month stat, per-intern summary, board columns).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLUMNS, columnOf, dhakaMonthOf, isOverdue, monthProgress, percent, summarizeByIntern } from '../client/src/components/tasks/taskUi';

const NOW = Date.parse('2026-12-07T06:00:00Z');
const past = '2026-12-06T10:00:00Z';
const future = '2026-12-09T10:00:00Z';

test('isOverdue: only unfinished tasks past their due time', () => {
  assert.equal(isOverdue({ status: 'claimed', dueAt: past }, NOW), true);
  assert.equal(isOverdue({ status: 'in_progress', dueAt: past }, NOW), true);
  assert.equal(isOverdue({ status: 'rejected', dueAt: past }, NOW), true);
  assert.equal(isOverdue({ status: 'open', dueAt: past }, NOW), true);
  assert.equal(isOverdue({ status: 'claimed', dueAt: future }, NOW), false);
  assert.equal(isOverdue({ status: 'claimed', dueAt: null }, NOW), false);
  assert.equal(isOverdue({ status: 'submitted', dueAt: past }, NOW), false);
  assert.equal(isOverdue({ status: 'approved', dueAt: past }, NOW), false);
});

test('percent clamps to 0..100', () => {
  assert.equal(percent(3, 10), 30);
  assert.equal(percent(12, 10), 100);
  assert.equal(percent(-2, 10), 0);
  assert.equal(percent(1, 0), 0);
});

test('dhakaMonthOf uses Asia/Dhaka, not UTC', () => {
  assert.equal(dhakaMonthOf('2026-11-30T20:00:00Z'), '2026-12'); // 02:00 on 1 Dec in Dhaka
  assert.equal(dhakaMonthOf('2026-12-07T06:00:00Z'), '2026-12');
});

test('monthProgress: approved ÷ tasks created this month', () => {
  const tasks = [
    { status: 'approved' as const, createdAt: '2026-12-02T05:00:00Z' },
    { status: 'approved' as const, createdAt: '2026-12-03T05:00:00Z' },
    { status: 'claimed' as const, createdAt: '2026-12-04T05:00:00Z' },
    { status: 'approved' as const, createdAt: '2026-11-10T05:00:00Z' }, // last month: ignored
  ];
  assert.deepEqual(monthProgress(tasks, '2026-12'), { approved: 2, total: 3 });
  assert.deepEqual(monthProgress([], '2026-12'), { approved: 0, total: 0 });
});

test('summarizeByIntern: pct, overdue (any month), open pool skipped, most overdue first', () => {
  const t = (assigneeId: string | null, status: 'approved' | 'claimed' | 'submitted' | 'open', createdAt: string, dueAt: string | null) =>
    ({ assigneeId, assigneeUsername: assigneeId, status, createdAt, dueAt });
  const rows = summarizeByIntern([
    t('a1', 'approved', '2026-12-01T05:00:00Z', null),
    t('a1', 'claimed', '2026-12-02T05:00:00Z', future),
    t('a1', 'submitted', '2026-12-02T05:00:00Z', past),
    t('b1', 'claimed', '2026-11-01T05:00:00Z', past), // created last month, still overdue
    t('b1', 'claimed', '2026-12-02T05:00:00Z', past),
    t(null, 'open', '2026-12-02T05:00:00Z', past),
  ], '2026-12', NOW);
  assert.deepEqual(rows.map((r) => r.username), ['b1', 'a1']);
  const b1 = rows[0]!;
  assert.equal(b1.overdue, 2);
  assert.equal(b1.total, 1);
  assert.equal(b1.pct, 0);
  const a1 = rows[1]!;
  assert.deepEqual([a1.approved, a1.total, a1.pct, a1.overdue, a1.submitted], [1, 3, 33, 0, 1]);
});

test('columnOf: rejected sits in In progress, open is not on a personal board', () => {
  assert.equal(columnOf('claimed'), 'claimed');
  assert.equal(columnOf('in_progress'), 'in_progress');
  assert.equal(columnOf('rejected'), 'in_progress');
  assert.equal(columnOf('submitted'), 'submitted');
  assert.equal(columnOf('approved'), 'done');
  assert.equal(columnOf('open'), null);
  assert.deepEqual(COLUMNS.map((c) => c.label), ['Claimed', 'In progress', 'Submitted', 'Done']);
});
