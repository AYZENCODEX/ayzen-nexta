import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { db } from '../db/client';
import { createApp } from './app';
import { startJobs } from './jobs';
import { errorHandler } from './middleware/error';

const app = createApp();

if (process.env.NODE_ENV === 'production') {
  const dist = path.resolve(process.cwd(), 'client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^\/(?!api(\/|$)).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Nexta API listening on :${port}`));
if (process.env.DISABLE_JOBS !== '1') startJobs(db);
