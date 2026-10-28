import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { handleData } from './data';
import type { Env } from './env';
import { handleEvents } from './events';
import { handleGeocode, handleGeocodePost } from './geocode';
import { apiError, originGuard, parseOrigins, requireJson } from './guards';
import { killSwitch } from './limits';
import { handleLoops } from './loops';
import { handleParkScores, handleReport } from './reports';
import { runDailyCleanup } from './retention';
import { handleRouteHome } from './routehome';

export const app = new Hono<{ Bindings: Env }>();

/**
 * Security headers on every response, errors and preflights included (T31).
 * The API only ever returns JSON or bytes, so its CSP allows nothing at all.
 * Cross-Origin-Resource-Policy only affects no-cors loads (an <img> or <script>
 * on another site); the app's CORS fetches are governed by the allowlist below.
 */
const SECURITY_HEADERS = secureHeaders({
  contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  strictTransportSecurity: 'max-age=31536000; includeSubDomains',
  xFrameOptions: 'DENY',
  referrerPolicy: 'no-referrer',
});
app.use('*', SECURITY_HEADERS);

app.use('*', async (c, next) => {
  const allowed = parseOrigins(c.env.ALLOWED_ORIGINS);
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
    // So the app can read how long to wait after a 429 ("Busy morning").
    exposeHeaders: ['Retry-After'],
  })(c, next);
});

app.onError((err, c) => {
  // Name only: messages and stacks can contain request data.
  console.error(JSON.stringify({ route: `${c.req.method} ${c.req.path}`, error: err.name }));
  return apiError(c, 500, { error: 'internal', message: 'Something went wrong.' });
});

/** The guards every JSON POST goes through, in order: Origin, Content-Type, body size. */
const postGuards = (maxBytes: number) =>
  [
    originGuard,
    requireJson,
    bodyLimit({
      maxSize: maxBytes,
      onError: (c) =>
        apiError(c, 413, { error: 'invalid_request', message: 'Request body too large.' }),
    }),
  ] as const;

app.get('/health', (c) => c.json({ ok: true }));

app.post('/loops', killSwitch('routing'), ...postGuards(2048), handleLoops);
app.post('/route-home', killSwitch('routing'), ...postGuards(1024), handleRouteHome);
app.post('/reports', killSwitch('reports'), ...postGuards(1024), handleReport);
app.post('/events', killSwitch('events'), ...postGuards(16_384), handleEvents);
// The postcode travels in the body (PRIV-03). Same validation and limits as the GET.
app.post('/geocode', ...postGuards(256), handleGeocodePost);

// GETs have no body, but a foreign Origin is still turned away.
// GET /geocode is deprecated (the postcode is in the URL): kept one release for older builds.
app.get('/geocode', originGuard, handleGeocode);
app.get('/park-scores', killSwitch('reports'), originGuard, handleParkScores);
app.get('/data/:file', originGuard, handleData);

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
  /** The daily cron (see `[triggers]` in wrangler.toml): purge old reports and expired counters. */
  scheduled: (_controller: ScheduledController, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(runDailyCleanup(env));
  },
} satisfies ExportedHandler<Env>;
