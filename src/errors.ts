/**
 * Every failure the SDK reports, as {@link ScubaTalkError.code}. The errors guide has the suggested UI per code.
 */
export type ErrorCode =
  /** No response: offline, DNS, TLS or connection reset. Retried for reads and idempotent writes. */
  | 'NETWORK'
  /** No response before `attemptTimeout` or `timeout`. Retried like `NETWORK`. */
  | 'TIMEOUT'
  /** Your `AbortSignal` fired. Not retried. */
  | 'ABORTED'
  /** Flood control ("must wait at least N seconds") or HTTP 429. Retried after `retryAfter` when it's at most `retry.maxRetryAfter`. */
  | 'RATE_LIMITED'
  /** A Cloudflare or captcha page came back instead of content. Open the site in a web view once, then retry. */
  | 'CHALLENGE'
  /** HTTP 5xx. Retried like `NETWORK`. */
  | 'SERVER'
  /** The board is closed for maintenance. Retried. */
  | 'MAINTENANCE'
  /** The page needs a login and you're a guest. */
  | 'AUTH_REQUIRED'
  /** You were logged in, but the site no longer thinks so. Replayed once if `onSessionExpired` returns true. */
  | 'SESSION_EXPIRED'
  /** Wrong username or password; the site's wording is in `details`. */
  | 'INVALID_CREDENTIALS'
  /** The two-step code was rejected. */
  | 'TWO_STEP_FAILED'
  /** The security token was rejected twice (one refresh is automatic). */
  | 'CSRF'
  /** No permission: edit window over, locked thread, banned, and similar. The site's wording is in `details`. */
  | 'FORBIDDEN'
  /** The thread, post, member or page doesn't exist or was deleted. */
  | 'NOT_FOUND'
  /** The site rejected the input (empty message, bad title, unknown recipient). Per-field messages are in `fields`. */
  | 'VALIDATION'
  /** The reply didn't match what the endpoint returns. On a non-idempotent write this is uncertain, like `NETWORK`. */
  | 'UNEXPECTED_RESPONSE'
  /** Strict mode only: a page is missing required parts. */
  | 'PARSE'
  /** Invalid client options or arguments (e.g. an id that isn't a number or a site URL), or an extension namespace clash. */
  | 'CONFIG';

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['NETWORK', 'TIMEOUT', 'RATE_LIMITED', 'SERVER', 'MAINTENANCE']);

/** For writes: did the action possibly happen? `not-sent` = the site refused it or it never left; `unknown` = it may have. */
export type WriteOutcome = 'not-sent' | 'unknown';

/** What a {@link ScubaTalkError} is built from (the constructor and `with()`). Each field sets the error property of the same name. */
export interface ErrorInit {
  /** What went wrong. */
  code: ErrorCode;
  /** The full message. The SDK writes "Couldn't <action>: <reason>. <remedy>". */
  message: string;
  /** HTTP status, when there was a response. */
  status?: number;
  /** Seconds to wait before retrying. */
  retryAfter?: number;
  /** The site's own messages, verbatim. Defaults to `[]`. */
  details?: string[];
  /** Validation errors per form field. */
  fields?: Record<string, string>;
  /** SDK operation that failed, e.g. "threads.reply". Defaults to `'unknown'`. */
  operation?: string;
  /** The request, already redacted. Never pass tokens or cookies here. */
  request?: {
    /** HTTP method. */
    method: string;
    /** Request URL with secrets masked. */
    url: string;
  };
  /** Attempts made, including the first. Defaults to 1. */
  attempts?: number;
  /** Writes only: whether the action may have happened. */
  outcome?: WriteOutcome;
  /** The underlying error, kept as the standard `Error.cause`. */
  cause?: unknown;
}

/**
 * Every failure the SDK reports: a stable `code`, a readable message and the site's own wording.
 * Check for it with {@link isScubaTalkError}, not `instanceof`. Causes and suggested UI per code: `docs/errors.md`.
 */
export class ScubaTalkError extends Error {
  /** Always `'ScubaTalkError'`. {@link isScubaTalkError} checks this rather than the class. */
  override readonly name = 'ScubaTalkError';
  /** What went wrong. Stable across releases; switch on this, not on the message. */
  readonly code: ErrorCode;
  /** HTTP status, when there was a response. */
  readonly status?: number;
  /** Seconds to wait before retrying (flood control or Retry-After). */
  readonly retryAfter?: number;
  /** The site's own messages, verbatim. */
  readonly details: string[];
  /** Validation errors per form field, when the site names them. */
  readonly fields?: Record<string, string>;
  /** SDK operation that failed, e.g. "threads.reply". */
  readonly operation: string;
  /** Redacted request (no tokens). Absent when the error didn't come from a request (e.g. `CONFIG`). */
  readonly request?: {
    /** HTTP method, e.g. `GET` or `POST`. */
    method: string;
    /** Request URL with tokens, passwords and codes masked (`***`). */
    url: string;
  };
  /** Attempts made, including the first. */
  readonly attempts: number;
  /** Writes only. */
  readonly outcome?: WriteOutcome;

  /** Build an error. Missing `details` become `[]`, `operation` `'unknown'` and `attempts` 1. */
  constructor(init: ErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.code = init.code;
    this.status = init.status;
    this.retryAfter = init.retryAfter;
    this.details = init.details ?? [];
    this.fields = init.fields;
    this.operation = init.operation ?? 'unknown';
    this.request = init.request;
    this.attempts = init.attempts ?? 1;
    this.outcome = init.outcome;
  }

  /** True when retrying the same call can succeed. */
  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }

  /** Safe to log or send to crash reporting: no cookies, tokens or form bodies. */
  toJSON() {
    return {
      /** Always `'ScubaTalkError'`. */
      name: this.name,
      /** What went wrong. */
      code: this.code,
      /** The "Couldn't …" sentence. */
      message: this.message,
      /** HTTP status, when there was a response. */
      status: this.status,
      /** True when retrying the same call can succeed. */
      retryable: this.retryable,
      /** Seconds to wait before retrying. */
      retryAfter: this.retryAfter,
      /** The site's own messages, verbatim. */
      details: this.details,
      /** Validation errors per form field. */
      fields: this.fields,
      /** SDK operation that failed. */
      operation: this.operation,
      /** Redacted request. */
      request: this.request,
      /** Attempts made, including the first. */
      attempts: this.attempts,
      /** Writes only: whether the action may have happened. */
      outcome: this.outcome,
    };
  }

  /** Copy with some fields changed (errors are immutable). */
  with(changes: Partial<ErrorInit>): ScubaTalkError {
    return new ScubaTalkError({ ...this.toJSON(), cause: this.cause, ...changes });
  }
}

/** Type guard that works across bundles and duplicate installs (checks the shape, not `instanceof`). */
export function isScubaTalkError(e: unknown, code?: ErrorCode | ErrorCode[]): e is ScubaTalkError {
  if (!e || typeof e !== 'object' || (e as { name?: unknown }).name !== 'ScubaTalkError') return false;
  if (!code) return true;
  return (Array.isArray(code) ? code : [code]).includes((e as ScubaTalkError).code);
}

/** One rule mapping the site's English wording to an error code. Add your own with the `errorPhrases` client option. */
export interface ErrorPhrase {
  /** Tested against the site's message. For `RATE_LIMITED`, a first capture group holding a number is read as `retryAfter` (seconds). */
  pattern: RegExp;
  /** Code to report when `pattern` matches. */
  code: ErrorCode;
}

/**
 * Maps the site's English wording to codes. Exported so apps can extend it if ScubaBoard changes its wording:
 * phrases passed as the `errorPhrases` option are checked before these. First match wins.
 */
export const defaultErrorPhrases: ErrorPhrase[] = [
  { pattern: /security error occurred/i, code: 'CSRF' },
  { pattern: /must wait at least (\d+) seconds?/i, code: 'RATE_LIMITED' },
  { pattern: /must be logged[- ]in/i, code: 'AUTH_REQUIRED' },
  { pattern: /incorrect password|requested user .* could not be found|no account (?:exists|could be found)/i, code: 'INVALID_CREDENTIALS' },
  {
    pattern:
      /(?:two-step|verification) code .*(?:invalid|incorrect|expired)|code you entered is (?:invalid|incorrect)|two.?factor authentication value could not be confirmed/i,
    code: 'TWO_STEP_FAILED',
  },
  { pattern: /board is (?:currently )?closed|currently (?:undergoing )?maintenance/i, code: 'MAINTENANCE' },
  { pattern: /have been banned/i, code: 'FORBIDDEN' },
  { pattern: /do not have permission|not allowed to|time limit to edit|considered cheating/i, code: 'FORBIDDEN' },
  // Before the generic "could not be found": an unknown DM recipient is bad input.
  {
    pattern: /please enter a valid|must enter|is too (?:long|short)|following recipients could not be found|please enter a message/i,
    code: 'VALIDATION',
  },
  { pattern: /could not be found/i, code: 'NOT_FOUND' },
];

/** Codes where the site refused before acting, so a write definitely did not happen. */
export const REFUSED_CODES: ReadonlySet<ErrorCode> = new Set([
  'CSRF',
  'RATE_LIMITED',
  'AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'INVALID_CREDENTIALS',
  'TWO_STEP_FAILED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION',
  'CHALLENGE',
  'MAINTENANCE',
  'ABORTED',
  'CONFIG',
]);

const REASONS: Record<ErrorCode, string> = {
  NETWORK: 'network error',
  TIMEOUT: 'no response in time',
  ABORTED: 'the request was cancelled',
  RATE_LIMITED: 'too many requests (flood control)',
  CHALLENGE: 'a Cloudflare or captcha challenge page was returned',
  SERVER: 'the site returned a server error',
  MAINTENANCE: 'the board is closed for maintenance',
  AUTH_REQUIRED: 'you need to be logged in',
  SESSION_EXPIRED: 'your session has expired',
  INVALID_CREDENTIALS: 'incorrect username or password',
  TWO_STEP_FAILED: 'the two-step verification code was rejected',
  CSRF: 'the security token was rejected',
  FORBIDDEN: "you don't have permission",
  NOT_FOUND: "it doesn't exist or was deleted",
  VALIDATION: 'the site rejected the input',
  UNEXPECTED_RESPONSE: "the response wasn't what this endpoint returns",
  PARSE: "the page couldn't be parsed",
  CONFIG: 'invalid configuration',
};

const REMEDIES: Partial<Record<ErrorCode, string>> = {
  NETWORK: 'Check the connection and retry.',
  TIMEOUT: 'Retry later.',
  CHALLENGE: 'Open the site in a WebView once to pass the challenge, then retry.',
  SERVER: 'Retry later.',
  MAINTENANCE: 'Retry later.',
  AUTH_REQUIRED: 'Log in first.',
  SESSION_EXPIRED: 'Log in again.',
  CSRF: 'This is probably a bug; please report it.',
  UNEXPECTED_RESPONSE: 'The site may have changed; please report it.',
  PARSE: 'The site layout may have changed; please report it.',
};

/** "Couldn't <action>: <reason>. <remedy>" with the site's own wording when it has one. */
export function formatMessage(
  action: string,
  code: ErrorCode,
  opts: { siteMessage?: string; status?: number; retryAfter?: number; attempts?: number; extra?: string } = {},
) {
  let reason = opts.siteMessage ? opts.siteMessage.replace(/[.\s]+$/, '') : REASONS[code];
  if (opts.siteMessage && code === 'RATE_LIMITED') reason += ' (flood control)';
  if (!opts.siteMessage && opts.status) reason += ` (HTTP ${opts.status})`;
  if (opts.extra) reason += ` ${opts.extra}`;
  if (opts.attempts && opts.attempts > 1) reason += ` after ${opts.attempts} attempts`;
  const remedy = code === 'RATE_LIMITED' && opts.retryAfter ? `Retry after ${opts.retryAfter}s.` : REMEDIES[code];
  const first = reason.charAt(0);
  const lowered = opts.siteMessage && /^[A-Z][a-z]/.test(reason) ? first.toLowerCase() + reason.slice(1) : reason;
  return `Couldn't ${action}: ${lowered}.${remedy ? ` ${remedy}` : ''}`;
}
