import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertDemoSeedAllowed } from '../db/seed';

test('demo seed is refused in production unless it is explicitly allowed', () => {
  assert.throws(() => assertDemoSeedAllowed({ NODE_ENV: 'production' } as NodeJS.ProcessEnv), /Refusing to seed the demo org/);
  assert.doesNotThrow(() => assertDemoSeedAllowed({ NODE_ENV: 'production', SEED_DEMO_ALLOW: '1' } as NodeJS.ProcessEnv));
});

test('demo seed stays available in dev and test', () => {
  assert.doesNotThrow(() => assertDemoSeedAllowed({ NODE_ENV: 'development' } as NodeJS.ProcessEnv));
  assert.doesNotThrow(() => assertDemoSeedAllowed({ NODE_ENV: 'test' } as NodeJS.ProcessEnv));
  assert.doesNotThrow(() => assertDemoSeedAllowed({} as NodeJS.ProcessEnv));
});
