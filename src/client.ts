import { createAccount, createAdditions, createForms, createMedia, createPush, createResourceLibrary } from './api.ts';
import { createChat } from './chat.ts';
import { classifyResponse, classifyThrown } from './classify.ts';
import { defaultErrorPhrases, type ErrorCode, type ErrorPhrase, formatMessage, REFUSED_CODES, ScubaTalkError } from './errors.ts';
import * as parsers from './parse.ts';
import { createResources } from './resources.ts';
import {
  CookieJar,
  compose,
  linkedSignal,
  type Middleware,
  queueMiddleware,
  type RequestContext,
  realTiming,
  redactUrl,
  sessionMiddleware,
  type Timing,
} from './transport.ts';
import type { AccountStatus, SessionCookies, UserRef, Visitor } from './types.ts';

// ---------------------------------------------------------------- public types

/** Where a login lives between app launches. Sync or async. */
export interface SessionStore {
  load(): SessionCookies | undefined | Promise<SessionCookies | undefined>;
  save(cookies: SessionCookies): void | Promise<void>;
  clear(): void | Promise<void>;
}

/** In-memory store (the default). */
export function memorySession(initial?: SessionCookies): SessionStore {
  let data = initial;
  return {
    load: () => data,
    save: (c) => {
      data = c;
    },
    clear: () => {
      data = undefined;
    },
  };
}

export type VerifyOption = boolean | { resend?: boolean };

export interface RetryOptions {
  /** Total attempts including the first. Default 3. */
  attempts?: number;
  /** First backoff step in ms. Default 500. */
  baseDelayMs?: number;
  /** Backoff ceiling in ms. Default 8000. */
  maxDelayMs?: number;
  /** Longest flood-control / Retry-After wait to honor automatically, in seconds. Default 30. */
  maxRetryAfter?: number;
}

export type Parsers = {
  forumList: typeof parsers.parseForumList;
  forum: typeof parsers.parseForum;
  thread: typeof parsers.parseThread;
  threadList: typeof parsers.parseThreadList;
  posts: typeof parsers.parsePosts;
  replyForm: typeof parsers.parseReplyForm;
  searchResults: typeof parsers.parseSearchResults;
  alerts: typeof parsers.parseAlerts;
  conversationList: typeof parsers.parseConversationList;
  conversation: typeof parsers.parseConversation;
  member: typeof parsers.parseMember;
  memberAbout: typeof parsers.parseMemberAbout;
  currentUser: typeof parsers.parseCurrentUser;
};

export interface Logger {
  debug(...args: unknown[]): void;
  info?(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error?(...args: unknown[]): void;
}

export interface ClientOptions {
  /** Default https://scubaboard.com/community */
  baseUrl?: string;
  /** Custom fetch (proxies, certificate pinning, tests). Default: global fetch. */
  fetch?: typeof fetch;
  /** Initial cookies. Prefer `session` for persistence. */
  cookies?: SessionCookies;
  /** Persist the login. Loaded on first request, saved whenever cookies change. */
  session?: SessionStore;
  /**
   * 'jar': the client keeps cookies (Node, Bun, Deno, servers).
   * 'platform': the runtime keeps cookies and follows redirects (React Native, browser extensions).
   * Default: 'jar' when the runtime exposes Set-Cookie headers.
   */
  cookieMode?: 'jar' | 'platform';
  /** Appended to requests as User-Agent where the runtime allows it. */
  userAgent?: string;
  /** Minimum gap between requests in ms. Default 300, floor 100. */
  minIntervalMs?: number;
  /** Parallel requests. Default 2. */
  maxConcurrent?: number;
  /** Whole-call deadline including retries, ms. Default 30000. */
  timeout?: number;
  /** Per-attempt deadline, ms. Default 15000. */
  attemptTimeout?: number;
  retry?: RetryOptions;
  /** Check whether an uncertain write landed before resending. Default true. Overridable per call. */
  verifyWrites?: VerifyOption;
  /** Throw PARSE errors when a page is missing required parts. Default false (emit `parse-issue` instead). */
  strict?: boolean;
  /** Extra middleware, outermost first. Or a function that receives the defaults and returns the full chain. */
  use?: Middleware[] | ((defaults: Middleware[]) => Middleware[]);
  /** Replace built-in parsers (hotfix a site change before the SDK ships one). */
  parsers?: Partial<Parsers>;
  /** Extra or replacement error phrases, checked before the defaults. */
  errorPhrases?: ErrorPhrase[];
  /** Called when a logged-in session stops being logged in. Log in again and return true to replay the request once. */
  onSessionExpired?: (client: ScubaTalk) => boolean | Promise<boolean>;
  /** Receives debug logs (redacted). `DEBUG=scubatalk` uses console in Node. */
  logger?: Logger;
  /** Injectable clock for tests. */
  timing?: Partial<Timing>;
}

export type Fields = Record<string, string | number | boolean | Blob | undefined | null | (string | number)[]>;

/** What a request returned, before parsing. */
export interface RawResponse {
  status: number;
  /** Final URL after redirects (jar mode keeps #fragments). */
  url: string;
  text: string;
  /** Parsed body for JSON endpoints. */
  json?: XfJson;
}

/** XenForo JSON-mode reply. */
export interface XfJson {
  status?: 'ok' | 'error';
  html?: { content: string; title?: string };
  redirect?: string;
  message?: string;
  errors?: string[] | Record<string, string>;
  visitor?: { conversations_unread: string; alerts_unviewed: string; total_unread: string };
  [key: string]: unknown;
}

export type VerifyResult<T> = { result: 'landed'; value: T } | { result: 'not-landed' } | { result: 'unknown' };

export interface RequestSpec<T = RawResponse> {
  /** Name for errors, events and logs, e.g. "threads.reply". */
  operation: string;
  /** Human phrase for error messages: "post reply to thread 672070". Default derived from `operation`. */
  action?: string;
  /** Path under baseUrl ("/threads/1/") or absolute URL on the site. */
  path: string;
  method?: 'GET' | 'POST';
  /** 'json' adds XenForo JSON-mode fields. Default: 'json' for POST, 'html' for GET. */
  expect?: 'html' | 'json';
  /** Query (GET) or body (POST). */
  fields?: Fields;
  /** Safe to repeat. Default: true for GET, false for POST. */
  idempotent?: boolean;
  priority?: 'high' | 'low';
  signal?: AbortSignal;
  /** Overrides the client's whole-call timeout. */
  timeout?: number;
  parse?: (res: RawResponse) => T;
  /** For writes: decide whether an uncertain attempt landed. */
  verify?: (ctx: { startedAt: number; signal: AbortSignal }) => Promise<VerifyResult<T>>;
  /** Per-call override of `verifyWrites`. */
  verifyOption?: VerifyOption;
  /**
   * Instead of failing on an off-site redirect, return it: `status` is the 3xx code, `url` the target, `text` empty.
   * The target is never requested. For links the app should open in a browser (e.g. resource downloads).
   */
  reportRedirects?: boolean;
  /** Don't read the response body (e.g. a file download); `text` is empty. */
  skipBody?: boolean;
}

/** Options every SDK method accepts. */
export interface CallOptions {
  signal?: AbortSignal;
  timeout?: number;
  priority?: 'high' | 'low';
}

/** Options every write method accepts. */
export interface WriteOptions extends CallOptions {
  /** Check whether an uncertain write landed before resending. Overrides the client's `verifyWrites`. */
  verify?: VerifyOption;
}

export interface ParseIssue {
  parser: string;
  field: string;
  message: string;
}

export interface Events {
  request: { operation: string; method: string; url: string; attempt: number };
  response: { operation: string; status: number; ms: number; attempt: number };
  retry: { operation: string; attempt: number; delayMs: number; code: ErrorCode };
  error: ScubaTalkError;
  session: { type: 'login' | 'logout' | 'expired' | 'restored' };
  visitor: Visitor;
  /** The logged-in account's standing changed (e.g. approved by an administrator). */
  'account-status': AccountStatus;
  'parse-issue': ParseIssue & { operation: string };
  verify: { operation: string; result: 'landed' | 'not-landed' | 'unknown'; ms: number };
}

/** Identity helper for typing extensions: `export const media = defineExtension((db) => ({ media: {...} }))`. */
export function defineExtension<E extends Record<string, unknown>>(ext: (client: ScubaTalk) => E) {
  return ext;
}

class UnexpectedRedirect extends Error {}

const AMBIGUOUS: ReadonlySet<ErrorCode> = new Set(['NETWORK', 'TIMEOUT', 'SERVER', 'UNEXPECTED_RESPONSE']);

const defaultAction = (operation: string) => {
  const [ns, verb] = operation.split('.');
  return `${(verb ?? ns).replace(/([A-Z])/g, ' $1').toLowerCase()}${verb ? ` (${ns})` : ''}`;
};

// ---------------------------------------------------------------- client

export class ScubaTalk {
  readonly baseUrl: string;
  readonly cookieMode: 'jar' | 'platform';
  readonly parsers: Parsers;

  /** True while the site renders pages for a logged-in user. */
  loggedIn = false;
  /** The logged-in user, once a page has shown it. */
  user?: UserRef;
  /** Unread counts from the latest JSON reply. */
  visitor: Visitor = { conversationsUnread: 0, alertsUnviewed: 0, totalUnread: 0 };
  /** Updated from every page while logged in; `valid` for guests. */
  accountStatus: AccountStatus = { state: 'valid', notices: [] };

  /** Resource namespaces. */
  readonly auth;
  readonly forums;
  readonly threads;
  readonly posts;
  readonly search;
  readonly feeds;
  readonly members;
  readonly alerts;
  readonly messages;
  readonly attachments;
  readonly account;
  readonly media;
  readonly resources;
  readonly reactions;
  readonly push;
  /** The site chat ("General chit-chat"): room, poll, send, like, report. Members only. */
  readonly chat;
  /** Generic form read/modify/save, for settings pages the SDK doesn't wrap yet. */
  readonly forms;
  /** Reaction types seen on the site (filled from thread pages, or `reactions.list()`). */
  reactionTypes: import('./types.ts').ReactionType[] = [];

  private readonly opts: ClientOptions;
  private readonly jar: CookieJar;
  private readonly store: SessionStore;
  private readonly timing: Timing;
  private readonly chain: (ctx: RequestContext) => Promise<Response>;
  private readonly phrases: ErrorPhrase[];
  private readonly listeners = new Map<keyof Events, Set<(e: never) => void>>();
  private token?: string;
  private storeLoaded?: Promise<void>;
  private saveQueued = false;

  constructor(opts: ClientOptions = {}) {
    this.opts = opts;
    this.baseUrl = (opts.baseUrl ?? 'https://scubaboard.com/community').replace(/\/$/, '');
    this.cookieMode = opts.cookieMode ?? (typeof Headers !== 'undefined' && 'getSetCookie' in Headers.prototype ? 'jar' : 'platform');
    this.timing = { ...realTiming, ...opts.timing };
    this.parsers = { ...defaultParsers, ...opts.parsers };
    this.phrases = [...(opts.errorPhrases ?? []), ...defaultErrorPhrases];
    this.jar = new CookieJar(this.baseUrl, opts.cookies);
    this.store = opts.session ?? memorySession(opts.cookies);
    this.jar.onChange = () => this.queueSave();
    if (opts.minIntervalMs !== undefined && opts.minIntervalMs < 100) throw this.configError('minIntervalMs must be at least 100');

    const defaults: Middleware[] = [
      sessionMiddleware(this.jar, this.cookieMode),
      queueMiddleware({ maxConcurrent: opts.maxConcurrent ?? 2, minIntervalMs: opts.minIntervalMs ?? 300, timing: this.timing }),
    ];
    const chain = typeof opts.use === 'function' ? opts.use(defaults) : [...(opts.use ?? []), ...defaults];
    const fetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.chain = compose(chain, (ctx) =>
      fetchFn(ctx.url.href, {
        method: ctx.method,
        headers: ctx.headers,
        body: ctx.body,
        signal: ctx.signal,
        // Jar mode follows redirects by hand. Platform mode lets the runtime follow GETs, but never POSTs:
        // XenForo JSON mode reports redirects in the body, so a real redirect on a POST is unexpected.
        redirect: this.cookieMode === 'jar' || ctx.method === 'POST' || ctx.meta.manualRedirect ? 'manual' : 'follow',
        credentials: 'include',
      }),
    );

    const logger =
      opts.logger ??
      ((globalThis as { process?: { env?: Record<string, string> } }).process?.env?.DEBUG?.includes('scubatalk') ? console : undefined);
    if (logger) {
      for (const e of ['request', 'response', 'retry', 'session', 'verify', 'parse-issue'] as const)
        this.on(e, (d) => logger.debug(`[scubatalk] ${e}`, d));
      this.on('error', (err) => logger.warn('[scubatalk] error', err.toJSON()));
    }

    const r = createResources(this);
    const forms = createForms(this);
    const add = createAdditions(this, forms);
    this.forms = forms;
    this.auth = r.auth;
    this.forums = { ...r.forums, ...add.forums };
    this.threads = { ...r.threads, ...add.threads };
    this.posts = { ...r.posts, ...add.posts };
    this.search = r.search;
    this.feeds = { ...r.feeds, ...add.feeds };
    this.members = { ...r.members, ...add.members };
    this.alerts = r.alerts;
    this.messages = { ...r.messages, ...add.messages };
    this.attachments = r.attachments;
    this.account = createAccount(this, forms);
    this.media = createMedia(this, forms);
    this.resources = createResourceLibrary(this, forms);
    this.reactions = add.reactions;
    this.push = createPush(this);
    this.chat = createChat(this);
  }

  // ---------------------------------------------------------------- session

  /** Current cookies (jar mode). Persist via `session` instead of reading this directly. */
  get cookies(): SessionCookies {
    return this.jar.toJSON();
  }

  private loadStore() {
    this.storeLoaded ??= (async () => {
      const saved = await this.store.load();
      if (saved && Object.keys(saved).length) {
        this.jar.store(
          new URL(this.baseUrl),
          Object.entries(saved).map(([k, v]) => `${k}=${v}`),
        );
        this.emit('session', { type: 'restored' });
      }
    })();
    return this.storeLoaded;
  }

  private queueSave() {
    if (this.saveQueued) return;
    this.saveQueued = true;
    queueMicrotask(async () => {
      this.saveQueued = false;
      const cookies = this.jar.toJSON();
      await (Object.keys(cookies).some((k) => k.startsWith('xf_user')) || Object.keys(cookies).length
        ? this.store.save(cookies)
        : this.store.clear());
    });
  }

  /** @internal Import cookies obtained elsewhere (e.g. a WebView), in jar mode. */
  _importCookies(cookies: SessionCookies | string) {
    const pairs =
      typeof cookies === 'string'
        ? cookies
            .split(';')
            .map((c) => c.trim())
            .filter(Boolean)
        : Object.entries(cookies).map(([k, v]) => `${k}=${v}`);
    this.jar.store(new URL(this.baseUrl), pairs);
  }

  /** @internal Used by auth resources. */
  _clearSession() {
    this.jar.clear('xf_');
    this.loggedIn = false;
    this.user = undefined;
    this.token = undefined;
    return this.store.clear();
  }

  /** @internal Fetch a fresh CSRF token. */
  async _refreshToken(signal?: AbortSignal) {
    this.token = undefined;
    await this.request({ operation: 'session.token', action: 'refresh the security token', path: '/misc/style', signal });
    if (!this.token) await this.request({ operation: 'session.token', action: 'refresh the security token', path: '/', signal });
    return this.token;
  }

  private absorbHtml(text: string) {
    this.token = parsers.parseCsrf(text) ?? this.token;
    if (/data-logged-in="/.test(text)) {
      this.loggedIn = parsers.parseLoggedIn(text);
      if (this.loggedIn && /p-navgroup-link--user/.test(text)) this.user = this.parsers.currentUser(parsers.dom(text)) ?? this.user;
      if (!this.loggedIn) this.user = undefined;
      const status: AccountStatus = this.loggedIn ? parsers.parseAccountStatus(text) : { state: 'valid', notices: [] };
      if (status.state !== this.accountStatus.state || status.notices.join() !== this.accountStatus.notices.join()) {
        this.accountStatus = status;
        this.emit('account-status', status);
      }
    }
  }

  private absorbJson(json: XfJson) {
    if (!json.visitor) return;
    const v: Visitor = {
      conversationsUnread: Number(json.visitor.conversations_unread) || 0,
      alertsUnviewed: Number(json.visitor.alerts_unviewed) || 0,
      totalUnread: Number(json.visitor.total_unread) || 0,
    };
    const changed = JSON.stringify(v) !== JSON.stringify(this.visitor);
    this.visitor = v;
    if (changed) this.emit('visitor', v);
  }

  // ---------------------------------------------------------------- events

  on<K extends keyof Events>(event: K, fn: (e: Events[K]) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn as (e: never) => void);
    return () => this.listeners.get(event)?.delete(fn as (e: never) => void);
  }

  /** @internal */
  emit<K extends keyof Events>(event: K, payload: Events[K]) {
    for (const fn of this.listeners.get(event) ?? []) {
      try {
        (fn as (e: Events[K]) => void)(payload);
      } catch {
        // listeners must not break requests
      }
    }
  }

  // ---------------------------------------------------------------- extensions

  /**
   * Add namespaces from an extension package. Returns the same client, typed with the new namespaces.
   * Throws CONFIG if a namespace name is already taken.
   */
  extend<E extends Record<string, unknown>>(ext: (client: this) => E): this & E {
    const added = ext(this);
    for (const key of Object.keys(added)) {
      if (key in this) throw this.configError(`extension namespace "${key}" is already taken`);
    }
    return Object.assign(this, added);
  }

  private configError(message: string) {
    return new ScubaTalkError({ code: 'CONFIG', message: `Couldn't configure the client: ${message}.`, operation: 'config' });
  }

  // ---------------------------------------------------------------- parse issues

  /** @internal Report missing required parts of a parsed page. Throws PARSE in strict mode. */
  _check(operation: string, parser: string, checks: [ok: boolean, field: string, message: string][]) {
    for (const [ok, field, message] of checks) {
      if (ok) continue;
      const issue = { parser, field, message, operation };
      this.emit('parse-issue', issue);
      if (this.opts.strict) {
        throw new ScubaTalkError({
          code: 'PARSE',
          operation,
          message: formatMessage(`parse ${parser} page`, 'PARSE', { extra: `(${field}: ${message})` }),
          details: [message],
        });
      }
    }
  }

  // ---------------------------------------------------------------- core request

  /** GET an HTML page (redirects followed, errors classified). */
  page(path: string, opts: CallOptions & { operation?: string } = {}): Promise<RawResponse> {
    return this.request({ operation: opts.operation ?? 'custom.page', path, ...opts });
  }

  /** XenForo JSON-mode call (any route). */
  ajax(
    path: string,
    opts: CallOptions & { method?: 'GET' | 'POST'; fields?: Fields; operation?: string; idempotent?: boolean } = {},
  ): Promise<XfJson> {
    return this.request({ operation: opts.operation ?? 'custom.ajax', path, expect: 'json', ...opts, parse: (r) => r.json! });
  }

  /**
   * The primitive every SDK method uses: throttled, retried, classified, verified.
   * Extensions and apps use it for endpoints the SDK doesn't wrap yet.
   */
  async request<T = RawResponse>(spec: RequestSpec<T>): Promise<T> {
    await this.loadStore();
    const method = spec.method ?? 'GET';
    const expect = spec.expect ?? (method === 'POST' ? 'json' : 'html');
    const idempotent = spec.idempotent ?? method === 'GET';
    const action = spec.action ?? defaultAction(spec.operation);
    const retry = { attempts: 3, baseDelayMs: 500, maxDelayMs: 8000, maxRetryAfter: 30, ...this.opts.retry };
    const verifyOpt = spec.verifyOption ?? this.opts.verifyWrites ?? true;
    const verifyOn = verifyOpt !== false && !!spec.verify;
    const resendAllowed = typeof verifyOpt === 'object' ? verifyOpt.resend !== false : verifyOpt !== false;
    const deadline = linkedSignal([spec.signal], spec.timeout ?? this.opts.timeout ?? 30_000);
    const startedAt = this.timing.now();
    let csrfRetried = false;
    let reauthTried = false;
    let resent = false;
    let attempt = 0;

    try {
      for (;;) {
        attempt++;
        const wasLoggedIn = this.loggedIn;
        let classified: ReturnType<typeof classifyResponse> | ReturnType<typeof classifyThrown> | undefined;
        let raw: RawResponse | undefined;
        let status: number | undefined;
        const ctx = await this.buildContext(spec, method, expect, idempotent, attempt, deadline.signal);
        const attemptSignal = linkedSignal([deadline.signal], this.opts.attemptTimeout ?? 15_000);
        const t0 = this.timing.now();
        this.emit('request', { operation: spec.operation, method, url: redactUrl(ctx.url), attempt });
        try {
          const res = await this.chain({ ...ctx, signal: attemptSignal.signal });
          const finalUrl = res.url ? new URL(res.url) : ctx.url;
          const redirected = res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
          if (redirected && spec.reportRedirects) {
            await res.body?.cancel();
            const location = res.headers.get('location');
            // Platforms that hide the target (opaque redirect): report the site's own URL; opening it lets the site redirect.
            const target = location ? new URL(location, ctx.url) : ctx.url;
            if (!/^https?:$/.test(target.protocol)) throw new UnexpectedRedirect(`redirected to a non-web URL (${target.protocol})`);
            this.emit('response', { operation: spec.operation, status: res.status, ms: this.timing.now() - t0, attempt });
            return spec.parse
              ? spec.parse({ status: res.status, url: target.href, text: '' })
              : ({ status: res.status, url: target.href, text: '' } as T);
          }
          if (redirected || !this.jar.allows(finalUrl)) {
            const where = redirected ? (res.headers.get('location') ?? 'an unknown location') : finalUrl.origin;
            await res.body?.cancel();
            status = res.status || undefined;
            throw new UnexpectedRedirect(`redirected off-site or unexpectedly (to ${redactUrl(where)})`);
          }
          let text = '';
          if (spec.skipBody && res.ok) await res.body?.cancel();
          else text = await res.text();
          status = res.status;
          this.emit('response', { operation: spec.operation, status, ms: this.timing.now() - t0, attempt });
          classified = classifyResponse({
            status,
            headers: res.headers,
            text,
            expect,
            phrases: this.phrases,
            path: ctx.url.pathname.replace(new URL(this.baseUrl).pathname, ''),
          });
          if (expect === 'html' || /^\s*</.test(text)) this.absorbHtml(text);
          let json: XfJson | undefined;
          if (expect === 'json' && !classified) {
            json = JSON.parse(text) as XfJson;
            this.absorbJson(json);
          } else if (classified && 'json' in classified && classified.json) this.absorbJson(classified.json as XfJson);
          raw = { status, url: res.url || ctx.url.href, text, json };
          // Logged-in session silently became a guest session
          if (
            !classified &&
            wasLoggedIn &&
            !this.loggedIn &&
            expect === 'html' &&
            !spec.operation.startsWith('auth.') &&
            /data-logged-in="false"/.test(text)
          ) {
            classified = { code: 'SESSION_EXPIRED', details: [] };
          }
        } catch (e) {
          classified =
            e instanceof UnexpectedRedirect
              ? { code: 'UNEXPECTED_RESPONSE', siteMessage: e.message, details: [e.message] }
              : classifyThrown(e, spec.signal);
        } finally {
          attemptSignal.dispose();
        }

        if (!classified && raw) {
          const value = spec.parse ? spec.parse(raw) : (raw as T);
          return value;
        }

        // ---- failure handling
        const c = classified!;
        let code = c.code;
        if (code === 'AUTH_REQUIRED' && wasLoggedIn && !spec.operation.startsWith('auth.')) code = 'SESSION_EXPIRED';

        if (code === 'CSRF' && !csrfRetried) {
          csrfRetried = true;
          await this._refreshToken(deadline.signal);
          continue;
        }
        if (code === 'SESSION_EXPIRED') {
          this.loggedIn = false;
          this.emit('session', { type: 'expired' });
          if (!reauthTried && this.opts.onSessionExpired && (await this.opts.onSessionExpired(this))) {
            reauthTried = true;
            continue;
          }
        }

        const err = (outcome?: 'not-sent' | 'unknown', extra?: string) =>
          new ScubaTalkError({
            code,
            message: formatMessage(action, code, {
              siteMessage: c.siteMessage,
              status,
              retryAfter: c.retryAfter,
              attempts: attempt,
              extra,
            }),
            status,
            retryAfter: c.retryAfter,
            details: c.details,
            fields: c.fields,
            operation: spec.operation,
            request: { method, url: redactUrl(ctx.url) },
            attempts: attempt,
            outcome: idempotent ? undefined : outcome,
            cause: 'cause' in c ? (c as { cause?: unknown }).cause : undefined,
          });
        const retryable = ['NETWORK', 'TIMEOUT', 'SERVER', 'MAINTENANCE', 'RATE_LIMITED'].includes(code);
        const canRetryTime = attempt < retry.attempts && !deadline.signal.aborted;

        if (code === 'RATE_LIMITED' && (c.retryAfter ?? 0) > retry.maxRetryAfter) throw this.fail(err('not-sent'));

        // Writes: only "definitely refused" failures may be retried blindly; uncertain ones get verified.
        if (!idempotent && AMBIGUOUS.has(code)) {
          if (!verifyOn) throw this.fail(err('unknown'));
          const v0 = this.timing.now();
          let verdict: VerifyResult<T>;
          try {
            verdict = await spec.verify!({ startedAt, signal: deadline.signal });
          } catch {
            verdict = { result: 'unknown' };
          }
          this.emit('verify', { operation: spec.operation, result: verdict.result, ms: this.timing.now() - v0 });
          if (verdict.result === 'landed') return verdict.value;
          if (verdict.result === 'not-landed' && resendAllowed && !resent && canRetryTime) {
            resent = true;
            continue;
          }
          throw this.fail(
            err(
              verdict.result === 'not-landed' ? 'not-sent' : 'unknown',
              verdict.result === 'unknown' ? '(it may have been saved; check before retrying)' : undefined,
            ),
          );
        }

        if (retryable && canRetryTime && (idempotent || REFUSED_CODES.has(code))) {
          const delayMs =
            c.retryAfter !== undefined
              ? c.retryAfter * 1000
              : Math.round(this.timing.random() * Math.min(retry.maxDelayMs, retry.baseDelayMs * 2 ** (attempt - 1)));
          this.emit('retry', { operation: spec.operation, attempt, delayMs, code });
          try {
            await this.timing.sleep(delayMs, deadline.signal);
          } catch {
            code = spec.signal?.aborted ? 'ABORTED' : 'TIMEOUT';
            throw this.fail(err(REFUSED_CODES.has(c.code) ? 'not-sent' : 'unknown'));
          }
          continue;
        }
        throw this.fail(err(REFUSED_CODES.has(code) ? 'not-sent' : 'unknown'));
      }
    } finally {
      deadline.dispose();
    }
  }

  /** @internal */
  _rememberReactionTypes(html: string) {
    if (this.reactionTypes.length || !html.includes('xfReactTooltipTemplate')) return;
    this.reactionTypes = parsers.parseReactionTypes(html);
  }

  /** @internal Typed error from a message the site rendered inside an otherwise "ok" reply (e.g. the login form). */
  _siteError(operation: string, action: string, siteMessage: string, fallback: ErrorCode): ScubaTalkError {
    const code = this.phrases.find((p) => p.pattern.test(siteMessage))?.code ?? fallback;
    return this.fail(
      new ScubaTalkError({
        code,
        operation,
        message: formatMessage(action, code, { siteMessage }),
        details: [siteMessage],
        outcome: 'not-sent',
      }),
    );
  }

  private fail(e: ScubaTalkError) {
    this.emit('error', e);
    return e;
  }

  private async buildContext(
    spec: RequestSpec<unknown>,
    method: 'GET' | 'POST',
    expect: 'html' | 'json',
    idempotent: boolean,
    attempt: number,
    signal: AbortSignal,
  ): Promise<RequestContext> {
    const url = new URL(/^https?:/.test(spec.path) ? spec.path : this.baseUrl + (spec.path.startsWith('/') ? spec.path : `/${spec.path}`));
    // Never send the security token, cookies or form data to another host.
    if (!this.jar.allows(url)) throw this.configError(`refusing to send a request off-site (${url.origin})`);
    const headers = new Headers();
    if (this.opts.userAgent) headers.set('user-agent', this.opts.userAgent);
    const fields: Fields = { ...spec.fields };
    if (expect === 'json') {
      headers.set('accept', 'application/json');
      headers.set('x-requested-with', 'XMLHttpRequest');
      if (!this.token && spec.operation !== 'session.token') await this._refreshToken(signal);
      Object.assign(fields, { _xfResponseType: 'json', _xfWithData: '1', _xfToken: this.token ?? '' });
    } else if (method === 'POST' && !this.token) {
      await this._refreshToken(signal);
      fields._xfToken = this.token ?? '';
    }
    let body: FormData | undefined;
    if (method === 'GET') {
      for (const [k, v] of Object.entries(fields)) {
        if (v === undefined || v === null) continue;
        if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, String(x));
        else url.searchParams.set(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
      }
    } else {
      body = new FormData();
      for (const [k, v] of Object.entries(fields)) {
        if (v === undefined || v === null) continue;
        if (Array.isArray(v)) for (const x of v) body.append(k, String(x));
        else if (typeof v === 'object') body.append(k, v, (v as Partial<File>).name ?? 'upload');
        else body.append(k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
      }
    }
    return {
      operation: spec.operation,
      url,
      method,
      headers,
      body,
      idempotent,
      priority: spec.priority ?? 'high',
      attempt,
      signal,
      meta: spec.reportRedirects ? { manualRedirect: true } : {},
    };
  }
}

const defaultParsers: Parsers = {
  forumList: parsers.parseForumList,
  forum: parsers.parseForum,
  thread: parsers.parseThread,
  threadList: parsers.parseThreadList,
  posts: parsers.parsePosts,
  replyForm: parsers.parseReplyForm,
  searchResults: parsers.parseSearchResults,
  alerts: parsers.parseAlerts,
  conversationList: parsers.parseConversationList,
  conversation: parsers.parseConversation,
  member: parsers.parseMember,
  memberAbout: parsers.parseMemberAbout,
  currentUser: parsers.parseCurrentUser,
};
