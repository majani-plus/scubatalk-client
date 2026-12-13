// Custom middleware: timing log + a tiny in-memory cache for forum list pages.
import { type Middleware, ScubaTalk } from '../src/index.ts';

const timing: Middleware = async (ctx, next) => {
  const t = Date.now();
  const res = await next(ctx);
  console.log(`${ctx.method} ${ctx.url.pathname} → ${res.status} in ${Date.now() - t} ms (attempt ${ctx.attempt})`);
  return res;
};

const cache = new Map<string, { at: number; body: string; status: number }>();
const cacheForumList: Middleware = async (ctx, next) => {
  if (ctx.method !== 'GET' || !ctx.url.pathname.endsWith('/forums/')) return next(ctx);
  const hit = cache.get(ctx.url.href);
  if (hit && Date.now() - hit.at < 60_000) return new Response(hit.body, { status: hit.status, headers: { 'content-type': 'text/html' } });
  const res = await next(ctx);
  cache.set(ctx.url.href, { at: Date.now(), body: await res.clone().text(), status: res.status });
  return res;
};

const db = new ScubaTalk({ use: [timing, cacheForumList] });
await db.forums.list();
await db.forums.list(); // served from cache
