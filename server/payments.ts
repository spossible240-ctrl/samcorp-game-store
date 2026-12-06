import type {
  OrderRecord,
  PaymentCapabilitiesResponse,
  PaymentChannel,
  PaymentMethodCapability,
  PaymentProcessor,
} from '../src/types.ts';

export interface PaymentEnvLike {
  PAYSTACK_SECRET_KEY?: string;
  PAYSTACK_MPESA_ENABLED?: string;
  PAYSTACK_CARD_ENABLED?: string;
  PAYSTACK_GOOGLE_PAY_ENABLED?: string;
  PAYSTACK_APPLE_PAY_ENABLED?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_MODE?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_KES_PER_USD?: string;
}

const DEFAULT_PAYPAL_KES_PER_USD = 129;

function parseOptionalBool(value: string | undefined, defaultValue: boolean): boolean {
  const normalized = (value || '').trim().toLowerCase();
  if (!normalized) return defaultValue;
  if (['true', '1', 'yes', 'on', 'enabled'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off', 'disabled'].includes(normalized)) return false;
  return defaultValue;
}

export function getPaystackKeyMode(secretKey: string): 'test' | 'live' | 'unconfigured' {
  const key = secretKey.trim();
  if (!key) return 'unconfigured';
  if (key.startsWith('sk_test_')) return 'test';
  if (key.startsWith('sk_live_')) return 'live';
  return 'test';
}

export function getPayPalConfig(env: PaymentEnvLike): {
  clientId: string;
  clientSecret: string;
  mode: 'sandbox' | 'live' | 'unconfigured';
  baseUrl: string;
  webhookId: string;
  kesPerUsd: number;
  missingVars: string[];
} {
  const clientId = (env.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = (env.PAYPAL_CLIENT_SECRET || '').trim();
  const webhookId = (env.PAYPAL_WEBHOOK_ID || '').trim();
  const rawMode = (env.PAYPAL_MODE || '').trim().toLowerCase();
  const missingVars: string[] = [];
  if (!clientId) missingVars.push('PAYPAL_CLIENT_ID');
  if (!clientSecret) missingVars.push('PAYPAL_CLIENT_SECRET');

  const mode: 'sandbox' | 'live' | 'unconfigured' =
    clientId && clientSecret ? (rawMode === 'live' ? 'live' : 'sandbox') : 'unconfigured';

  const baseUrl =
    mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

  const parsedRate = Number((env.PAYPAL_KES_PER_USD || '').trim());
  const kesPerUsd =
    Number.isFinite(parsedRate) && parsedRate > 1 ? parsedRate : DEFAULT_PAYPAL_KES_PER_USD;

  return {
    clientId,
    clientSecret,
    mode,
    baseUrl,
    webhookId,
    kesPerUsd,
    missingVars,
  };
}

export function convertKshToUsdString(amountKsh: number, kesPerUsd: number): string {
  const usd = Math.max(0.01, amountKsh / kesPerUsd);
  return usd.toFixed(2);
}

export function isPaystackChannel(
  channel: string
): channel is Exclude<PaymentChannel, 'paypal'> {
  return (
    channel === 'mpesa' ||
    channel === 'card' ||
    channel === 'google_pay' ||
    channel === 'apple_pay'
  );
}

export function getPaystackInitializeChannels(
  channel: Exclude<PaymentChannel, 'paypal'>
): string[] {
  switch (channel) {
    case 'mpesa':
      return ['mobile_money'];
    case 'card':
      return ['card'];
    case 'google_pay':
      // Paystack requires 'card' alongside 'google_pay' in transaction/initialize
      return ['card', 'google_pay'];
    case 'apple_pay':
      return ['apple_pay', 'card'];
  }
}

export function getProcessorForChannel(channel: PaymentChannel): PaymentProcessor {
  return channel === 'paypal' ? 'paypal' : 'paystack';
}

interface CachedProbe<T> {
  fingerprint: string;
  expiresAt: number;
  value: T;
}

let cachedPaystackProbe: CachedProbe<{
  valid: boolean;
  applePayDomains: string[];
  error?: string;
}> | null = null;

let cachedPayPalProbe: CachedProbe<{
  valid: boolean;
  error?: string;
}> | null = null;

async function probePaystackAccount(secretKey: string): Promise<{
  valid: boolean;
  applePayDomains: string[];
  error?: string;
}> {
  const now = Date.now();
  const fp = `${secretKey.slice(0, 8)}:${secretKey.length}`;
  if (cachedPaystackProbe && cachedPaystackProbe.fingerprint === fp && cachedPaystackProbe.expiresAt > now) {
    return cachedPaystackProbe.value;
  }

  try {
    const res = await fetch('https://api.paystack.co/apple-pay/domain', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        Accept: 'application/json',
      },
    });
    const raw = await res.text();
    let payload: {
      status?: boolean;
      message?: string;
      data?: Array<{ domainName?: string }>;
    } = {};
    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      payload = {};
    }

    if (res.status === 401 || res.status === 403) {
      const value = {
        valid: false,
        applePayDomains: [],
        error: payload.message || `Paystack rejected PAYSTACK_SECRET_KEY (HTTP ${res.status}).`,
      };
      cachedPaystackProbe = { fingerprint: fp, expiresAt: now + 30_000, value };
      return value;
    }

    const domains = Array.isArray(payload.data)
      ? payload.data
          .map((d) => String(d?.domainName || '').trim().toLowerCase())
          .filter(Boolean)
      : [];

    const value = {
      valid: res.ok && payload.status !== false,
      applePayDomains: domains,
      error: res.ok ? undefined : payload.message || `Paystack API returned HTTP ${res.status}.`,
    };
    cachedPaystackProbe = { fingerprint: fp, expiresAt: now + 60_000, value };
    return value;
  } catch (err) {
    return {
      valid: false,
      applePayDomains: [],
      error: err instanceof Error ? err.message : 'Unable to reach Paystack API.',
    };
  }
}

export async function getPayPalAccessToken(env: PaymentEnvLike): Promise<{
  ok: true;
  accessToken: string;
  baseUrl: string;
  mode: 'sandbox' | 'live';
  kesPerUsd: number;
  webhookId: string;
} | {
  ok: false;
  error: string;
  status: number;
}> {
  const cfg = getPayPalConfig(env);
  if (cfg.mode === 'unconfigured') {
    return {
      ok: false,
      status: 503,
      error: `PayPal Checkout is not configured (missing: ${cfg.missingVars.join(', ')}).`,
    };
  }

  const creds = btoa(`${cfg.clientId}:${cfg.clientSecret}`);
  try {
    const res = await fetch(`${cfg.baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${creds}`,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    const raw = await res.text();
    let payload: {
      access_token?: string;
      error?: string;
      error_description?: string;
    } = {};
    try {
      payload = JSON.parse(raw) as typeof payload;
    } catch {
      payload = {};
    }

    if (!res.ok || !payload.access_token) {
      return {
        ok: false,
        status: 502,
        error:
          payload.error_description ||
          payload.error ||
          `PayPal OAuth failed (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      accessToken: payload.access_token,
      baseUrl: cfg.baseUrl,
      mode: cfg.mode,
      kesPerUsd: cfg.kesPerUsd,
      webhookId: cfg.webhookId,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Network error reaching PayPal OAuth API.',
    };
  }
}

async function probePayPalAccount(env: PaymentEnvLike): Promise<{
  valid: boolean;
  error?: string;
}> {
  const cfg = getPayPalConfig(env);
  if (cfg.mode === 'unconfigured') {
    return { valid: false, error: `Missing ${cfg.missingVars.join(', ')}` };
  }
  const now = Date.now();
  const fp = `${cfg.mode}:${cfg.clientId.slice(0, 8)}:${cfg.clientSecret.length}`;
  if (cachedPayPalProbe && cachedPayPalProbe.fingerprint === fp && cachedPayPalProbe.expiresAt > now) {
    return cachedPayPalProbe.value;
  }

  const tokenRes = await getPayPalAccessToken(env);
  const value = tokenRes.ok ? { valid: true } : { valid: false, error: tokenRes.error };
  cachedPayPalProbe = { fingerprint: fp, expiresAt: now + 60_000, value };
  return value;
}

export async function inspectPaymentCapabilities(
  env: PaymentEnvLike,
  requestHost?: string
): Promise<PaymentCapabilitiesResponse> {
  const paystackSecret = (env.PAYSTACK_SECRET_KEY || '').trim();
  const paystackMode = getPaystackKeyMode(paystackSecret);
  const paypalCfg = getPayPalConfig(env);

  const [paystackProbe, paypalProbe] = await Promise.all([
    paystackSecret
      ? probePaystackAccount(paystackSecret)
      : Promise.resolve({ valid: false, applePayDomains: [] as string[], error: 'PAYSTACK_SECRET_KEY is not set.' }),
    paypalCfg.mode !== 'unconfigured'
      ? probePayPalAccount(env)
      : Promise.resolve({ valid: false, error: `Missing ${paypalCfg.missingVars.join(', ')}.` }),
  ]);

  const normalizedHost = (requestHost || '').split(':')[0].trim().toLowerCase();
  const applePayDomainMatched =
    Boolean(normalizedHost) &&
    paystackProbe.applePayDomains.some((d) => d === normalizedHost);

  const mpesaEnabled =
    paystackProbe.valid && parseOptionalBool(env.PAYSTACK_MPESA_ENABLED, true);
  const cardEnabled =
    paystackProbe.valid && parseOptionalBool(env.PAYSTACK_CARD_ENABLED, true);
  const googlePayEnabled =
    paystackProbe.valid && parseOptionalBool(env.PAYSTACK_GOOGLE_PAY_ENABLED, false);
  const applePayEnabled =
    paystackProbe.valid &&
    (parseOptionalBool(env.PAYSTACK_APPLE_PAY_ENABLED, false) || applePayDomainMatched);
  const paypalEnabled = paypalProbe.valid;

  const missingEnvVars: string[] = [];
  if (!paystackSecret) missingEnvVars.push('PAYSTACK_SECRET_KEY');
  if (!parseOptionalBool(env.PAYSTACK_GOOGLE_PAY_ENABLED, false)) {
    missingEnvVars.push('PAYSTACK_GOOGLE_PAY_ENABLED');
  }
  if (!parseOptionalBool(env.PAYSTACK_APPLE_PAY_ENABLED, false) && !applePayDomainMatched) {
    missingEnvVars.push('PAYSTACK_APPLE_PAY_ENABLED');
  }
  for (const v of paypalCfg.missingVars) missingEnvVars.push(v);
  if (!paypalCfg.webhookId) missingEnvVars.push('PAYPAL_WEBHOOK_ID');

  const methods: PaymentMethodCapability[] = [
    {
      id: 'card',
      label: 'Visa & Mastercard',
      subtitle: 'Credit & Debit Cards',
      processor: 'paystack',
      enabled: cardEnabled,
      mode: paystackProbe.valid ? paystackMode : 'unconfigured',
      requiresMerchantApproval: false,
      supportedCurrencies: ['USD', 'KES'],
      chargeCurrency: 'USD',
      feeSummary: 'Standard global card processing',
      browserRequirement: 'any',
      reason: cardEnabled
        ? `Active international card processing (${paystackMode} mode).`
        : paystackProbe.error || 'Disabled or requires card gateway activation.',
      missingEnvVars: paystackSecret ? [] : ['PAYSTACK_SECRET_KEY'],
    },
    {
      id: 'paypal',
      label: 'PayPal Checkout',
      subtitle: 'PayPal Wallet & Card (USD)',
      processor: 'paypal',
      enabled: paypalEnabled,
      mode: paypalEnabled ? (paypalCfg.mode === 'live' ? 'live' : 'test') : 'unconfigured',
      requiresMerchantApproval: !paypalEnabled,
      supportedCurrencies: ['USD'],
      chargeCurrency: 'USD',
      feeSummary: 'Standard PayPal international settlement (USD)',
      browserRequirement: 'any',
      reason: paypalEnabled
        ? `Verified via PayPal OAuth (${paypalCfg.mode} mode). Settles directly in USD.`
        : paypalProbe.error || 'Requires PayPal Business REST credentials (PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET).',
      missingEnvVars: paypalCfg.missingVars,
    },
    {
      id: 'google_pay',
      label: 'Google Pay',
      subtitle: 'Express Digital Wallet',
      processor: 'paystack',
      enabled: googlePayEnabled,
      mode: paystackProbe.valid ? (googlePayEnabled ? paystackMode : 'unconfigured') : 'unconfigured',
      requiresMerchantApproval: !googlePayEnabled,
      supportedCurrencies: ['USD', 'KES'],
      chargeCurrency: 'USD',
      feeSummary: 'Standard express wallet card rates',
      browserRequirement: 'payment-request-https',
      reason: googlePayEnabled
        ? `Enabled (${paystackMode} mode) on HTTPS browsers supporting PaymentRequest.`
        : 'Requires enabling Google Pay in payment dashboard, testing, and setting PAYSTACK_GOOGLE_PAY_ENABLED=true.',
      missingEnvVars: paystackSecret
        ? googlePayEnabled
          ? []
          : ['PAYSTACK_GOOGLE_PAY_ENABLED']
        : ['PAYSTACK_SECRET_KEY', 'PAYSTACK_GOOGLE_PAY_ENABLED'],
    },
    {
      id: 'apple_pay',
      label: 'Apple Pay',
      subtitle: 'Touch ID / Face ID Wallet',
      processor: 'paystack',
      enabled: applePayEnabled,
      mode: paystackProbe.valid ? (applePayEnabled ? paystackMode : 'unconfigured') : 'unconfigured',
      requiresMerchantApproval: !applePayEnabled,
      supportedCurrencies: ['USD', 'KES'],
      chargeCurrency: 'USD',
      feeSummary: 'Standard international wallet card rate',
      browserRequirement: 'apple-pay',
      reason: applePayEnabled
        ? `Enabled (${paystackMode} mode) on Apple Pay capable browsers.`
        : 'Requires International Payments + Apple Pay domain verification and PAYSTACK_APPLE_PAY_ENABLED=true.',
      missingEnvVars: paystackSecret
        ? applePayEnabled
          ? []
          : ['PAYSTACK_APPLE_PAY_ENABLED']
        : ['PAYSTACK_SECRET_KEY', 'PAYSTACK_APPLE_PAY_ENABLED'],
    },
    {
      id: 'mpesa',
      label: 'Mobile Money',
      subtitle: 'Direct Mobile Checkout',
      processor: 'paystack',
      enabled: mpesaEnabled,
      mode: paystackProbe.valid ? paystackMode : 'unconfigured',
      requiresMerchantApproval: paystackMode === 'live' && !mpesaEnabled,
      supportedCurrencies: ['KES'],
      chargeCurrency: 'USD',
      feeSummary: 'Mobile carrier processing',
      browserRequirement: 'any',
      reason: mpesaEnabled
        ? `Active mobile money checkout (${paystackMode} mode).`
        : paystackProbe.error || 'Disabled or requires merchant activation.',
      missingEnvVars: paystackSecret ? [] : ['PAYSTACK_SECRET_KEY'],
    },
  ];

  return {
    merchantCountry: 'KE',
    storeCurrency: 'KES',
    paypalKesPerUsd: paypalCfg.kesPerUsd,
    paystackConfigured: paystackProbe.valid,
    paystackMode: paystackProbe.valid ? paystackMode : 'unconfigured',
    paypalConfigured: paypalEnabled,
    paypalMode: paypalEnabled ? paypalCfg.mode : 'unconfigured',
    methods,
    missingEnvVars,
    applePayDomains: paystackProbe.applePayDomains,
  };
}

export async function createPayPalOrder(params: {
  accessToken: string;
  baseUrl: string;
  reference: string;
  amountUsd: string;
  gameTitle: string;
  editionLabel: string;
  returnUrl: string;
  cancelUrl: string;
}): Promise<{
  ok: true;
  paypalOrderId: string;
  approvalUrl: string;
  status: string;
} | {
  ok: false;
  error: string;
}> {
  const res = await fetch(`${params.baseUrl}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'PayPal-Request-Id': params.reference,
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: params.reference,
          custom_id: params.reference,
          description: `${params.gameTitle} - ${params.editionLabel}`,
          amount: {
            currency_code: 'USD',
            value: params.amountUsd,
          },
        },
      ],
      application_context: {
        brand_name: 'SAMCORP GAME STORE',
        landing_page: 'LOGIN',
        user_action: 'PAY_NOW',
        return_url: params.returnUrl,
        cancel_url: params.cancelUrl,
      },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    message?: string;
    details?: Array<{ description?: string; issue?: string }>;
    links?: Array<{ rel?: string; href?: string }>;
  };

  const approveLink =
    data.links?.find((l) => l.rel === 'approve' || l.rel === 'payer-action')?.href || '';

  if (!res.ok || !data.id || !approveLink) {
    const detail = data.details?.[0]?.description || data.details?.[0]?.issue || data.message;
    return {
      ok: false,
      error: detail || `PayPal order creation failed (HTTP ${res.status}).`,
    };
  }

  return {
    ok: true,
    paypalOrderId: data.id,
    approvalUrl: approveLink,
    status: data.status || 'CREATED',
  };
}

export interface PayPalVerificationResult {
  verified: boolean;
  orderStatus: string;
  captureId?: string;
  currency?: string;
  value?: string;
  failureReason?: string;
  terminalFailure?: boolean;
}

export async function verifyAndCapturePayPalOrder(params: {
  accessToken: string;
  baseUrl: string;
  paypalOrderId: string;
  expectedReference: string;
  expectedAmountUsd: string;
}): Promise<PayPalVerificationResult> {
  const getRes = await fetch(
    `${params.baseUrl}/v2/checkout/orders/${encodeURIComponent(params.paypalOrderId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        Accept: 'application/json',
      },
    }
  );

  type PayPalCapture = {
    id?: string;
    status?: string;
    amount?: { currency_code?: string; value?: string };
  };
  type PayPalOrderPayload = {
    id?: string;
    status?: string;
    message?: string;
    details?: Array<{ description?: string; issue?: string }>;
    purchase_units?: Array<{
      reference_id?: string;
      custom_id?: string;
      payments?: { captures?: PayPalCapture[] };
    }>;
  };

  let orderData = (await getRes.json().catch(() => ({}))) as PayPalOrderPayload;
  if (!getRes.ok || !orderData.id) {
    return {
      verified: false,
      orderStatus: 'ERROR',
      failureReason: orderData.message || `Could not fetch PayPal order (HTTP ${getRes.status}).`,
    };
  }

  if (orderData.status === 'CREATED' || orderData.status === 'PAYER_ACTION_REQUIRED') {
    return {
      verified: false,
      orderStatus: orderData.status,
      failureReason: 'Buyer has not approved the PayPal checkout order yet.',
    };
  }

  if (orderData.status === 'VOIDED') {
    return {
      verified: false,
      orderStatus: 'VOIDED',
      terminalFailure: true,
      failureReason: 'PayPal order was voided or cancelled.',
    };
  }

  if (orderData.status === 'APPROVED') {
    const capRes = await fetch(
      `${params.baseUrl}/v2/checkout/orders/${encodeURIComponent(params.paypalOrderId)}/capture`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'PayPal-Request-Id': `capture-${params.expectedReference}`,
        },
        body: '{}',
      }
    );
    orderData = (await capRes.json().catch(() => ({}))) as PayPalOrderPayload;
    if (!capRes.ok || !orderData.id) {
      return {
        verified: false,
        orderStatus: orderData.status || 'CAPTURE_FAILED',
        failureReason:
          orderData.details?.[0]?.description ||
          orderData.message ||
          `PayPal capture failed (HTTP ${capRes.status}).`,
      };
    }
  }

  const unit = orderData.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  const expectedCents = Math.round(Number(params.expectedAmountUsd) * 100);
  const capturedCents = Math.round(Number(capture?.amount?.value || 0) * 100);
  const referenceMatches =
    (!unit?.reference_id || unit.reference_id === params.expectedReference) &&
    (!unit?.custom_id || unit.custom_id === params.expectedReference);

  const verified =
    orderData.status === 'COMPLETED' &&
    capture?.status === 'COMPLETED' &&
    capture?.amount?.currency_code === 'USD' &&
    capturedCents >= expectedCents &&
    referenceMatches &&
    Boolean(capture?.id);

  return {
    verified,
    orderStatus: orderData.status || 'UNKNOWN',
    captureId: capture?.id,
    currency: capture?.amount?.currency_code,
    value: capture?.amount?.value,
    failureReason: verified
      ? undefined
      : `PayPal order status=${orderData.status}, capture=${capture?.status || 'none'}`,
    terminalFailure: capture?.status === 'DECLINED' || capture?.status === 'FAILED',
  };
}

export async function verifyPayPalWebhookSignature(params: {
  env: PaymentEnvLike;
  headers: {
    authAlgo: string;
    certUrl: string;
    transmissionId: string;
    transmissionSig: string;
    transmissionTime: string;
  };
  webhookEvent: unknown;
}): Promise<{ ok: boolean; error?: string }> {
  const tokenRes = await getPayPalAccessToken(params.env);
  if (!tokenRes.ok) {
    return { ok: false, error: tokenRes.error };
  }
  if (!tokenRes.webhookId) {
    return { ok: false, error: 'PAYPAL_WEBHOOK_ID is not configured on the server.' };
  }

  const { authAlgo, certUrl, transmissionId, transmissionSig, transmissionTime } = params.headers;
  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    return { ok: false, error: 'Missing required PayPal webhook signature headers.' };
  }

  const res = await fetch(`${tokenRes.baseUrl}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokenRes.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      auth_algo: authAlgo,
      cert_url: certUrl,
      transmission_id: transmissionId,
      transmission_sig: transmissionSig,
      transmission_time: transmissionTime,
      webhook_id: tokenRes.webhookId,
      webhook_event: params.webhookEvent,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    verification_status?: string;
    message?: string;
  };

  if (!res.ok || data.verification_status !== 'SUCCESS') {
    return {
      ok: false,
      error: data.message || `PayPal webhook verification returned ${data.verification_status || res.status}.`,
    };
  }

  return { ok: true };
}

export function formatPaymentMethodLabel(order: Pick<OrderRecord, 'channel' | 'mpesaPhone' | 'settlementCurrency' | 'settlementAmount'>): string {
  switch (order.channel) {
    case 'mpesa':
      return order.mpesaPhone ? `Mobile Money (${order.mpesaPhone})` : 'Mobile Money';
    case 'card':
      return 'Visa / Mastercard';
    case 'paypal':
      return order.settlementCurrency === 'USD' && order.settlementAmount
        ? `PayPal ($${order.settlementAmount} USD)`
        : 'PayPal Checkout';
    case 'google_pay':
      return 'Google Pay';
    case 'apple_pay':
      return 'Apple Pay';
  }
}
