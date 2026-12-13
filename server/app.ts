import express, { type Express } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { db as defaultDb } from '../db/client';
import type { DB } from '../db/types';
import { asyncHandler } from './lib/http';
import { attachUser } from './middleware/auth';
import { csrfGuard } from './middleware/csrf';
import { errorHandler, notFound } from './middleware/error';
import { requestContext } from './middleware/requestContext';
import { probeDb } from './lib/readiness';
import { compress } from './lib/compression';
import { passwordChangeGuard } from './middleware/rbac';
import { adminJobsRouter } from './routes/adminJobs';
import { approvalsRouter } from './routes/approvals';
import { analyticsRouter } from './routes/analytics';
import { auditRouter } from './routes/audit';
import { authRouter } from './routes/auth';
import { casesRouter } from './routes/cases';
import { dashboardRouter } from './routes/dashboard';
import { dashboardAdminRouter } from './routes/dashboardAdmin';
import { dashboardTeamRouter } from './routes/dashboardTeam';
import { exportRouter } from './routes/export';
import { hierarchyRouter } from './routes/hierarchy';
import { peopleRouter, votesRouter } from './routes/governance';
import { leadsRouter } from './routes/leads';
import { meLeadsRouter } from './routes/meLeads';
import { meReportsRouter } from './routes/meReports';
import { notificationsRouter } from './routes/notifications';
import { payrollRouter } from './routes/payroll';
import { powRouter } from './routes/pow';
import { profileRouter } from './routes/profile';
import { reportsRouter } from './routes/reports';
import { meSalaryRouter, salaryRouter } from './routes/salary';
import { meSalesRouter, salesRouter } from './routes/sales';
import { meSeasonRouter, seasonsRouter } from './routes/seasons';
import { settingsRouter } from './routes/settings';
import { tasksRouter } from './routes/tasks';
import { teamsRouter } from './routes/teams';
import { uploadsRouter } from './routes/uploads';
import { usersRouter } from './routes/users';

export function createApp(
  db: DB = defaultDb,
  opts: { loginLimit?: number; uploadLimit?: number; mount?: (app: Express) => void } = {},
) {
  const app = express();
  app.locals.db = db; // read by getScope() / audit()
  app.disable('x-powered-by');
  // Request id + one access line per request, first, so even a crash below is traceable.
  app.use(requestContext);
  // gzip for JSON/text responses above 1 KB: the read fan-out is the bulk of the
  // bytes a view waits on, and repetitive JSON shrinks ~80%.
  app.use(compress());
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1); // behind Replit/nginx: real client IP
  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', csrfGuard);
  app.use('/api', attachUser(db), passwordChangeGuard);

  // Liveness: is the process up. No DB work, so a DB blip does not get the
  // container restarted while it is still able to serve reads from cache.
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  // Readiness: can it actually serve. 503 when Postgres is unreachable, so the
  // platform drains the instance instead of sending it requests it will fail.
  app.get(
    '/api/ready',
    asyncHandler(async (_req, res) => {
      const r = await probeDb(db);
      res.setHeader('Cache-Control', 'no-store');
      res.status(r.ok ? 200 : 503).json({ ok: r.ok, db: r.db, ms: r.ms });
    }),
  );

  app.use('/api/auth', authRouter(db, opts));
  app.use('/api/audit', auditRouter(db));
  app.use('/api/users', usersRouter(db));
  app.use('/api/teams', teamsRouter(db));
  app.use('/api/hierarchy', hierarchyRouter(db));
  app.use('/api/profile', profileRouter(db));
  app.use('/api/leads', leadsRouter(db));
  app.use('/api/dashboard', dashboardRouter(db));
  app.use('/api/dashboard', dashboardAdminRouter(db)); // S28 (GET /admin)
  app.use('/api/dashboard', dashboardTeamRouter(db)); // S29 (GET /cm, /cm/health, /it, POST /it/tasks)
  app.use('/api/people', peopleRouter(db)); // S30 (POST /:id/alert, /:id/fire)
  app.use('/api/votes', votesRouter(db)); // S30
  app.use('/api/me/leads', meLeadsRouter(db));
  app.use('/api/me/reports', meReportsRouter(db));
  app.use('/api/me/sales', meSalesRouter(db));
  app.use('/api/me/salary', meSalaryRouter(db));
  app.use('/api/payroll', payrollRouter(db));
  app.use('/api/reports', reportsRouter(db));
  app.use('/api/sales', salesRouter(db));
  app.use('/api/salary', salaryRouter(db));
  app.use('/api/tasks', tasksRouter(db));
  app.use('/api/approvals', approvalsRouter(db)); // S26
  app.use('/api/pow', powRouter(db)); // S27
  app.use('/api/seasons', seasonsRouter(db)); // S24
  app.use('/api/me/season', meSeasonRouter(db)); // S24
  app.use('/api/notifications', notificationsRouter(db)); // S25
  app.use('/api/uploads', uploadsRouter(db, opts));
  app.use('/api/admin/jobs', adminJobsRouter(db));
  app.use('/api/analytics', analyticsRouter(db)); // funnel, leaderboard, revenue
  app.use('/api/settings', settingsRouter(db)); // settings registry
  app.use('/api/export', exportRouter(db)); // leads.csv, reports.csv, salary.csv
  app.use('/api', casesRouter(db)); // /hr/red-dots, /hr/people-health, /hr/overview, /green-cases, /case-reviews
  opts.mount?.(app); // test hook: extra routes before the 404 handler

  app.use('/api', notFound);
  app.use(errorHandler);
  return app;
}
