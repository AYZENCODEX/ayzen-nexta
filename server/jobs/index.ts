// S17 — scheduled jobs. Started from server/index.ts only (never from tests).
import cron from 'node-cron';
import type { DB } from '../../db/types';
import { dhakaDay } from '../../shared/time';
import { createDailyTasks } from './dailyTasks';

async function runDaily(db: DB, why: string) {
  try {
    const r = await createDailyTasks(db, dhakaDay());
    console.log(`[jobs] daily tasks (${why}): ${r.created} created for ${r.interns} interns`);
  } catch (e) {
    console.error(`[jobs] daily tasks (${why}) failed`, e);
  }
}

/** 00:05 Dhaka every day, plus one catch-up run at start (idempotent, so a restart never duplicates). */
export function startJobs(db: DB): () => void {
  const task = cron.schedule('5 0 * * *', () => { void runDaily(db, 'cron'); }, { timezone: 'Asia/Dhaka' });
  void runDaily(db, 'startup');
  return () => { void task.stop(); };
}
