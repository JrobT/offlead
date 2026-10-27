import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { Env } from './env';
import { apiError, originGuard, parseOrigins, requireJson } from './guards';
import { handleLoops } from './loops';

export const app = new Hono<{ Bindings: Env }>();

app.use('*', async (c, next) => {
  const allowed = parseOrigins(c.env.ALLOWED_ORIGINS);
  return cors({ origin: (origin) => (allowed.includes(origin) ? origin : null) })(c, next);
});

app.onError((err, c) => {
  // Name only: messages and stacks can contain request data.
  console.error(JSON.stringify({ route: `${c.req.method} ${c.req.path}`, error: err.name }));
  return apiError(c, 500, { error: 'internal', message: 'Something went wrong.' });
});

app.get('/health', (c) => c.json({ ok: true }));

app.post(
  '/loops',
  originGuard,
  requireJson,
  bodyLimit({
    maxSize: 2048,
    onError: (c) =>
      apiError(c, 413, { error: 'invalid_request', message: 'Request body too large.' }),
  }),
  handleLoops,
);

export default app;
