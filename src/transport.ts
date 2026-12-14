// HTTP layer: middleware chain, cookie jar, redirects, queue/throttle, cancellation helpers, redaction.
// Policy (retries, CSRF refresh, re-auth, write verification) lives in the request executor in client.ts,
// because it needs the classified response body.
import type { SessionCookies } from './types.ts';

/** One HTTP attempt as it flows through middleware. Middleware may read and change any field. */
export interface RequestContext {
  /** SDK operation, e.g. "threads.reply" or "custom.something". */
  readonly operation: string;
  /** Absolute request URL. For GETs, the call's fields are already in its query string. */
  url: URL;
  /** HTTP method. */
  method: 'GET' | 'POST';
  /** Request headers to send. */
  headers: Headers;
  /** Request body: the SDK sends `FormData` for POSTs and nothing for GETs. */
  body?: FormData | URLSearchParams | string;
  /** Safe to repeat without side effects. */
  readonly idempotent: boolean;
  /** 'high' for user-facing requests, 'low' for polling and prefetch. */
  readonly priority: 'high' | 'low';
  /** 1 for the first attempt. */
  readonly attempt: number;
  /** Fires on caller cancel, overall deadline or attempt timeout. */
  readonly signal: AbortSignal;
  /** Free space for middleware. */
  readonly meta: Record<string, unknown>;
}

/** Hands a request on down the chain: to the next middleware, or to `fetch` at the end. */
export type Next = (ctx: RequestContext) => Promise<Response>;
/**
 * One step in the request chain. It may read or change `ctx`, then call `next(ctx)` and return (or replace) its response.
 * Add it with the `use` client option; yours run outermost, before the built-in cookie/redirect and queue middleware.
 */
export type Middleware = (ctx: RequestContext, next: Next) => Promise<Response>;

export function compose(middleware: Middleware[], terminal: Next): Next {
  return middleware.reduceRight<Next>((next, mw) => (ctx) => mw(ctx, next), terminal);
}

// ---------------------------------------------------------------- timing (injectable for tests)

/** Clock, waits and randomness the client uses for retries, backoff and request spacing. Override parts with the `timing` option. */
export interface Timing {
  /** Current time in milliseconds since the epoch, like `Date.now()`. */
  now(): number;
  /** Resolves after `ms` milliseconds; rejects with the signal's reason if `signal` aborts first. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  /** A number from 0 (inclusive) to 1 (exclusive), like `Math.random()`. Used for retry jitter. */
  random(): number;
}

export const realTiming: Timing = {
  now: () => Date.now(),
  random: () => Math.random(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const t = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};

// ---------------------------------------------------------------- cancellation

export class TimeoutReason extends Error {
  override readonly name = 'TimeoutError';
}

/** AbortSignal that fires when any input fires, or after `ms`. Works without AbortSignal.any/timeout (older React Native). */
export function linkedSignal(signals: (AbortSignal | undefined)[], ms?: number): { signal: AbortSignal; dispose(): void } {
  const ctl = new AbortController();
  const cleanups: (() => void)[] = [];
  for (const s of signals) {
    if (!s) continue;
    if (s.aborted) {
      ctl.abort(s.reason);
      break;
    }
    const on = () => ctl.abort(s.reason);
    s.addEventListener('abort', on, { once: true });
    cleanups.push(() => s.removeEventListener('abort', on));
  }
  if (ms !== undefined && ms > 0 && !ctl.signal.aborted) {
    const t = setTimeout(() => ctl.abort(new TimeoutReason(`timed out after ${ms} ms`)), ms);
    cleanups.push(() => clearTimeout(t));
  }
  return {
    signal: ctl.signal,
    dispose: () => {
      for (const c of cleanups) c();
    },
  };
}

// ---------------------------------------------------------------- redaction

const SECRET_PARAMS = /^(_xfToken|password|old_password|password_confirm|login|code|token|key|t)$/i;

export function redactUrl(url: string | URL): string {
  try {
    const u = new URL(String(url));
    for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) u.searchParams.set(k, '***');
    return u.href;
  } catch {
    return String(url).replace(/(_xfToken|password|token)=[^&#]*/gi, '$1=***');
  }
}

/** Strips anything that looks like a cookie value, CSRF token or password from free text. */
export function redactText(text: string): string {
  return text
    .replace(/\b(xf_[a-z_]+)=[^;\s"&]+/gi, '$1=***')
    .replace(/\d{10}(?:,|%2C)[0-9a-f]{32}/gi, '***')
    .replace(/([?&]t=)[^&"'\s]+/g, '$1***')
    .replace(/((?:password|_xfToken)["']?\s*[:=]\s*["']?)[^"'&\s]+/gi, '$1***');
}

// ---------------------------------------------------------------- cookies

interface StoredCookie {
  value: string;
  expires?: number;
}

/** Minimal cookie jar scoped to the site's host (and its www. twin). Never sends cookies elsewhere. */
export class CookieJar {
  private readonly cookies = new Map<string, StoredCookie>();
  private readonly hosts: Set<string>;
  private readonly baseOrigin: string;
  onChange?: () => void;

  constructor(baseUrl: string, initial?: SessionCookies) {
    this.baseOrigin = new URL(baseUrl).origin;
    const host = new URL(baseUrl).hostname.replace(/^www\./, '');
    this.hosts = new Set([host, `www.${host}`]);
    for (const [k, v] of Object.entries(initial ?? {})) this.cookies.set(k, { value: v });
  }

  /** Site host (or its www. twin), and https, unless it is exactly the configured origin (e.g. a local http proxy). */
  allows(url: URL) {
    return this.hosts.has(url.hostname) && (url.protocol === 'https:' || url.origin === this.baseOrigin);
  }

  header(url: URL, now = Date.now()): string | undefined {
    if (!this.allows(url)) return undefined;
    const parts: string[] = [];
    for (const [k, c] of this.cookies) {
      if (c.expires !== undefined && c.expires <= now) this.cookies.delete(k);
      else parts.push(`${k}=${c.value}`);
    }
    return parts.length ? parts.join('; ') : undefined;
  }

  store(url: URL, setCookies: string[], now = Date.now()) {
    if (!this.allows(url) || !setCookies.length) return;
    let changed = false;
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';');
      const i = pair.indexOf('=');
      if (i <= 0) continue;
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      let expires: number | undefined;
      for (const a of attrs) {
        const [k, v = ''] = a.split('=').map((s) => s.trim());
        if (/^max-age$/i.test(k)) expires = now + Number(v) * 1000;
        else if (/^expires$/i.test(k) && expires === undefined) {
          const t = Date.parse(v);
          if (!Number.isNaN(t)) expires = t;
        }
      }
      const prev = this.cookies.get(name);
      if (value === '' || value === 'deleted' || (expires !== undefined && expires <= now)) {
        if (prev) {
          this.cookies.delete(name);
          changed = true;
        }
      } else if (prev?.value !== value || prev.expires !== expires) {
        this.cookies.set(name, { value, expires });
        changed = true;
      }
    }
    if (changed) this.onChange?.();
  }

  has(name: string) {
    return this.cookies.has(name);
  }

  clear(prefix = '') {
    let changed = false;
    for (const k of [...this.cookies.keys()]) {
      if (k.startsWith(prefix)) {
        this.cookies.delete(k);
        changed = true;
      }
    }
    if (changed) this.onChange?.();
  }

  toJSON(): SessionCookies {
    return Object.fromEntries([...this.cookies].map(([k, c]) => [k, c.value]));
  }
}

// ---------------------------------------------------------------- built-in middleware

/** Cookies and redirects. Jar mode: the jar is attached per hop and redirects are followed by hand (keeps #fragments). */
export function sessionMiddleware(jar: CookieJar, mode: 'jar' | 'platform', maxRedirects = 6): Middleware {
  return async (ctx, next) => {
    if (mode === 'platform') return next(ctx);
    let hop = ctx;
    for (let i = 0; ; i++) {
      const cookie = jar.header(hop.url);
      if (cookie) hop.headers.set('cookie', cookie);
      else hop.headers.delete('cookie');
      const res = await next(hop);
      jar.store(hop.url, res.headers.getSetCookie?.() ?? []);
      const location = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !location) {
        Object.defineProperty(res, 'url', { value: hop.url.href, configurable: true });
        return res;
      }
      if (i >= maxRedirects) return res;
      const url = new URL(location, hop.url);
      const keepMethod = res.status === 307 || res.status === 308;
      // Never follow off-site: a 307/308 would resend the body (with its security token), and any
      // off-site page must not be trusted as a site response. The executor reports it as UNEXPECTED_RESPONSE.
      if (!jar.allows(url)) return res;
      hop = {
        ...hop,
        url,
        method: keepMethod ? hop.method : 'GET',
        body: keepMethod ? hop.body : undefined,
        headers: new Headers(hop.headers),
      };
      if (!keepMethod) hop.headers.delete('content-type');
    }
  };
}

/** Concurrency limit + minimum spacing, with high-priority requests served first. */
export function queueMiddleware(opts: { maxConcurrent: number; minIntervalMs: number; timing: Timing }): Middleware {
  let active = 0;
  let nextSlot = 0;
  const waiting: { priority: 'high' | 'low'; go: () => void }[] = [];
  const pump = () => {
    while (active < opts.maxConcurrent && waiting.length) {
      const i = waiting.findIndex((w) => w.priority === 'high');
      const [w] = waiting.splice(i === -1 ? 0 : i, 1);
      active++;
      w.go();
    }
  };
  return async (ctx, next) => {
    await new Promise<void>((resolve, reject) => {
      const entry = { priority: ctx.priority, go: resolve };
      waiting.push(entry);
      ctx.signal.addEventListener(
        'abort',
        () => {
          const i = waiting.indexOf(entry);
          if (i !== -1) {
            waiting.splice(i, 1);
            reject(ctx.signal.reason);
          }
        },
        { once: true },
      );
      pump();
    });
    try {
      const now = opts.timing.now();
      const wait = Math.max(0, nextSlot - now);
      nextSlot = Math.max(now, nextSlot) + opts.minIntervalMs;
      if (wait) await opts.timing.sleep(wait, ctx.signal);
      return await next(ctx);
    } finally {
      active--;
      pump();
    }
  };
}

/**
 * Records each request/response pair (redacted) through a callback, e.g. to save fixtures.
 * Bodies are cloned, so the SDK still reads the original.
 */
export function recordMiddleware(onRecord: (entry: RecordedExchange) => void | Promise<void>): Middleware {
  return async (ctx, next) => {
    const started = Date.now();
    const res = await next(ctx);
    const text = await res.clone().text();
    await onRecord({
      operation: ctx.operation,
      request: { method: ctx.method, url: redactUrl(ctx.url) },
      response: {
        status: res.status,
        url: redactUrl(res.url || ctx.url),
        contentType: res.headers.get('content-type') ?? '',
        body: redactText(text),
      },
      ms: Date.now() - started,
    });
    return res;
  };
}

/** One request and its response, as {@link recordMiddleware} passes them to its callback. Redacted. */
export interface RecordedExchange {
  /** SDK operation, e.g. "forums.list". */
  operation: string;
  /** The request. */
  request: {
    /** HTTP method. */
    method: string;
    /** Request URL with tokens and passwords masked. */
    url: string;
  };
  /** The response. */
  response: {
    /** HTTP status. */
    status: number;
    /** URL the response came from (the request URL when the runtime gives none), masked like `request.url`. */
    url: string;
    /** The `content-type` header; `''` when missing. */
    contentType: string;
    /** Body text, with cookie values, CSRF tokens, logout links and passwords masked. */
    body: string;
  };
  /** Milliseconds from handing the request on to having read the whole body (wall clock, not `timing`). */
  ms: number;
}
