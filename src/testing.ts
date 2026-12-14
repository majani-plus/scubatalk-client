/**
 * A fake ScubaBoard for tests.
 * @module scubatalk-client/testing
 */
// Test helpers for apps built on scubatalk-client: a fake ScubaBoard you pass as `fetch`.
//
//   import { createMockSite, reply, page } from 'scubatalk-client/testing';
//   const site = createMockSite([
//     ['GET', '/threads/1/', () => reply.html(page({ loggedIn: true, body: '...' }))],
//     ['POST', '/threads/1/add-reply', () => reply.floodControl(28)],
//   ]);
//   const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100 });

/** Answers one route. `req` is the real `Request`; `info.call` counts calls to this route, starting at 1. */
export type MockHandler = (req: Request, info: { call: number }) => Response | Promise<Response>;
/** [method, path or pattern (matched against path + query, without the /community prefix), handler] */
export type MockRoute = [method: string, path: string | RegExp, handler: MockHandler];

/** The fake site from {@link createMockSite}. */
export interface MockSite {
  /** Pass it as the client's `fetch` option. Aborting the request's signal rejects the call, as real `fetch` does. */
  fetch: typeof fetch;
  /** Every request received, in order (clones, so bodies are readable). */
  requests: Request[];
  /** Requests matching a method and path. */
  calls(method: string, path: string | RegExp): Request[];
}

/**
 * A fake ScubaBoard to pass to the client as its `fetch`. The first route whose method and path match answers;
 * anything else gets a 404 error page reading "No mock for METHOD path", which the client reports as `NOT_FOUND`.
 * Paths are matched without the `/community` prefix (`opts.basePath` changes it).
 *
 * @example
 * ```ts
 * import { ScubaTalk } from 'scubatalk-client';
 * import { createMockSite, page, reply } from 'scubatalk-client/testing';
 *
 * const site = createMockSite([
 *   ['GET', '/misc/style', () => reply.html(page({ loggedIn: true }))],
 *   ['POST', '/threads/5/add-reply', () => reply.json({ status: 'ok', redirect: 'https://scubaboard.com/community/threads/t.5/post-9' })],
 * ]);
 * const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100 });
 * const { postId } = await db.threads.reply(5, '<p>Hi</p>'); // 9
 * ```
 */
export function createMockSite(routes: MockRoute[], opts: { basePath?: string } = {}): MockSite {
  const base = opts.basePath ?? '/community';
  const requests: Request[] = [];
  const counts = new Map<MockRoute, number>();
  const target = (req: Request) => {
    const u = new URL(req.url);
    return (u.pathname.startsWith(base) ? u.pathname.slice(base.length) : u.pathname) + u.search;
  };
  const matches = (path: string | RegExp, t: string) => (typeof path === 'string' ? t === path || t.split('?')[0] === path : path.test(t));
  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    requests.push(req.clone());
    const t = target(req);
    const route = routes.find(([m, path]) => m === req.method && matches(path, t));
    if (!route)
      return new Response(
        `<html data-template="error"><div class="blockMessage blockMessage--error">No mock for ${req.method} ${t}</div></html>`,
        { status: 404, headers: { 'content-type': 'text/html' } },
      );
    const call = (counts.get(route) ?? 0) + 1;
    counts.set(route, call);
    const res = Promise.resolve(route[2](req, { call }));
    // Abort like real fetch, from the caller's signal. `req.signal` alone isn't enough: undici follows the
    // caller's signal through a WeakRef, so once `req` is garbage-collected its signal never fires.
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (!signal) return res;
    return new Promise<Response>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      res.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  };
  return {
    fetch: fetchFn as typeof fetch,
    requests,
    calls: (method, path) => requests.filter((r) => r.method === method && matches(path, target(r))),
  };
}

const withCookies = (res: Response, cookies: string[] = []) => {
  for (const c of cookies) res.headers.append('set-cookie', c);
  return res;
};

/** Ready-made responses, including every error the SDK classifies. */
export const reply = {
  /** HTML response, 200 by default. `cookies` are `Set-Cookie` strings; `headers` are added. */
  html: (body: string, init: { status?: number; cookies?: string[]; headers?: Record<string, string> } = {}) =>
    withCookies(
      new Response(body, { status: init.status ?? 200, headers: { 'content-type': 'text/html; charset=utf-8', ...init.headers } }),
      init.cookies,
    ),
  /** JSON response of `body`, 200 by default. Options as for `html`. */
  json: (body: object, init: { status?: number; cookies?: string[]; headers?: Record<string, string> } = {}) =>
    withCookies(
      new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { 'content-type': 'application/json', ...init.headers } }),
      init.cookies,
    ),
  /** A redirect to `location` (303 by default), optionally setting cookies. */
  redirect: (location: string, status = 303, cookies?: string[]) =>
    withCookies(new Response(null, { status, headers: { location } }), cookies),
  /** XenForo JSON-mode error, as returned for permission, validation and similar failures. */
  xfError: (message: string | string[] | Record<string, string>, status = 200) =>
    reply.json({ status: 'error', errors: typeof message === 'string' ? [message] : message }, { status }),
  /**
   * XenForo's "You must wait at least N seconds" error: `RATE_LIMITED` with `retryAfter: seconds`.
   * A wait within `retry.maxRetryAfter` (30 s by default) is waited out and retried first.
   */
  floodControl: (seconds: number) => reply.xfError(`You must wait at least ${seconds} seconds before performing this action.`),
  /** XenForo's "Security error occurred" error (HTTP 400). The client fetches a new token and resends once; a second one is `CSRF`. */
  csrfError: () => reply.xfError('Security error occurred. Please press back, refresh the page, and try again.', 400),
  /** "You must be logged-in to do that." (HTTP 403): `AUTH_REQUIRED` for a guest, `SESSION_EXPIRED` if the client was logged in. */
  loginRequired: () => reply.xfError('You must be logged-in to do that.', 403),
  /** "You do not have permission…" (HTTP 403): `FORBIDDEN`, with the site's sentence in `details`. */
  noPermission: () => reply.xfError('You do not have permission to view this page or perform this action.', 403),
  /** An HTML 404 error page, "The requested {what} could not be found.": `NOT_FOUND`. */
  notFound: (what = 'thread') =>
    reply.html(page({ template: 'error', error: `The requested ${what} could not be found.` }), { status: 404 }),
  /** A Cloudflare "Just a moment..." page (HTTP 403, `cf-mitigated: challenge`): `CHALLENGE`. */
  challenge: () =>
    reply.html('<html><head><title>Just a moment...</title></head><body class="challenge-platform"></body></html>', {
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
    }),
  /**
   * A plain error page with `status` (503 by default) and optional headers such as `retry-after`.
   * 5xx is `SERVER`, retried for reads; 429 is `RATE_LIMITED`.
   */
  serverError: (status = 503, headers?: Record<string, string>) =>
    reply.html('<html><body>Service Unavailable</body></html>', { status, headers }),
  /** Rejects like fetch does when the network is down. */
  networkError: (): Promise<Response> => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })),
  /** Never answers; resolves only when the request is aborted (for timeout tests). */
  hang: (req: Request): Promise<Response> =>
    new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(req.signal.reason), { once: true })),
};

/** Minimal XenForo-shaped page with the session markers the SDK reads. */
export function page(
  opts: {
    loggedIn?: boolean;
    csrf?: string;
    user?: { id: number; name: string };
    template?: string;
    title?: string;
    canonical?: string;
    body?: string;
    error?: string;
  } = {},
) {
  const user = opts.loggedIn ? (opts.user ?? { id: 1, name: 'tester' }) : undefined;
  return `<!DOCTYPE html><html data-template="${opts.template ?? 'page'}" data-logged-in="${opts.loggedIn ? 'true' : 'false'}" data-csrf="${opts.csrf ?? '1700000000,00000000000000000000000000000000'}">
<head>${opts.canonical ? `<link rel="canonical" href="${opts.canonical}" />` : ''}</head><body>
${user ? `<a href="/community/account/" class="p-navgroup-link p-navgroup-link--user"><span class="avatar avatar--xxs"><img src="/a.jpg" alt="${user.name}" class="avatar-u${user.id}-xxs"></span><span class="p-navgroup-linkText">${user.name}</span></a>` : ''}
<div class="p-body-pageContent">${opts.title ? `<h1 class="p-title-value">${opts.title}</h1>` : ''}${opts.error ? `<div class="blockMessage blockMessage--error">${opts.error}</div>` : ''}${opts.body ?? ''}</div>
</body></html>`;
}
