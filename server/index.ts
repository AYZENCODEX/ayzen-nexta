import path from 'node:path';
import { db } from '../db/client';
import { createApp } from './app';
import { startJobs } from './jobs';
import { errorHandler } from './middleware/error';
import { mountStatic } from './lib/static';

const app = createApp();

if (process.env.NODE_ENV === 'production') {
  // Hashed assets get an immutable cache; index.html must always revalidate.
  mountStatic(app, path.resolve(process.cwd(), 'client/dist'));
  app.use(errorHandler);
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Nexta API listening on :${port}`));
if (process.env.DISABLE_JOBS !== '1') startJobs(db);
