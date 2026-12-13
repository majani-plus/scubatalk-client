// Turns responses and thrown errors into a code + the site's message. Pure functions, tested per code.
import type { ErrorCode, ErrorPhrase } from './errors.ts';
import { dom } from './parse.ts';
import { TimeoutReason } from './transport.ts';

export interface Classified {
  code: ErrorCode;
  siteMessage?: string;
  details: string[];
  fields?: Record<string, string>;
  retryAfter?: number;
}

const matchPhrase = (text: string, phrases: ErrorPhrase[]) => {
  for (const p of phrases) {
    const m = text.match(p.pattern);
    if (m) return { code: p.code, retryAfter: p.code === 'RATE_LIMITED' && m[1] ? Number(m[1]) : undefined };
  }
  return undefined;
};

const byStatus = (status: number): ErrorCode | undefined => {
  if (status === 429) return 'RATE_LIMITED';
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404 || status === 410) return 'NOT_FOUND';
  if (status === 408) return 'TIMEOUT';
  if (status >= 500) return 'SERVER';
  if (status >= 400) return 'VALIDATION';
  return undefined;
};

/** Seconds from a Retry-After header (seconds or HTTP date). */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value);
  const t = Date.parse(value);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.ceil((t - now) / 1000));
}

export function isChallenge(status: number, headers: Headers, text: string) {
  if (headers.get('cf-mitigated') === 'challenge') return true;
  if (status !== 403 && status !== 503 && status !== 429) return false;
  return /<title>Just a moment\.\.\.<\/title>|challenge-platform|cf-turnstile|g-recaptcha|cf_chl_/i.test(text.slice(0, 20000));
}

/** XenForo error page text: `.blockMessage--error`, or the main block on an error/login template. */
function htmlErrorMessage(text: string): { message?: string; template?: string } {
  const template = text.match(/<html[^>]*data-template="([^"]+)"/)?.[1];
  const root = dom(text);
  const el =
    root.querySelector('.blockMessage--error') ??
    (template === 'error' || template === 'login' ? root.querySelector('.p-body-pageContent .blockMessage') : null);
  const message = el?.text.replace(/\s+/g, ' ').trim();
  return { message: message || undefined, template };
}

/**
 * Classify an HTTP response. Returns undefined when it's a success.
 * `expect` tells whether the endpoint returns XenForo JSON or an HTML page.
 */
export function classifyResponse(input: {
  status: number;
  headers: Headers;
  text: string;
  expect: 'json' | 'html';
  phrases: ErrorPhrase[];
  /** Path requested, to tell an expected login page from a login wall. */
  path: string;
}): (Classified & { json?: Record<string, unknown> }) | undefined {
  const { status, headers, text, phrases } = input;
  const retryAfter = parseRetryAfter(headers.get('retry-after'));

  if (isChallenge(status, headers, text)) return { code: 'CHALLENGE', details: [] };

  if (input.expect === 'json') {
    let json: Record<string, unknown> | undefined;
    try {
      json = JSON.parse(text);
    } catch {
      // HTML instead of JSON: XenForo error page, server error or something else
      const { message } = htmlErrorMessage(text);
      const phrase = message ? matchPhrase(message, phrases) : undefined;
      const code = phrase?.code ?? byStatus(status) ?? 'UNEXPECTED_RESPONSE';
      return { code, siteMessage: message, details: message ? [message] : [], retryAfter: phrase?.retryAfter ?? retryAfter };
    }
    const errors = json?.errors;
    if (json?.status === 'error' || errors || status >= 400) {
      let details: string[] = [];
      let fields: Record<string, string> | undefined;
      if (Array.isArray(errors)) details = errors.map(String);
      else if (errors && typeof errors === 'object') {
        fields = Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, String(v)]));
        details = Object.values(fields);
      }
      const message = details.join(' ');
      const phrase = message ? matchPhrase(message, phrases) : undefined;
      const code = phrase?.code ?? byStatus(status) ?? (fields ? 'VALIDATION' : 'UNEXPECTED_RESPONSE');
      return { code, siteMessage: message || undefined, details, fields, retryAfter: phrase?.retryAfter ?? retryAfter, json };
    }
    return undefined;
  }

  // HTML pages
  const { message, template } = htmlErrorMessage(text);
  const loginWall = template === 'login' && !/^\/?login\b/.test(input.path.replace(/^\//, ''));
  if (status < 400 && !loginWall && template !== 'error') return undefined;
  const phrase = message ? matchPhrase(message, phrases) : undefined;
  const code = phrase?.code ?? (loginWall ? 'AUTH_REQUIRED' : undefined) ?? byStatus(status) ?? 'UNEXPECTED_RESPONSE';
  return { code, siteMessage: message, details: message ? [message] : [], retryAfter: phrase?.retryAfter ?? retryAfter };
}

/** Classify a thrown error from fetch or cancellation. */
export function classifyThrown(e: unknown, callerSignal?: AbortSignal): Classified {
  if (callerSignal?.aborted && !(callerSignal.reason instanceof TimeoutReason)) return { code: 'ABORTED', details: [] };
  if (e instanceof TimeoutReason || (e as { name?: string })?.name === 'TimeoutError') return { code: 'TIMEOUT', details: [] };
  if ((e as { name?: string })?.name === 'AbortError') {
    const reason = (e as { cause?: unknown }).cause;
    return { code: reason instanceof TimeoutReason ? 'TIMEOUT' : 'ABORTED', details: [] };
  }
  const msg = (e as { cause?: { code?: string }; message?: string })?.cause?.code ?? (e as Error)?.message;
  return { code: 'NETWORK', details: msg ? [String(msg)] : [] };
}
