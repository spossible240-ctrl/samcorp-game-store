/**
 * SAMCORP GAME STORE — Cloudflare Workers Edge API Adapter
 *
 * Designed for Cloudflare Pages Functions / Cloudflare Workers with:
 * - Cloudflare D1 (`env.DB`) for catalog, orders, users, and entitlements
 * - Cloudflare R2 (`env.BUILDS_BUCKET`) for private game builds
 * - Web Crypto API HMAC-SHA256 temporary signed download URLs
 * - Paystack server-side initialization, verification, and HMAC-SHA512 webhook validation
 */

export interface WorkerEnv {
  DB?: {
    prepare(query: string): {
      bind(...values: unknown[]): {
        first<T = Record<string, unknown>>(): Promise<T | null>;
        all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
        run(): Promise<{ success: boolean }>;
      };
    };
  };
  BUILDS_BUCKET?: {
    get(key: string): Promise<{
      body: ReadableStream;
      size: number;
      httpMetadata?: { contentType?: string };
    } | null>;
  };
  PAYSTACK_SECRET_KEY?: string;
  SESSION_SECRET?: string;
  ADMIN_PASSCODE?: string;
  APP_URL?: string;
}

const textEncoder = new TextEncoder();

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    // Health check
    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        runtime: 'cloudflare-worker',
        paystackConfigured: Boolean(env.PAYSTACK_SECRET_KEY),
        databaseBound: Boolean(env.DB),
        r2Bound: Boolean(env.BUILDS_BUCKET),
      });
    }

    // Paystack Webhook Verification (HMAC-SHA512)
    if (url.pathname === '/api/payments/paystack/webhook' && request.method === 'POST') {
      if (!env.PAYSTACK_SECRET_KEY) {
        return Response.json(
          { error: 'PAYSTACK_SECRET_KEY is not configured on Worker.' },
          { status: 503 }
        );
      }
      const rawBody = await request.text();
      const signature = request.headers.get('x-paystack-signature') || '';
      const computed = await hmacSha512Hex(env.PAYSTACK_SECRET_KEY, rawBody);

      if (!signature || !timingSafeEqualHex(computed, signature)) {
        return Response.json({ error: 'Invalid Paystack webhook signature.' }, { status: 401 });
      }

      const event = JSON.parse(rawBody) as {
        event?: string;
        data?: { reference?: string; status?: string; amount?: number; currency?: string };
      };

      if (event.event === 'charge.success' && event.data?.reference && env.DB) {
        const ref = event.data.reference;
        const order = await env.DB.prepare(
          'SELECT id, user_id, game_id, edition_id, amount_ksh, status FROM orders WHERE reference = ?'
        )
          .bind(ref)
          .first<{
            id: string;
            user_id: string;
            game_id: string;
            edition_id: string;
            amount_ksh: number;
            status: string;
          }>();

        if (
          order &&
          order.status !== 'paid' &&
          event.data.currency === 'KES' &&
          (event.data.amount ?? 0) >= order.amount_ksh * 100
        ) {
          const now = new Date().toISOString();
          await env.DB.prepare(
            "UPDATE orders SET status = 'paid', paystack_status_text = 'Verified via Paystack webhook', paid_at = ? WHERE id = ?"
          )
            .bind(now, order.id)
            .run();

          await env.DB.prepare(
            'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
            .bind(
              crypto.randomUUID(),
              order.user_id,
              order.game_id,
              order.edition_id,
              order.id,
              now,
              'latest'
            )
            .run();
        }
      }

      return Response.json({ received: true });
    }

    // Signed temporary download delivery from private R2 bucket
    if (url.pathname === '/api/downloads/file' && request.method === 'GET') {
      const token = url.searchParams.get('token');
      if (!token || !env.SESSION_SECRET || !env.BUILDS_BUCKET) {
        return Response.json(
          { error: 'Download verification requires SESSION_SECRET and BUILDS_BUCKET.' },
          { status: 503 }
        );
      }

      const [encodedPayload, signature] = token.split('.');
      if (!encodedPayload || !signature) {
        return Response.json({ error: 'Malformed download token.' }, { status: 400 });
      }

      const expectedSig = await hmacSha256Hex(env.SESSION_SECRET, encodedPayload);
      if (!timingSafeEqualHex(expectedSig, signature)) {
        return Response.json({ error: 'Invalid download signature.' }, { status: 403 });
      }

      const payload = JSON.parse(atob(encodedPayload)) as {
        fileKey: string;
        fileName: string;
        exp: number;
      };

      if (Date.now() > payload.exp) {
        return Response.json({ error: 'Temporary download link has expired.' }, { status: 410 });
      }

      const object = await env.BUILDS_BUCKET.get(payload.fileKey);
      if (!object) {
        return Response.json({ error: 'Build file not found in private bucket.' }, { status: 404 });
      }

      return new Response(object.body, {
        headers: {
          'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${payload.fileName}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    return Response.json({ error: 'Route handled by origin server or Pages static bundle.' }, { status: 404 });
  },
};
