export interface PagesProxyEnv {
  ORIGIN_URL: string;
  ORIGIN_SECRET: string;
}

const STRIPPED_REQUEST_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'x-forwarded-for',
  'x-real-ip',
  'true-client-ip',
  'x-clipcli-client-ip',
  'x-clipcli-origin-secret',
]);

export async function proxyToOrigin(
  request: Request,
  env: PagesProxyEnv,
): Promise<Response> {
  if (!env.ORIGIN_URL || !env.ORIGIN_SECRET) {
    return new Response(
      JSON.stringify({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'ClipCLI origin configuration is incomplete.',
        },
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const incomingUrl = new URL(request.url);
  const originBase = env.ORIGIN_URL.replace(/\/+$/, '');
  const targetUrl = `${originBase}${incomingUrl.pathname}${incomingUrl.search}`;

  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (!STRIPPED_REQUEST_HEADERS.has(lower)) {
      forwardHeaders.set(key, value);
    }
  });

  // Authenticate the Pages -> Origin request with the shared 256-bit secret and trusted Cloudflare IP
  forwardHeaders.set('X-ClipCLI-Origin-Secret', env.ORIGIN_SECRET);
  forwardHeaders.set('X-Forwarded-Host', incomingUrl.host);
  forwardHeaders.set('X-Forwarded-Proto', 'https');

  const clientIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (clientIp) {
    forwardHeaders.set('X-ClipCLI-Client-IP', clientIp);
    forwardHeaders.set('CF-Connecting-IP', clientIp);
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  try {
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
    });

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('set-cookie');
    // Ensure Cloudflare edge and browser caches NEVER store temporary/one-time image bytes or API responses
    responseHeaders.set('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
    responseHeaders.set('CDN-Cache-Control', 'no-store');
    responseHeaders.set('Pragma', 'no-cache');
    responseHeaders.set('Expires', '0');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch {
    return new Response(
      JSON.stringify({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'ClipCLI storage backend is temporarily unreachable. Please try again shortly.',
        },
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
