import path from 'node:path';
import cors from 'cors';
import express, { Router } from 'express';
import { gzip } from './compress';
import { env, warnAboutDefaults } from './env';
import { errorMiddleware, handler } from './http';
import { reconcile } from './posting';
import { actionRoutes } from './routes/actions';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { backupRoutes, RESTORE_PATH, restoreBody } from './routes/backup';
import { billingLinkRoutes, LINK_RESTORE_PATH, linkRestoreBody } from './routes/billingLink';
import { demoRoutes } from './routes/demo';
import { deliveryRoutes } from './routes/deliveries';
import { liveRoutes } from './routes/live';
import { publicRoutes } from './routes/public';
import { reportRoutes } from './routes/reports';
import { roleRoutes } from './routes/roles';
import { purchasingRoutes } from './routes/purchasing';
import { unitRoutes } from './routes/units';
import { startLink } from './billing/link';
import { markInk } from './billing/sync';
import { cleanStaleLoadLines } from './orderLoads';
import { demoDrafts, seedDemo } from './demo/seed';
import { ensureShop, seedAdmin } from './setup';
import { getRepo, initRepo } from './store';

const RECONCILE_EVERY_MS = 5 * 60 * 1000;

async function main(): Promise<void> {
  warnAboutDefaults();
  if (env.demo && env.mongoUri) {
    throw new Error('DEMO=1 with MONGO_URI set: demo mode only runs on the local file store, never a database.');
  }
  const repo = await initRepo();
  if (env.demo && (await repo.countPeople()) === 0) {
    await seedDemo(repo);
    console.log('[demo] sample data loaded');
  }
  if (env.demo) demoDrafts();
  await ensureShop(repo);
  await seedAdmin(repo);

  const app = express();
  // Behind Caddy on the server, so the client address comes from X-Forwarded-For. The login
  // limit needs the real address, not Caddy's.
  app.set('trust proxy', 'loopback');
  // The /stock folder of billing's bare-number address (2026-12-21) is this same site: the prefix
  // comes off before anything else looks at the path. The website's files are built under
  // /stock/assets, so this is also how they load at stock's own address.
  app.use((req, _res, next) => {
    if (req.url === '/stock' || req.url.startsWith('/stock/') || req.url.startsWith('/stock?')) {
      req.url = req.url.slice('/stock'.length) || '/';
      if (req.url.startsWith('?')) req.url = '/' + req.url;
    }
    next();
  });
  // Before everything else, so answers and the website go out gzipped (never the live stream).
  app.use(gzip());
  // A restore carries the whole store: its own large limit, for the admin only, before the general one.
  app.use(RESTORE_PATH, ...restoreBody);
  // Billing's whole-shop restore: the link key first, then the same large limit.
  app.use(LINK_RESTORE_PATH, ...linkRestoreBody);
  app.use(express.json({ limit: '3mb' }));
  app.use(cors({ origin: env.corsOrigins.length ? env.corsOrigins : true }));

  const api = Router();
  api.get(
    '/health',
    handler(async (_req, res) => {
      res.json({ ok: true, storage: getRepo().kind });
    }),
  );
  // Billing's server, with the shared key; not a person's login.
  api.use('/billing-link', billingLinkRoutes);
  // The customer's tracking and location links: no sign-in, a signed token instead.
  api.use(publicRoutes);
  api.use(authRoutes);
  api.use(liveRoutes);
  api.use(adminRoutes);
  api.use(backupRoutes);
  api.use(roleRoutes);
  api.use(actionRoutes);
  api.use(reportRoutes);
  api.use(deliveryRoutes);
  api.use(purchasingRoutes);
  api.use(unitRoutes);
  if (env.demo) api.use(demoRoutes);
  api.use((_req, res) => {
    res.status(404).json({ error: 'No such address' });
  });
  app.use('/api', api);

  const webDist = path.join(__dirname, '..', '..', 'web', 'dist');
  // Built files carry a hash in their name, so they never change: kept for a year. The page
  // itself is checked every time, so a new build is picked up at once.
  app.use(
    express.static(webDist, {
      setHeaders: (res, file) => {
        if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else if (path.basename(file) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(webDist, 'index.html'), (err) => {
      if (err) res.status(404).send('Website build not found. Run npm run build first.');
    });
  });
  app.use(errorMiddleware);

  // The cache is put right from the ledger on start and every few minutes after.
  const check = () =>
    reconcile(getRepo())
      .then((r) => r.fixed.length && console.warn('[stock] reconcile fixed ' + r.fixed.length + ' numbers'))
      .catch((err) => console.error('[stock] reconcile failed', err));
  await check();
  setInterval(check, RECONCILE_EVERY_MS).unref();

  // Bills read before the handwriting mark existed are marked once, so Home counts them by query.
  await markInk(repo)
    .then((n) => n && console.log('[store] marked handwriting on ' + n + ' older bills'))
    .catch((err: Error) => console.error('[store] marking handwriting failed:', err.message));
  await cleanStaleLoadLines(repo)
    .then((n) => n && console.log('[store] took ' + n + ' cancelled-order lines off carrier loads'))
    .catch((err: Error) => console.error('[store] load cleanup failed:', err.message));
  startLink();

  app.listen(env.port, () => {
    console.log('[server] listening on http://localhost:' + env.port);
  });
}

main().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
