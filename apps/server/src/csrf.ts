import type { MiddlewareHandler } from 'hono';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Explicit Origin / Sec-Fetch-Site CSRF guard for ALL mutating endpoints,
 * INCLUDING `application/json` (Hono's built-in `csrf()` skips JSON content types!).
 */
export function jsonCsrfGuard(allowedOrigins: readonly string[]): MiddlewareHandler {
  const allowed = new Set(allowedOrigins.map((o) => o.replace(/\/$/, '')));

  return async (c, next) => {
    if (!MUTATING_METHODS.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }

    const secFetchSite = c.req.header('sec-fetch-site');
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return c.json(
        { error: 'CSRF_BLOCKED', detail: `Disallowed Sec-Fetch-Site: ${secFetchSite}` },
        403,
      );
    }

    const origin = c.req.header('origin');
    if (!origin) {
      return c.json(
        { error: 'CSRF_BLOCKED', detail: 'Missing Origin header on mutating request' },
        403,
      );
    }

    const normalizedOrigin = origin.replace(/\/$/, '');
    if (!allowed.has(normalizedOrigin)) {
      return c.json(
        { error: 'CSRF_BLOCKED', detail: `Origin not allowed: ${origin}` },
        403,
      );
    }

    await next();
  };
}
