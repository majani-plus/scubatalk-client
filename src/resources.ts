// Resource namespaces (db.threads, db.posts, …). Everything here is built on the public `request()`,
// the same primitive extensions use.
import type { CallOptions, RawResponse, ScubaTalk, VerifyResult, WriteOptions, XfJson } from './client.ts';
import { ScubaTalkError } from './errors.ts';
import { absUrl, dom, parseNewPostsMore, routeId } from './parse.ts';
import { parseSearchForm } from './parse-site.ts';
import type {
  Category,
  Conversation,
  ConversationSummary,
  ForumPage,
  LoginResult,
  Member,
  NewPoll,
  NewPosts,
  Paged,
  Post,
  ReplyForm,
  SearchForm,
  SearchPage,
  SessionCookies,
  Thread,
  ThreadSummary,
  UserRef,
  Visitor,
} from './types.ts';

/** A numeric id, or a site URL/path for the item. */
export type Id = number | string;

/** Accepted message input. A string is editor HTML, e.g. "<p>Hello</p>". */
export type MessageInput = string;

/** A file uploaded into a form with `attachments.upload`, not yet posted. */
export interface UploadedAttachment {
  /** Attachment id. */
  id: number;
  /** File name as the site stored it. */
  filename: string;
  /** Absolute thumbnail URL. Absent when the site's reply has none. */
  thumbnailUrl?: string;
  /** Absolute URL of the full file. Absent when the site's reply has no link. */
  url?: string;
  /** Image width in pixels. Absent when the site's reply has none. */
  width?: number;
  /** Image height in pixels. Absent when the site's reply has none. */
  height?: number;
}

/**
 * Edit forms show blank lines as <p></p>, which XenForo drops on submit; the browser editor sends <p><br></p>.
 * Normalizing keeps paragraph spacing intact on edits.
 */
export const normalizeMessageHtml = (html: string) => html.replace(/<p>\s*<\/p>/g, '<p><br></p>');

/** Error text inside a re-rendered form (`html.content`). */
export const formError = (r: XfJson) =>
  dom(r.html?.content ?? '')
    .querySelector('.blockMessage--error')
    ?.text.replace(/\s+/g, ' ')
    .trim() || undefined;

export const plain = (html: string) => dom(`<div>${html}</div>`).text.replace(/\s+/g, ' ').trim();

/**
 * Name an upload. An expo-file-system `File` (React Native: has a `uri` and its own `bytes()`) passes
 * through unchanged, because re-wrapping it in React Native's `File` polyfill loses the native bytes
 * that expo/fetch's FormData reads; it is sent under its own file name, so name the file on disk.
 */
export const asFile = (file: Blob, filename: string): Blob => {
  const f = file as Blob & { uri?: unknown; bytes?: unknown };
  if (typeof f.uri === 'string' && typeof f.bytes === 'function') return file;
  return typeof File !== 'undefined' ? new File([file], filename, { type: file.type }) : Object.assign(file, { name: filename });
};

/**
 * Route for an id given as a number, "123", or a site URL/path like "/threads/some-title.123/".
 * Only the numeric id is kept, so a crafted string can never point a request somewhere else on the site.
 */
export const route = (_db: ScubaTalk, kind: string, id: Id, suffix = '') => {
  const n = typeof id === 'number' ? id : /^\d+$/.test(id) ? Number(id) : routeId(new URL(id, 'https://x/').pathname);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new ScubaTalkError({
      code: 'CONFIG',
      operation: kind,
      message: `Couldn't use ${JSON.stringify(String(id))} as a ${kind} id: expected a number or a ${kind} URL.`,
    });
  }
  return `/${kind}/${n}/${suffix}`;
};
/** Filters and sort for `forums.get`, as in the site's "Filters" menu. Unset ones use the forum's defaults. */
export interface ForumFilters {
  /** Only threads with this prefix (ids from `threads.newThreadForm().prefixes` or `search.form()`). */
  prefixId?: number;
  /** Only threads of this type. */
  threadType?: 'discussion' | 'question' | 'poll' | 'article' | 'suggestion';
  /** Only threads with activity in the last N days. */
  lastDays?: 7 | 14 | 30 | 60 | 90 | 182 | 365;
  /** Sort field. */
  order?: 'last_post_date' | 'post_date' | 'title' | 'reply_count' | 'view_count' | 'first_post_reaction_score';
  /** Sort direction. */
  direction?: 'asc' | 'desc';
}
const forumQuery = (f: ForumFilters) => {
  const q = new URLSearchParams();
  if (f.prefixId) q.set('prefix_id', String(f.prefixId));
  if (f.threadType) q.set('thread_type', f.threadType);
  if (f.lastDays) q.set('last_days', String(f.lastDays));
  if (f.order) q.set('order', f.order);
  if (f.direction) q.set('direction', f.direction);
  return q.size ? `?${q}` : '';
};

/**
 * "What's new" paths: a member's saved result (/whats-new/posts/8124709/), or /whats-new/posts/ itself, which
 * guests get (no redirect to a result; pages are /whats-new/posts/page-2). Anything else is rejected.
 */
export const newPostsPath = (url: string) => {
  const m = new URL(url, 'https://x/community/').pathname.match(/\/whats-new\/posts\/(?:(\d+)\/?)?$/);
  if (!m)
    throw new ScubaTalkError({
      code: 'CONFIG',
      operation: 'feeds.newPosts',
      message: `Couldn't use ${JSON.stringify(url)} as a "what's new" URL.`,
    });
  return m[1] ? `/whats-new/posts/${m[1]}/` : '/whats-new/posts/';
};
/** Positive integer or CONFIG error (ids interpolated into URLs). */
export const int = (n: number, what: string) => {
  if (!Number.isSafeInteger(n) || n <= 0)
    throw new ScubaTalkError({ code: 'CONFIG', operation: what, message: `Couldn't use ${JSON.stringify(n)} as a ${what} id.` });
  return n;
};
export const paged = (path: string, page = 1) => (page > 1 ? `${path}page-${page}` : path);
export const queryPaged = (path: string, page = 1) => (page > 1 ? `${path}${path.includes('?') ? '&' : '?'}page=${page}` : path);
export const call = (o: CallOptions = {}) => ({ signal: o.signal, timeout: o.timeout, priority: o.priority });

/** The new-thread form's poll fields. Unset options keep the form's defaults (change vote and view results on). */
const pollFields = (poll: NewPoll) => {
  const n = poll.maxVotes;
  return {
    'poll[question]': poll.question,
    'poll[new_responses][]': poll.responses,
    'poll[max_votes_type]': n === 'unlimited' ? 'unlimited' : n && n > 1 ? 'number' : 'single',
    'poll[max_votes_value]': typeof n === 'number' && n > 1 ? n : undefined,
    'poll[change_vote]': poll.changeVote ?? true,
    'poll[view_results_unvoted]': poll.viewResultsUnvoted ?? true,
    'poll[public_votes]': poll.publicVotes ?? false,
    'poll[close]': !!poll.closeAfter,
    'poll[close_length]': poll.closeAfter?.length,
    'poll[close_units]': poll.closeAfter?.units,
  };
};
/** A date for the search form's date fields: `Date` or "YYYY-MM-DD". */
const searchDate = (d: Date | string | undefined) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);

export function createResources(db: ScubaTalk) {
  const p = () => db.parsers;
  const html = (r: RawResponse) => r.text;

  const getThreadPage = async (path: string, operation: string, action: string, o?: CallOptions) => {
    const r = await db.request({ operation, action, path, ...call(o) });
    const thread = p().thread(r.text);
    db._rememberReactionTypes(r.text);
    db._check(operation, 'thread', [
      [thread.id > 0, 'id', 'no canonical thread URL'],
      [!!thread.title, 'title', 'no h1.p-title-value'],
      [thread.items.length > 0, 'items', 'no article.message--post'],
    ]);
    const focus = r.url.match(/post-(\d+)/)?.[1];
    return { ...thread, ...(focus && { focusPostId: Number(focus) }) } as Thread & {
      /**
       * The post the page was opened at, from the final URL's `#post-…`. Absent when the URL has none (a plain
       * page, or platform mode when the runtime drops the fragment): fall back to the first or last post.
       */
      focusPostId?: number;
    };
  };

  /** Did a post with this text by the current user appear on the thread's last page after `startedAt`? */
  const findMyPost = async (path: string, message: string, startedAt: number, signal: AbortSignal): Promise<Post | null | undefined> => {
    const me = db.user?.id;
    if (!me) return undefined;
    const r = await db.request({ operation: 'verify.lookup', path, signal, timeout: 20_000 });
    const posts = 'items' in p().thread(r.text) ? p().thread(r.text).items : [];
    const want = plain(message).slice(0, 200);
    return posts.find((x) => x.author.id === me && x.date >= startedAt / 1000 - 300 && plain(x.html).includes(want)) ?? null;
  };

  const auth = {
    /**
     * Log in. Returns `{ status: 'two-step', providers }` for 2FA accounts; finish with `loginTwoStep()`.
     * Posts the login form (safe to retry: nothing is created). A wrong username or password throws
     * `INVALID_CREDENTIALS` with the site's wording in `e.details`; if the site accepts the login but no session
     * appears it throws `UNEXPECTED_RESPONSE`. Emits `session` `login` on success. Repeated failed logins can get
     * the account locked, so don't retry in a loop. Other failures: see {@link ErrorCode}.
     *
     * @example
     * ```ts
     * try {
     *   const result = await db.auth.login(username, password);
     *   if (result.status === 'two-step') {
     *     // `current` is the method the two-step screen opened with; for 'email' the code is already sent.
     *     const provider = result.current ?? result.providers[0];
     *     const code = await askUserForCode(provider);
     *     await db.auth.loginTwoStep(code, provider);
     *   }
     *   console.log('logged in as', db.user?.name);
     * } catch (e) {
     *   if (isScubaTalkError(e, 'INVALID_CREDENTIALS')) showError(e.details[0] ?? e.message);
     *   else throw e;
     * }
     * ```
     */
    async login(login: string, password: string, o?: CallOptions): Promise<LoginResult> {
      const r = await db.request({
        operation: 'auth.login',
        action: 'log in',
        path: '/login/login',
        method: 'POST',
        idempotent: true,
        fields: { login, password, remember: 1, _xfRedirect: `${db.baseUrl}/` },
        parse: (x) => x.json!,
        ...call(o),
      });
      // A failed login comes back as status "ok" with the login form re-rendered around the error.
      if (!r.redirect)
        throw db._siteError('auth.login', 'log in', formError(r) ?? 'the site did not accept the login', 'INVALID_CREDENTIALS');
      if (r.redirect.includes('/login/two-step')) {
        const page = await db.page(r.redirect, { operation: 'auth.twoStepForm' });
        pendingTwoStep = r.redirect;
        const current = dom(page.text).querySelector('input[name="provider"]')?.getAttribute('value') ?? undefined;
        const providers = [...new Set([...page.text.matchAll(/provider=([a-z_]+)/g)].map((m) => m[1]).concat(current ? [current] : []))];
        return { status: 'two-step', providers, ...(current && { current }) };
      }
      await db.page('/', { operation: 'auth.afterLogin' });
      if (!db.loggedIn)
        throw new ScubaTalkError({
          code: 'UNEXPECTED_RESPONSE',
          operation: 'auth.login',
          message: "Couldn't log in: the site accepted the login but no session was created.",
        });
      db.emit('session', { type: 'login' });
      return { status: 'ok' };
    },

    /**
     * Switch the two-step screen to another method. For "email" this makes the site send a (new) code.
     * Call after `login()` returned `status: 'two-step'`; otherwise it throws `CONFIG`.
     */
    async requestTwoStepCode(provider: string, o?: CallOptions) {
      if (!pendingTwoStep)
        throw new ScubaTalkError({
          code: 'CONFIG',
          operation: 'auth.requestTwoStepCode',
          message: "Couldn't request a two-step code: call login() first.",
        });
      const u = new URL(pendingTwoStep, `${db.baseUrl}/`);
      u.searchParams.set('provider', provider);
      await db.page(u.href, { operation: 'auth.requestTwoStepCode', ...call(o) });
    },

    /**
     * Second login step. `provider` is one `login()` returned, e.g. "totp", "email" or "backup". `trustDevice`
     * (default true) asks the site to skip two-step on this device next time. A wrong or expired code, or no
     * session afterwards, throws `TWO_STEP_FAILED`. Emits `session` `login` on success.
     */
    async loginTwoStep(code: string, provider: string, opts: CallOptions & { trustDevice?: boolean } = {}) {
      const redirect = new URL(pendingTwoStep ?? '/login/two-step', `${db.baseUrl}/`);
      const r = await db.request({
        operation: 'auth.loginTwoStep',
        action: 'verify the two-step code',
        path: '/login/two-step',
        method: 'POST',
        idempotent: true,
        fields: {
          code,
          provider,
          trust: opts.trustDevice ?? true,
          remember: 1,
          confirm: 1,
          _xfRedirect: redirect.searchParams.get('_xfRedirect') ?? `${db.baseUrl}/`,
        },
        ...call(opts),
        parse: (x) => x.json!,
      });
      if (!r.redirect)
        throw db._siteError(
          'auth.loginTwoStep',
          'verify the two-step code',
          formError(r) ?? 'the code was not accepted',
          'TWO_STEP_FAILED',
        );
      pendingTwoStep = undefined;
      await db.page('/', { operation: 'auth.afterLogin' });
      if (!db.loggedIn)
        throw new ScubaTalkError({
          code: 'TWO_STEP_FAILED',
          operation: 'auth.loginTwoStep',
          message: "Couldn't verify the two-step code: no session was created.",
        });
      db.emit('session', { type: 'login' });
    },

    /**
     * Log out on the site, clear the session cookies and call the session store's `clear()`. Emits `session`
     * `logout`. Unsubscribe from push first if you registered for it.
     */
    async logout(o?: CallOptions) {
      const token = (await db.page('/', { operation: 'auth.logout', ...call(o) })).text.match(/data-csrf="([^"]+)"/)?.[1] ?? '';
      await db.page(`/logout/?t=${encodeURIComponent(token)}`, { operation: 'auth.logout', ...call(o) });
      await db._clearSession();
      db.emit('session', { type: 'logout' });
    },

    /** The logged-in user, or undefined for guests. */
    async me(o?: CallOptions): Promise<UserRef | undefined> {
      if (!db.user) await db.page('/', { operation: 'auth.me', ...call(o) });
      return db.loggedIn ? db.user : undefined;
    },

    /**
     * Registration and password reset use a captcha on ScubaBoard, so they can't be done natively.
     * Open these pages in an in-app web view, then call `adoptSession()` (see docs/web-auth.md).
     */
    get registerUrl() {
      return `${db.baseUrl}/register/`;
    },
    /** The site's "forgot password" page, to open in a web view (captcha-protected, like `registerUrl`). */
    get lostPasswordUrl() {
      return `${db.baseUrl}/lost-password/`;
    },
    /** True once a web view has left the register / login / lost-password pages (the site redirects there after success). */
    isWebAuthDone(url: string) {
      try {
        const u = new URL(url);
        return /(^|\.)scubaboard\.com$/.test(u.hostname) && !/\/(register|login|lost-password)(\/|$)/.test(u.pathname);
      } catch {
        return false;
      }
    },
    /**
     * Take over a session created in a web view (after sign-up, or a login done on the site).
     * Jar mode: pass the web view's cookies (a `name=value; …` string or an object).
     * Platform mode (React Native with shared cookies): call without arguments.
     * Returns the logged-in user, or throws AUTH_REQUIRED if the cookies don't hold a session.
     */
    async adoptSession(cookies?: SessionCookies | string, o?: CallOptions): Promise<UserRef> {
      if (cookies) db._importCookies(cookies);
      await db.page('/', { operation: 'auth.adoptSession', ...call(o) });
      if (!db.loggedIn || !db.user)
        throw new ScubaTalkError({
          code: 'AUTH_REQUIRED',
          operation: 'auth.adoptSession',
          message: "Couldn't take over the web session: it isn't logged in.",
        });
      db.emit('session', { type: 'login' });
      return db.user;
    },

    /** Refresh unread counts (`db.visitor`) with a small JSON call. */
    async refreshVisitor(o?: CallOptions): Promise<Visitor> {
      await db.ajax('/account/visitor-menu', { operation: 'auth.refreshVisitor', ...call(o), priority: o?.priority ?? 'low' });
      return db.visitor;
    },
  };
  let pendingTwoStep: string | undefined;

  const forums = {
    /** The forum index: categories with their forums, sub-forums, counts and unread flags. No login needed. */
    async list(o?: CallOptions): Promise<Category[]> {
      const cats = p().forumList(
        html(await db.request({ operation: 'forums.list', action: 'load the forum list', path: '/forums/', ...call(o) })),
      );
      db._check('forums.list', 'forumList', [[cats.length > 0, 'categories', 'no .block--category']]);
      return cats;
    },
    /**
     * Forum by id (or URL/path) with one page of its threads (`page`, default 1). Optional filters and sort match
     * the site's "Filters" menu: prefix, thread type, last N days, order and direction.
     */
    async get(id: Id, opts: CallOptions & { page?: number } & ForumFilters = {}): Promise<ForumPage> {
      const f = p().forum(
        html(
          await db.request({
            operation: 'forums.get',
            action: `load forum ${id}`,
            path: paged(route(db, 'forums', id), opts.page) + forumQuery(opts),
            ...call(opts),
          }),
        ),
      );
      db._check('forums.get', 'forum', [
        [f.id > 0, 'id', 'no canonical forum URL'],
        [!!f.title, 'title', 'no h1.p-title-value'],
      ]);
      return f;
    },
    /** Mark a forum and its threads read. Safe to repeat, so it's retried like a read. */
    async markRead(id: Id, o?: WriteOptions) {
      await db.request({
        operation: 'forums.markRead',
        action: `mark forum ${id} read`,
        path: route(db, 'forums', id, 'mark-read'),
        method: 'POST',
        idempotent: true,
        ...call(o),
      });
    },
    /**
     * Watch a forum. `notify`: alerts/emails for new threads (default), new messages (where the site offers it;
     * ScubaBoard only offers threads), or `'none'` to just list it on the watched page. `alerts` defaults to true,
     * `email` to false. Safe to repeat: it sets the watch, it doesn't toggle.
     */
    async watch(id: Id, opts: WriteOptions & { alerts?: boolean; email?: boolean; notify?: 'thread' | 'message' | 'none' } = {}) {
      await db.request({
        operation: 'forums.watch',
        action: `watch forum ${id}`,
        path: route(db, 'forums', id, 'watch'),
        method: 'POST',
        idempotent: true,
        fields: {
          notify: opts.notify === 'none' ? '' : (opts.notify ?? 'thread'),
          send_alert: opts.alerts ?? true,
          send_email: opts.email ?? false,
        },
        ...call(opts),
      });
    },
    /** Stop watching a forum. Safe to repeat. */
    async unwatch(id: Id, o?: WriteOptions) {
      await db.request({
        operation: 'forums.unwatch',
        action: `unwatch forum ${id}`,
        path: route(db, 'forums', id, 'watch'),
        method: 'POST',
        idempotent: true,
        fields: { stop: 1 },
        ...call(o),
      });
    },
  };

  const threads = {
    /**
     * Thread page (`page`, default 1). ScubaBoard repeats the first post (position 1) at the top of every page.
     * `order: 'vote_score'` sorts question threads by votes; the default is by date. No login needed for public forums.
     *
     * @example
     * ```ts
     * const thread = await db.threads.get(672070, { page: 3 });
     * thread.title;
     * thread.items; // Post[]
     * thread.totalPages;
     * if (thread.canReply) showReplyBox();
     * ```
     */
    get: (id: Id, opts: CallOptions & { page?: number; order?: 'date' | 'vote_score' } = {}) =>
      getThreadPage(
        paged(route(db, 'threads', id), opts.page) + (opts.order === 'vote_score' ? '?order=vote_score' : ''),
        'threads.get',
        `load thread ${id}`,
        opts,
      ),
    /** Open at the first unread post; `focusPostId` is where to scroll. */
    unread: (id: Id, o?: CallOptions) => getThreadPage(route(db, 'threads', id, 'unread'), 'threads.unread', `load thread ${id}`, o),
    /** Open at the last post. */
    latest: (id: Id, o?: CallOptions) => getThreadPage(route(db, 'threads', id, 'latest'), 'threads.latest', `load thread ${id}`, o),

    /**
     * Posts added after `after` (Unix seconds: the last post's `date`, or the previous call's `lastDate`). One cheap
     * read, for keeping an open thread up to date; poll it gently (`priority: 'low'`, seconds apart). The site sends
     * at most the newest three: when `more` is true, reload the thread's last page instead.
     *
     * @example
     * ```ts
     * let after = thread.items.at(-1)!.date;
     * const fresh = await db.threads.newPosts(672070, after, { priority: 'low' });
     * if (fresh.more) reloadLastPage();
     * else append(fresh.items);
     * after = fresh.lastDate ?? after;
     * ```
     */
    async newPosts(id: Id, after: number, o?: CallOptions): Promise<NewPosts> {
      const since = int(Math.floor(after), 'date');
      const r = await db.request({
        operation: 'threads.newPosts',
        action: `check thread ${id} for new posts`,
        path: `${route(db, 'threads', id, 'new-posts')}?after=${since}`,
        expect: 'json',
        ...call(o),
        parse: (r) => r.json!,
      });
      const html = String(r.html?.content ?? '');
      const items = html.trim() ? p().posts(html) : [];
      const lastDate = typeof r.lastDate === 'number' && r.lastDate > 0 ? r.lastDate : undefined;
      return { items, ...(lastDate && { lastDate }), more: !!html.trim() && parseNewPostsMore(html) };
    },

    /** The thread's reply form: editor contents (`messageHtml`) and the `attachmentHash` for `attachments.upload`. */
    async replyForm(id: Id, o?: CallOptions): Promise<ReplyForm> {
      return p().replyForm(
        html(
          await db.request({
            operation: 'threads.replyForm',
            action: `open the reply form for thread ${id}`,
            path: route(db, 'threads', id, 'reply'),
            ...call(o),
          }),
        ),
      );
    },
    /** The forum's new-thread form: prefixes, thread types (e.g. "poll"), and the `attachmentHash` for uploads. */
    async newThreadForm(forumId: Id, o?: CallOptions): Promise<ReplyForm> {
      return p().replyForm(
        html(
          await db.request({
            operation: 'threads.newThreadForm',
            action: `open the new thread form in forum ${forumId}`,
            path: route(db, 'forums', forumId, 'post-thread'),
            ...call(o),
          }),
        ),
      );
    },

    /**
     * Reply. `attachmentHash` comes from `replyForm()` after uploading files. Posts `message` (editor HTML) to the
     * thread's add-reply route. Not idempotent, but verified: after an uncertain failure it looks for your post on
     * the thread's last page and resends once only if it isn't there (see `verify` in {@link WriteOptions}). A
     * locked thread or a member who can't post gets `FORBIDDEN`, an empty or invalid message `VALIDATION`, with
     * the site's wording in `e.details`. Other failures: see {@link ErrorCode}.
     *
     * @example
     * ```ts
     * const { postId, posts } = await db.threads.reply(672070, '<p>Great answer, thanks!</p>');
     *
     * const quote = await db.posts.quote(8124709);
     * await db.threads.reply(672070, `${quote}<p>Agreed.</p>`, { verify: { resend: false } });
     * ```
     */
    async reply(
      id: Id,
      message: MessageInput,
      opts: WriteOptions & { attachmentHash?: string } = {},
    ): Promise<{
      /** The new post's id. Absent when the site's reply has neither post HTML nor a post link. */
      postId?: number;
      /** The new post(s) parsed from the reply. Empty when the reply has no post HTML. */
      posts: Post[];
    }> {
      return db.request({
        operation: 'threads.reply',
        action: `post reply to thread ${id}`,
        path: route(db, 'threads', id, 'add-reply'),
        method: 'POST',
        fields: { message_html: normalizeMessageHtml(message), attachment_hash: opts.attachmentHash },
        verifyOption: opts.verify,
        ...call(opts),
        parse: (r) => {
          const posts = r.json?.html?.content ? p().posts(r.json.html.content) : [];
          const fromRedirect = r.json?.redirect?.match(/post-(\d+)|posts\/(\d+)/);
          const postId = posts.at(-1)?.id ?? (fromRedirect ? Number(fromRedirect[1] ?? fromRedirect[2]) : undefined);
          return { postId, posts };
        },
        verify: async ({ startedAt, signal }): Promise<VerifyResult<{ postId?: number; posts: Post[] }>> => {
          const found = await findMyPost(route(db, 'threads', id, 'latest'), message, startedAt, signal);
          if (found === undefined) return { result: 'unknown' };
          return found ? { result: 'landed', value: { postId: found.id, posts: [found] } } : { result: 'not-landed' };
        },
      });
    },

    /** Rendered preview of a message, without posting. Returns the post body HTML. */
    async preview(id: Id, message: MessageInput, opts: CallOptions & { attachmentHash?: string } = {}): Promise<string> {
      const r = await db.request({
        operation: 'threads.preview',
        action: `preview a reply in thread ${id}`,
        path: route(db, 'threads', id, 'reply-preview'),
        method: 'POST',
        idempotent: true,
        fields: { message_html: normalizeMessageHtml(message), attachment_hash: opts.attachmentHash },
        ...call(opts),
        parse: (x) => x.json!,
      });
      return (
        dom(r.html?.content ?? '')
          .querySelector('.bbWrapper')
          ?.innerHTML.trim() ?? ''
      );
    },

    /** Save a reply draft on the site (shows up in the reply box on any device). Safe to repeat. */
    async saveDraft(id: Id, message: MessageInput, o?: CallOptions) {
      await db.request({
        operation: 'threads.saveDraft',
        action: `save a draft in thread ${id}`,
        path: route(db, 'threads', id, 'draft'),
        method: 'POST',
        idempotent: true,
        fields: { message_html: normalizeMessageHtml(message) },
        ...call(o),
      });
    },
    /** Delete the thread's saved reply draft (saves an empty one). Safe to repeat. */
    async clearDraft(id: Id, o?: CallOptions) {
      await db.request({
        operation: 'threads.clearDraft',
        action: `clear the draft in thread ${id}`,
        path: route(db, 'threads', id, 'draft'),
        method: 'POST',
        idempotent: true,
        fields: { message_html: '' },
        ...call(o),
      });
    },

    /**
     * Start a thread in a forum. Takes a title, a message (editor HTML) and optional prefix (ids from
     * `newThreadForm().prefixes`), tags, attachments and poll; `watch` defaults to true. Not idempotent, but
     * verified: after an uncertain failure it looks for your thread with that title in the forum and resends once
     * only if it isn't there. Check `forum.canPostThread` first: otherwise the site refuses (typically `FORBIDDEN`).
     * Input the site rejects throws `VALIDATION`, with `e.fields` when the site names the field.
     */
    async create(
      forumId: Id,
      input: {
        title: string;
        message: MessageInput;
        prefixId?: number;
        tags?: string[];
        watch?: boolean;
        attachmentHash?: string;
        /** Make it a poll thread (`newThreadForm().threadTypes` includes "poll" where the forum allows it). */
        poll?: NewPoll;
      },
      opts: WriteOptions = {},
    ): Promise<{
      /** The new thread's id. */
      threadId: number;
      /** Absolute URL of the new thread. */
      url: string;
    }> {
      return db.request<{ threadId: number; url: string }>({
        operation: 'threads.create',
        action: `create a thread in forum ${forumId}`,
        path: route(db, 'forums', forumId, 'post-thread'),
        method: 'POST',
        fields: {
          title: input.title,
          message_html: normalizeMessageHtml(input.message),
          prefix_id: input.prefixId,
          tags: input.tags?.join(', '),
          watch_thread: input.watch ?? true,
          discussion_type: input.poll ? 'poll' : 'discussion',
          attachment_hash: input.attachmentHash,
          ...(input.poll && pollFields(input.poll)),
        },
        verifyOption: opts.verify,
        ...call(opts),
        parse: (r) => ({ threadId: routeId(r.json?.redirect), url: absUrl(r.json?.redirect) }),
        verify: async ({ startedAt, signal }) => {
          const me = db.user?.id;
          if (!me) return { result: 'unknown' };
          const page = p().forum(
            (await db.request({ operation: 'verify.lookup', path: route(db, 'forums', forumId), signal, timeout: 20_000 })).text,
          );
          const t = page.items.find((x) => x.title === input.title && x.author?.id === me && (x.startDate ?? 0) >= startedAt / 1000 - 300);
          return t ? { result: 'landed', value: { threadId: t.id, url: t.url } } : { result: 'not-landed' };
        },
      });
    },

    /** Watch a thread (alerts for new replies). `email: true` also emails them (default false). Safe to repeat. */
    async watch(id: Id, opts: WriteOptions & { email?: boolean } = {}) {
      await db.request({
        operation: 'threads.watch',
        action: `watch thread ${id}`,
        path: route(db, 'threads', id, 'watch'),
        method: 'POST',
        idempotent: true,
        fields: { email_subscribe: opts.email ?? false },
        ...call(opts),
      });
    },
    /** Stop watching a thread. Safe to repeat. */
    async unwatch(id: Id, o?: WriteOptions) {
      await db.request({
        operation: 'threads.unwatch',
        action: `unwatch thread ${id}`,
        path: route(db, 'threads', id, 'watch'),
        method: 'POST',
        idempotent: true,
        fields: { stop: 1 },
        ...call(o),
      });
    },
    /** The logged-in member's watched threads, one page at a time (`page`, default 1). */
    async watched(opts: CallOptions & { page?: number } = {}): Promise<Paged<ThreadSummary>> {
      return p().threadList(
        html(
          await db.request({
            operation: 'threads.watched',
            action: 'load watched threads',
            path: queryPaged('/watched/threads', opts.page),
            ...call(opts),
          }),
        ),
      );
    },
  };

  const posts = {
    /** Resolve a post to its thread page; `focusPostId` is the post. */
    async get(postId: number, o?: CallOptions) {
      const t = await getThreadPage(route(db, 'posts', postId, ''), 'posts.get', `load post ${postId}`, o);
      return {
        ...t,
        /** The requested post: find it in `items` and scroll to it. */
        focusPostId: postId,
      };
    },
    /** Quote HTML for a reply (attributed, links back to the post). */
    async quote(postId: number, o?: CallOptions): Promise<string> {
      const r = await db.ajax(route(db, 'posts', postId, 'quote'), {
        method: 'POST',
        operation: 'posts.quote',
        idempotent: true,
        fields: { quoteHtml: '' },
        ...call(o),
      });
      return String(r.quoteHtml ?? r.quote ?? '');
    },
    /** Current contents for editing (blank lines normalized). */
    async editForm(postId: number, o?: CallOptions): Promise<ReplyForm> {
      const r = await db.ajax(route(db, 'posts', postId, 'edit'), { operation: 'posts.editForm', ...call(o) });
      const form = p().replyForm(r.html?.content ?? '');
      return form.messageHtml === undefined ? form : { ...form, messageHtml: normalizeMessageHtml(form.messageHtml) };
    },
    /** Replace a post's contents. Repeating an edit with the same text is harmless, so it is retried like a read. */
    async edit(
      postId: number,
      message: MessageInput,
      opts: WriteOptions & { reason?: string; attachmentHash?: string } = {},
    ): Promise<Post | undefined> {
      const r = await db.request({
        operation: 'posts.edit',
        action: `edit post ${postId}`,
        path: route(db, 'posts', postId, 'edit'),
        method: 'POST',
        idempotent: true,
        fields: {
          message_html: normalizeMessageHtml(message),
          _xfInlineEdit: 1,
          attachment_hash: opts.attachmentHash,
          edit_reason: opts.reason,
        },
        ...call(opts),
        parse: (x) => x.json!,
      });
      return r.html?.content ? p().posts(r.html.content)[0] : undefined;
    },
    /**
     * Soft-delete a post, with an optional reason. Safe to repeat. Regular ScubaBoard members can't delete posts,
     * so the site refuses it for them.
     */
    async delete(postId: number, reason = '', o?: WriteOptions) {
      await db.request({
        operation: 'posts.delete',
        action: `delete post ${postId}`,
        path: route(db, 'posts', postId, 'delete'),
        method: 'POST',
        idempotent: true,
        fields: { hard_delete: 0, reason },
        ...call(o),
      });
    },
    /**
     * Toggle a reaction (1 = Like). Calling again with the same id removes it. A toggle with no check: an uncertain
     * failure throws with `outcome: 'unknown'`; reload the post before trying again (a repeat could undo it).
     */
    async react(
      postId: number,
      reactionId = 1,
      o?: WriteOptions,
    ): Promise<{
      /** Your reaction now, or null when it was removed. */
      reactionId: number | null;
    }> {
      const r = await db.request({
        operation: 'posts.react',
        action: `react to post ${postId}`,
        path: `${route(db, 'posts', postId)}react?reaction_id=${reactionId}`,
        method: 'POST',
        ...call(o),
        parse: (x) => x.json!,
      });
      return { reactionId: (r.reactionId as number | undefined) ?? null };
    },
    /** Add or update a bookmark, with an optional private note and labels. Safe to repeat. */
    async bookmark(postId: number, opts: WriteOptions & { note?: string; labels?: string[] } = {}) {
      await db.request({
        operation: 'posts.bookmark',
        action: `bookmark post ${postId}`,
        path: route(db, 'posts', postId, 'bookmark'),
        method: 'POST',
        idempotent: true,
        fields: { message: opts.note ?? '', labels: opts.labels?.join(', ') ?? '' },
        ...call(opts),
      });
    },
    /** Remove your bookmark on a post. Safe to repeat. */
    async unbookmark(postId: number, o?: WriteOptions) {
      await db.request({
        operation: 'posts.unbookmark',
        action: `remove the bookmark on post ${postId}`,
        path: route(db, 'posts', postId, 'bookmark'),
        method: 'POST',
        idempotent: true,
        fields: { delete: 1 },
        ...call(o),
      });
    },
  };

  const search = {
    /**
     * Search the site and return the first page of results. Thread filters (`threadId`, `forumIds`, `minReplies`,
     * `prefixIds`, `order: 'replies'`) search posts only. Page on with `search.page(result.url, n)`. Posts the
     * search form (safe to repeat). Throws `UNEXPECTED_RESPONSE` when the site returns no results page. Accounts
     * awaiting approval can't search; the site refuses. Other failures: see {@link ErrorCode}.
     *
     * @example
     * ```ts
     * const results = await db.search.query('nitrox', { order: 'date' });
     * results.items; // [{ title, url, kind, threadId?, postId?, snippet, author?, date?, forum? }]
     * const page2 = await db.search.page(results.url, 2);
     *
     * const inForum = await db.search.query('drysuit', { forumIds: [265], newerThan: '2025-01-01', titleOnly: true });
     * ```
     */
    async query(
      keywords: string,
      opts: CallOptions & {
        /** Only content by these members (usernames). */
        users?: string[];
        /** Search titles only. */
        titleOnly?: boolean;
        /** Sort order. 'replies' searches threads only. */
        order?: 'relevance' | 'date' | 'replies';
        /** Only posts in this thread. */
        threadId?: number;
        /** Only posts in these forums. */
        forumIds?: number[];
        /** Also search sub-forums of `forumIds` (default true, like the site). */
        childForums?: boolean;
        /** Only content newer / older than this day (`Date` or "YYYY-MM-DD"). */
        newerThan?: Date | string;
        /** Only content older than this day (`Date` or "YYYY-MM-DD"). */
        olderThan?: Date | string;
        /** Threads only: at least this many replies. */
        minReplies?: number;
        /** Threads only: with one of these prefixes (ids from `search.form()`). */
        prefixIds?: number[];
        /** Search one content type ("post", "resource", "xfmg_media"…, from `search.form().types`). Thread filters imply "post". */
        type?: string;
      } = {},
    ): Promise<SearchPage> {
      const threadsOnly = !!(opts.threadId || opts.forumIds || opts.minReplies || opts.prefixIds?.length || opts.order === 'replies');
      const r = await db.request({
        operation: 'search.query',
        action: `search for "${keywords}"`,
        path: '/search/search',
        method: 'POST',
        idempotent: true,
        fields: {
          keywords,
          search_type: threadsOnly ? 'post' : opts.type,
          'c[users]': opts.users?.join(', '),
          'c[title_only]': opts.titleOnly ? 1 : undefined,
          'c[thread]': opts.threadId,
          'c[nodes][]': opts.forumIds,
          'c[child_nodes]': opts.forumIds ? (opts.childForums ?? true) : undefined,
          'c[newer_than]': searchDate(opts.newerThan),
          'c[older_than]': searchDate(opts.olderThan),
          'c[min_reply_count]': opts.minReplies,
          'c[prefixes][]': opts.prefixIds,
          order: opts.order,
        },
        ...call(opts),
        parse: (x) => x.json!,
      });
      if (!r.redirect)
        throw new ScubaTalkError({
          code: 'UNEXPECTED_RESPONSE',
          operation: 'search.query',
          message: `Couldn't search for "${keywords}": the site returned no results page.`,
        });
      return search.page(r.redirect, 1, opts);
    },
    /** What the thread search form offers: prefixes, forums, sort orders and search types. */
    async form(o?: CallOptions): Promise<SearchForm> {
      const r = await db.request({ operation: 'search.form', action: 'load the search form', path: '/search/?type=post', ...call(o) });
      return parseSearchForm(r.text);
    },
    /** A page of an existing search (`url` from a previous SearchPage). */
    async page(url: string, page = 1, o?: CallOptions): Promise<SearchPage> {
      const u = new URL(absUrl(url));
      if (page > 1) u.searchParams.set('page', String(page));
      else u.searchParams.delete('page');
      const r = await db.request({ operation: 'search.page', action: 'load search results', path: u.href, ...call(o) });
      const s = p().searchResults(r.text, r.url);
      db._check('search.page', 'searchResults', [[s.searchId > 0, 'searchId', 'no /search/{id}/ in URL']]);
      return s;
    },
    /** Recent content by a member. */
    async byMember(userId: number, opts: CallOptions & { threadsOnly?: boolean } = {}): Promise<SearchPage> {
      const r = await db.request({
        operation: 'search.byMember',
        action: `load content by member ${userId}`,
        path: `/search/member?user_id=${userId}${opts.threadsOnly ? '&content=post&type=thread' : ''}`,
        ...call(opts),
      });
      return p().searchResults(r.text, r.url);
    },
  };

  const feeds = {
    /** "What's new" posts. Pass the returned `url` back to page through the same snapshot. */
    async newPosts(opts: CallOptions & { page?: number; url?: string } = {}): Promise<
      Paged<ThreadSummary> & {
        /** The snapshot's path: pass it back as `url` to load other pages of the same results. */
        url: string;
      }
    > {
      const load = (path: string) => db.request({ operation: 'feeds.newPosts', action: "load what's new", path, ...call(opts) });
      // Members are redirected to a saved result; guests stay on /whats-new/posts/. Either way it's page 1.
      const first = opts.url ? undefined : await load('/whats-new/posts/');
      const base = newPostsPath(opts.url ?? first!.url.replace(db.baseUrl, ''));
      const r = first && (opts.page ?? 1) <= 1 ? first : await load(paged(base, opts.page));
      return { ...p().threadList(r.text), url: base };
    },
  };

  const toggleFollow = (id: Id, o?: WriteOptions) =>
    db.request({
      operation: 'members.follow',
      action: `follow member ${id}`,
      path: route(db, 'members', id, 'follow'),
      method: 'POST',
      ...call(o),
      parse: (x) => x.json!,
    });

  // switchKey names the *next* action ("unfollow" = now following). Reading the state first keeps a repeat call
  // from unfollowing and re-following (which alerts the member again). Only if it changed between the read and the
  // toggle is the toggle sent once more, to land on the state asked for.
  const setFollow = async (id: Id, follow: boolean, o?: WriteOptions) => {
    if ((await members.get(id, o)).following === follow) return;
    if (((await toggleFollow(id, o)).switchKey === 'unfollow') !== follow) await toggleFollow(id, o);
  };

  const members = {
    /** A member's profile by id or profile URL. */
    async get(id: Id, o?: CallOptions): Promise<Member> {
      return p().member(
        html(await db.request({ operation: 'members.get', action: `load member ${id}`, path: route(db, 'members', id), ...call(o) })),
      );
    },
    /** Profile fields from the About tab (dive classification, years certified, …). Needs login. */
    async about(
      id: Id,
      o?: CallOptions,
    ): Promise<{
      /** Field label → value, as the About tab shows them (e.g. "Dive Classification", "Years Certified"). */
      fields: Record<string, string>;
    }> {
      const r = await db.ajax(route(db, 'members', id, 'about'), { operation: 'members.about', ...call(o) });
      return p().memberAbout(String(r.html?.content ?? ''));
    },
    /**
     * Follow a member. The site's follow route toggles, so this loads their profile first and sends nothing if you
     * already follow them. Not verified: an uncertain failure throws with `outcome: 'unknown'`; reload the profile
     * (`following`) before trying again.
     */
    async follow(id: Id, o?: WriteOptions) {
      await setFollow(id, true, o);
    },
    /** Unfollow a member. Like `follow`: sends nothing if you don't follow them. */
    async unfollow(id: Id, o?: WriteOptions) {
      await setFollow(id, false, o);
    },
  };

  const alerts = {
    /** The logged-in member's alerts, one page at a time (`page`, default 1). */
    async list(opts: CallOptions & { page?: number } = {}) {
      return p().alerts(
        html(
          await db.request({
            operation: 'alerts.list',
            action: 'load alerts',
            path: queryPaged('/account/alerts', opts.page),
            ...call(opts),
          }),
        ),
      );
    },
    /** Recent alerts as in the header popup. Like the site, this marks them viewed. */
    async popup(o?: CallOptions) {
      return p().alerts((await db.ajax('/account/alerts-popup', { operation: 'alerts.popup', ...call(o) })).html?.content ?? '');
    },
    /** Mark every alert read. Safe to repeat. */
    async markAllRead(o?: WriteOptions) {
      await db.request({
        operation: 'alerts.markAllRead',
        action: 'mark all alerts read',
        path: '/account/alerts/mark-read',
        method: 'POST',
        idempotent: true,
        ...call(o),
      });
    },
    /**
     * Mark one alert read (`read: true`) or unread, as the site's own alert list does (`unread=0|1`).
     * Safe to repeat, so it's retried like a read. Prefer it to `toggleRead`, which flips whatever the site has.
     */
    async setRead(alertId: number, read: boolean, o?: WriteOptions) {
      await db.request({
        operation: 'alerts.setRead',
        action: `mark alert ${alertId} ${read ? 'read' : 'unread'}`,
        path: `/account/alert-toggle?alert_id=${int(alertId, 'alert')}`,
        method: 'POST',
        idempotent: true,
        fields: { unread: read ? 0 : 1 },
        ...call(o),
      });
    },
    /** Flip one alert between read and unread. No check: an uncertain failure throws with `outcome: 'unknown'`. */
    async toggleRead(alertId: number, o?: WriteOptions) {
      await db.request({
        operation: 'alerts.toggleRead',
        action: `toggle alert ${alertId}`,
        path: `/account/alert-toggle?alert_id=${int(alertId, 'alert')}`,
        method: 'POST',
        ...call(o),
      });
    },
  };

  const messages = {
    /** The direct message inbox, one page at a time (`page`, default 1). `starred` or `unread` filter it (`starred` wins). */
    async list(opts: CallOptions & { page?: number; starred?: boolean; unread?: boolean } = {}): Promise<Paged<ConversationSummary>> {
      const filter = opts.starred ? '?starred=1' : opts.unread ? '?unread=1' : '';
      return p().conversationList(
        html(
          await db.request({
            operation: 'messages.list',
            action: 'load direct messages',
            path: queryPaged(`/direct-messages/${filter}`, opts.page),
            ...call(opts),
          }),
        ),
      );
    },
    /** One conversation with a page of its messages (`page`, default 1), by id or URL. */
    async get(id: Id, opts: CallOptions & { page?: number } = {}): Promise<Conversation> {
      const c = p().conversation(
        html(
          await db.request({
            operation: 'messages.get',
            action: `load conversation ${id}`,
            path: paged(route(db, 'direct-messages', id), opts.page),
            ...call(opts),
          }),
        ),
      );
      db._check('messages.get', 'conversation', [
        [c.id > 0, 'id', 'no og:url'],
        [c.items.length > 0, 'items', 'no article.message--conversationMessage'],
      ]);
      return c;
    },
    /**
     * Reply in a conversation (editor HTML; `attachmentHash` from `messages.replyForm()` after uploading). Not
     * idempotent, but verified: after an uncertain failure it looks for your message in the conversation and
     * resends once only if it isn't there. Other failures: see {@link ErrorCode}.
     */
    async reply(id: Id, message: MessageInput, opts: WriteOptions & { attachmentHash?: string } = {}): Promise<void> {
      await db.request({
        operation: 'messages.reply',
        action: `reply to conversation ${id}`,
        path: route(db, 'direct-messages', id, 'add-reply'),
        method: 'POST',
        fields: { message_html: normalizeMessageHtml(message), attachment_hash: opts.attachmentHash },
        verifyOption: opts.verify,
        ...call(opts),
        parse: () => undefined,
        verify: async ({ startedAt, signal }) => {
          const me = db.user?.id;
          if (!me) return { result: 'unknown' };
          const c = p().conversation(
            (await db.request({ operation: 'verify.lookup', path: route(db, 'direct-messages', id, 'latest'), signal, timeout: 20_000 }))
              .text,
          );
          const want = plain(message).slice(0, 200);
          const hit = c.items.find((m) => m.author.id === me && m.date >= startedAt / 1000 - 300 && plain(m.html).includes(want));
          return hit ? { result: 'landed', value: undefined } : { result: 'not-landed' };
        },
      });
    },
    /**
     * Start a conversation. `recipients` are usernames. `openInvite` lets them invite others, `locked` stops
     * replies. Not idempotent, but verified: after an uncertain failure it looks for your conversation with that
     * title in the inbox and resends once only if it isn't there. An unknown recipient throws `VALIDATION`. Other
     * failures: see {@link ErrorCode}.
     */
    async start(
      recipients: string[],
      title: string,
      message: MessageInput,
      opts: WriteOptions & { openInvite?: boolean; locked?: boolean; attachmentHash?: string } = {},
    ): Promise<{
      /** The new conversation's id. */
      conversationId: number;
      /** Absolute URL of the new conversation. */
      url: string;
    }> {
      return db.request<{ conversationId: number; url: string }>({
        operation: 'messages.start',
        action: `start a conversation with ${recipients.join(', ')}`,
        path: '/direct-messages/add',
        method: 'POST',
        fields: {
          recipients: recipients.join(', '),
          title,
          message_html: normalizeMessageHtml(message),
          open_invite: opts.openInvite,
          conversation_locked: opts.locked,
          attachment_hash: opts.attachmentHash,
        },
        verifyOption: opts.verify,
        ...call(opts),
        parse: (r) => ({ conversationId: routeId(r.json?.redirect), url: absUrl(r.json?.redirect) }),
        verify: async ({ startedAt, signal }) => {
          const me = db.user?.id;
          if (!me) return { result: 'unknown' };
          const list = p().conversationList(
            (await db.request({ operation: 'verify.lookup', path: '/direct-messages/', signal, timeout: 20_000 })).text,
          );
          const c = list.items.find((x) => x.title === title && x.starter?.id === me && (x.startDate ?? 0) >= startedAt / 1000 - 300);
          return c ? { result: 'landed', value: { conversationId: c.id, url: c.url } } : { result: 'not-landed' };
        },
      });
    },
  };

  const uploadQuery = (form: ReplyForm) => {
    if (!form.attachmentHashCombined)
      throw new ScubaTalkError({
        code: 'VALIDATION',
        operation: 'attachments.upload',
        message: "Couldn't upload: this form has no attachment hash (uploads aren't allowed here).",
      });
    const { type, context, hash } = JSON.parse(form.attachmentHashCombined) as {
      type: string;
      context: Record<string, number>;
      hash: string;
    };
    const qs = new URLSearchParams({ type, hash });
    for (const [k, v] of Object.entries(context)) qs.set(`context[${k}]`, String(v));
    return `/attachments/upload?${qs}`;
  };

  const attachments = {
    /**
     * Upload a file into a form (from replyForm/newThreadForm/editForm), then send `form.attachmentHash` with the message.
     * A form without an attachment hash throws `VALIDATION` before sending. No check: an uncertain failure throws
     * with `outcome: 'unknown'`.
     */
    async upload(form: ReplyForm, file: Blob, filename: string, o?: WriteOptions): Promise<UploadedAttachment> {
      const r = await db.request({
        operation: 'attachments.upload',
        action: `upload ${filename}`,
        path: uploadQuery(form),
        method: 'POST',
        fields: { upload: asFile(file, filename) },
        ...call(o),
        parse: (x) => x.json!,
      });
      const a = r.attachment as
        | { attachment_id: number; filename: string; thumbnail_url?: string; link?: string; width?: number; height?: number }
        | undefined;
      if (!a)
        throw new ScubaTalkError({
          code: 'UNEXPECTED_RESPONSE',
          operation: 'attachments.upload',
          message: `Couldn't upload ${filename}: the reply had no attachment.`,
        });
      return {
        id: a.attachment_id,
        filename: a.filename,
        thumbnailUrl: a.thumbnail_url && absUrl(a.thumbnail_url),
        url: a.link && absUrl(a.link),
        width: a.width,
        height: a.height,
      };
    },
    /** Remove an uploaded attachment that hasn't been posted yet. */
    async delete(form: ReplyForm, attachmentId: number, o?: WriteOptions) {
      await db.request({
        operation: 'attachments.delete',
        action: `delete attachment ${attachmentId}`,
        path: uploadQuery(form),
        method: 'POST',
        idempotent: true,
        fields: { delete: attachmentId },
        ...call(o),
      });
    },
    /** Inline-image markup for a message body. */
    inlineHtml: (a: UploadedAttachment) =>
      `<p><img src="${a.url ?? ''}" data-attachment="full:${a.id}" alt="${a.filename.replace(/"/g, '&quot;')}"></p>`,
  };

  return { auth, forums, threads, posts, search, feeds, members, alerts, messages, attachments };
}
