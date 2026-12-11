import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { stashRoutes } from './routes/stash.js';
import { unlockRoutes } from './routes/unlock.js';
import { earningsRoutes } from './routes/earnings.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { withdrawRoutes } from './routes/withdraw.js';
import { payRoutes } from './routes/pay.js';
import { settingsRoutes } from './routes/settings.js';
import { sellerRoutes } from './routes/seller.js';
import { registerShareRoutes } from './routes/share.js';
import { requireAuth } from './middleware/auth.js';
import { rateLimit } from './middleware/ratelimit.js';
import { requestBodyLimit } from './middleware/requestBodyLimit.js';

import {
  recoverPendingMelts,
  recoverMintFailures,
  recoverLostSwaps,
  cleanupStaleQuotes,
} from './lib/recovery.js';

const app = new Hono();

const configuredCorsOrigins =
  process.env.CORS_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean) ?? [];
const localDevOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
];
const corsOrigins =
  process.env.NODE_ENV === 'production' && configuredCorsOrigins.length > 0
    ? configuredCorsOrigins
    : [...new Set([...configuredCorsOrigins, ...localDevOrigins])];

// Security headers
app.use('*', async (c, next) => {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  if (process.env.NODE_ENV === 'production') {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  await next();
});

// Enable CORS for frontend
app.use(
  '*',
  cors({
    origin: corsOrigins,
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })
);

// Limit request body size to 1MB to prevent heap exhaustion attacks
// Registered after CORS/Security headers so early 413 responses include CORS headers
app.use('*', requestBodyLimit);

// Health check
app.get('/api/health', (c) => c.json({ status: 'ok', name: 'Stashu API', version: '0.1.0' }));

// Public API routes (rate limited)
app.use('/api/unlock/*', rateLimit(60_000, 30)); // 30 req/min
app.use('/api/pay/*', rateLimit(60_000, 60)); // 60 req/min (client polls every 2.5s)
app.route('/api/unlock', unlockRoutes);
app.route('/api/pay', payRoutes);

// Stash routes — GET is public (buyer preview), POST requires auth (prevents spoofing)
app.use('/api/stash/*', rateLimit(60_000, 10)); // 10 req/min
app.post('/api/stash', requireAuth); // Auth only on creation, not preview
app.post('/api/stash/:id/visibility', requireAuth); // Auth on visibility toggle
app.route('/api/stash', stashRoutes);

// Seller storefront — public, no auth
app.use('/api/seller/*', rateLimit(60_000, 30)); // 30 req/min
app.route('/api/seller', sellerRoutes);

// Protected API routes (require Nostr signature)
app.use('/api/earnings/*', requireAuth);
app.use('/api/dashboard/*', requireAuth);
app.use('/api/withdraw/*', requireAuth);
app.use('/api/settings/*', requireAuth);

app.route('/api/earnings', earningsRoutes);
app.route('/api/dashboard', dashboardRoutes);
app.route('/api/withdraw', withdrawRoutes);
app.route('/api/settings', settingsRoutes);

// Production: serve built client as static files with SPA fallback
if (process.env.NODE_ENV === 'production') {
  // Per-stash share cards. Registered ahead of the static handlers so a
  // crawler asking for a stash link gets that stash's Open Graph tags rather
  // than the generic ones compiled into index.html.
  registerShareRoutes(app);

  app.use('/*', serveStatic({ root: './client/dist' }));

  // SPA fallback — serve index.html for any non-API route that didn't match a static file
  app.get('*', serveStatic({ root: './client/dist', path: 'index.html' }));
}

// Recovery — settle melts the mint never answered, retry failed mints, credit
// swaps whose reply was lost, then settle or clear Lightning quotes nobody
// polled. Runs at startup and every 5 minutes.
let recovery: Promise<void> | null = null;
function runRecovery() {
  // One run at a time: against a slow mint, a run can outlast the interval
  recovery ??= recoverPendingMelts()
    .then(() => recoverMintFailures())
    .then(() => recoverLostSwaps())
    .then(() => cleanupStaleQuotes())
    .catch((err) => console.error('Recovery error:', err))
    .finally(() => {
      recovery = null;
    });
}
runRecovery();
setInterval(runRecovery, 300_000).unref();

const port = Number(process.env.PORT) || 3000;
console.log(`🐿️ Stashu server running on http://localhost:${port}`);

serve({ fetch: app.fetch, port });
