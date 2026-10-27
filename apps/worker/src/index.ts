import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from './env';
import { handleLoops } from './loops';

export const app = new Hono<{ Bindings: Env }>();

app.use('*', async (c, next) => {
  const allowed = c.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  return cors({ origin: (origin) => (allowed.includes(origin) ? origin : null) })(c, next);
});

app.get('/health', (c) => c.json({ ok: true }));
app.post('/loops', handleLoops);

export default app;
