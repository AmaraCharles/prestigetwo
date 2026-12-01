import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { ROOT } from './db.js';
import { settings } from './settings.js';
import { HttpError, serialize } from './util.js';
import { startScheduler } from './banking.js';
import { ensureSeed } from './seed.js';
import publicRoutes from './routes/public.js';
import userRoutes from './routes/user.js';
import adminRoutes from './routes/admin.js';
import staffRoutes from './routes/staff.js';
import ipnRoutes from './routes/ipn.js';
import { devOutbox, devInboxEnabled } from './notify.js';

ensureSeed();

export const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(cors({ origin: process.env.CLIENT_URL || true }));
// Keep the raw body: some payment webhooks are signed over the exact bytes received.
const keepRaw = (req, _res, buf) => { req.rawBody = buf.toString('utf8'); };
app.use(express.json({ limit: '1mb', verify: keepRaw }));
app.use(express.urlencoded({ extended: false, limit: '1mb', verify: keepRaw }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.ok = (data) => res.json(serialize(data));
  next();
});

// Maintenance mode blocks customer-facing APIs (admin & public settings stay available).
app.use(['/api/user', '/api/auth/user', '/api/staff'], (_req, _res, next) => {
  if (settings().general.maintenance) return next(new HttpError(503, settings().general.maintenance_message, { code: 'MAINTENANCE' }));
  next();
});

// Local development only: lets you read verification codes without an SMTP server.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
app.get('/api/dev/outbox', (req, res, next) => {
  if (!devInboxEnabled() || !LOOPBACK.has(req.socket.remoteAddress)) return next();
  const since = Number(req.query.since) || 0;
  res.ok(devOutbox.filter((m) => m.id > since));
});
app.use('/api', ipnRoutes);
app.use('/api', publicRoutes);
app.use('/api/user', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));

// Serve the built React app in production.
const dist = path.resolve(ROOT, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message, ...(err.extra || {}) });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(422).json({ message: 'File is too large (max 5MB)' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON body' });
  console.error(err);
  res.status(500).json({ message: 'Something went wrong. Please try again.' });
});

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT, 'src', 'index.js')) {
  const port = Number(process.env.PORT || 4000);
  app.listen(port, () => console.log(`The Prestige Crest Bank API listening on http://localhost:${port}`));
  startScheduler();
}
