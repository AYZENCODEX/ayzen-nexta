import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_STATUSES, canTaskTransition, clampDone, initialTaskStatus, type TaskActorKind, type TaskStatus,
} from '../shared/tasks';

const ALLOWED: Array<[TaskStatus, TaskStatus, TaskActorKind]> = [
  ['open', 'claimed', 'assignee'],
  ['claimed', 'in_progress', 'assignee'],
  ['claimed', 'open', 'assignee'],
  ['in_progress', 'open', 'assignee'],
  ['in_progress', 'submitted', 'assignee'],
  ['rejected', 'in_progress', 'assignee'],
  ['submitted', 'approved', 'reviewer'],
  ['submitted', 'rejected', 'reviewer'],
  ['claimed', 'approved', 'system'],
];

describe('task state machine', () => {
  test('every allowed move is allowed for its actor', () => {
    for (const [from, to, kind] of ALLOWED) assert.equal(canTaskTransition(from, to, kind), true, `${from}->${to} by ${kind}`);
  });

  test('everything else is refused (exhaustive over all status pairs and actors)', () => {
    const kinds: TaskActorKind[] = ['assignee', 'reviewer', 'system'];
    for (const from of TASK_STATUSES) for (const to of TASK_STATUSES) for (const kind of kinds) {
      const expected = ALLOWED.some(([f, t, k]) => f === from && t === to && k === kind);
      assert.equal(canTaskTransition(from, to, kind), expected, `${from}->${to} by ${kind}`);
    }
  });

  test('open -> approved is illegal for everybody', () => {
    for (const kind of ['assignee', 'reviewer', 'system'] as const) assert.equal(canTaskTransition('open', 'approved', kind), false);
  });

  test('only a reviewer decides on a submitted task; the assignee cannot approve own work', () => {
    assert.equal(canTaskTransition('submitted', 'approved', 'assignee'), false);
    assert.equal(canTaskTransition('submitted', 'rejected', 'assignee'), false);
    assert.equal(canTaskTransition('submitted', 'approved', 'system'), false);
  });

  test('approved is terminal', () => {
    for (const to of TASK_STATUSES) for (const kind of ['assignee', 'reviewer', 'system'] as const) {
      assert.equal(canTaskTransition('approved', to, kind), false);
    }
  });

  test('initial status: assignee -> claimed, none -> open', () => {
    assert.equal(initialTaskStatus(true), 'claimed');
    assert.equal(initialTaskStatus(false), 'open');
  });

  test('clampDone keeps done inside 0..target', () => {
    assert.equal(clampDone(3, 2, 10), 5);
    assert.equal(clampDone(8, 5, 10), 10);
    assert.equal(clampDone(2, -5, 10), 0);
    assert.equal(clampDone(10, 1, 10), 10);
    assert.equal(clampDone(0, 0, 1), 0);
  });
});
