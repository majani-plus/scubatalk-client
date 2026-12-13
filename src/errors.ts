/** Every failure the SDK reports. See docs/errors.md for causes and recommended UI per code. */
export type ErrorCode =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'RATE_LIMITED'
  | 'CHALLENGE'
  | 'SERVER'
  | 'MAINTENANCE'
  | 'AUTH_REQUIRED'
  | 'SESSION_EXPIRED'
  | 'INVALID_CREDENTIALS'
  | 'TWO_STEP_FAILED'
  | 'CSRF'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'UNEXPECTED_RESPONSE'
  | 'PARSE'
  | 'CONFIG';

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['NETWORK', 'TIMEOUT', 'RATE_LIMITED', 'SERVER', 'MAINTENANCE']);

/** For writes: did the action possibly happen? `not-sent` = the site refused it or it never left; `unknown` = it may have. */
export type WriteOutcome = 'not-sent' | 'unknown';

export interface ErrorInit {
  code: ErrorCode;
  message: string;
  status?: number;
  retryAfter?: number;
  details?: string[];
  fields?: Record<string, string>;
  operation?: string;
  request?: { method: string; url: string };
  attempts?: number;
  outcome?: WriteOutcome;
  cause?: unknown;
}

export class ScubaTalkError extends Error {
  override readonly name = 'ScubaTalkError';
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
  /** Redacted request (no tokens). */
  readonly request?: { method: string; url: string };
  /** Attempts made, including the first. */
  readonly attempts: number;
  /** Writes only. */
  readonly outcome?: WriteOutcome;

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
      name: this.name,
      code: this.code,
      message: this.message,
      status: this.status,
      retryable: this.retryable,
      retryAfter: this.retryAfter,
      details: this.details,
      fields: this.fields,
      operation: this.operation,
      request: this.request,
      attempts: this.attempts,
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

/**
 * Maps the site's English wording to codes. Exported so apps can extend or replace it
 * (`errorPhrases` option) if ScubaBoard changes its wording. First match wins.
 */
export interface ErrorPhrase {
  pattern: RegExp;
  code: ErrorCode;
}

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
  { pattern: /could not be found/i, code: 'NOT_FOUND' },
  {
    pattern: /please enter a valid|must enter|is too (?:long|short)|following recipients could not be found|please enter a message/i,
    code: 'VALIDATION',
  },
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
