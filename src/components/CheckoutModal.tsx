import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CreditCard,
  ExternalLink,
  Globe,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { toUsdAmount } from '../lib/currency';
import type {
  GameEdition,
  GameProduct,
  OrderRecord,
  PaymentCapabilitiesResponse,
  PaymentChannel,
  PaymentMethodCapability,
} from '../types';

interface CheckoutModalProps {
  open: boolean;
  game: GameProduct | null;
  edition: GameEdition | null;
  customerToken: string | null;
  paystackConfigured: boolean;
  onClose: () => void;
  onRequireSignIn: () => void;
  onOrderVerified: (order: OrderRecord) => void;
}

interface BrowserCapabilities {
  applePaySupported: boolean;
  googlePaySupported: boolean;
}

function detectBrowserCapabilities(): BrowserCapabilities {
  if (typeof window === 'undefined') {
    return { applePaySupported: false, googlePaySupported: false };
  }
  const win = window as unknown as {
    ApplePaySession?: { canMakePayments?: () => boolean };
  };
  let applePaySupported = false;
  try {
    applePaySupported =
      typeof win.ApplePaySession?.canMakePayments === 'function' &&
      Boolean(win.ApplePaySession.canMakePayments());
  } catch {
    applePaySupported = false;
  }

  const secureEnough =
    window.isSecureContext ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  const googlePaySupported = secureEnough && 'PaymentRequest' in window;

  return { applePaySupported, googlePaySupported };
}

function isMethodCompatibleWithBrowser(
  method: PaymentMethodCapability,
  browser: BrowserCapabilities
): boolean {
  if (!method.enabled) return false;
  switch (method.browserRequirement) {
    case 'any':
      return true;
    case 'payment-request-https':
      return browser.googlePaySupported;
    case 'apple-pay':
      return browser.applePaySupported;
  }
}

function renderMethodIcon(channel: PaymentChannel) {
  switch (channel) {
    case 'mpesa':
      return <Smartphone className="h-4 w-4 shrink-0" />;
    case 'card':
      return <CreditCard className="h-4 w-4 shrink-0" />;
    case 'paypal':
      return <Globe className="h-4 w-4 shrink-0" />;
    case 'google_pay':
    case 'apple_pay':
      return <Wallet className="h-4 w-4 shrink-0" />;
  }
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function CheckoutModal({
  open,
  game,
  edition,
  customerToken,
  paystackConfigured,
  onClose,
  onRequireSignIn,
  onOrderVerified,
}: CheckoutModalProps) {
  const [channel, setChannel] = useState<PaymentChannel>('card');
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [capabilities, setCapabilities] = useState<PaymentCapabilitiesResponse | null>(null);
  const [capabilitiesLoading, setCapabilitiesLoading] = useState(false);
  const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null);

  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [pendingChannel, setPendingChannel] = useState<PaymentChannel | null>(null);
  const [pendingUsdAmount, setPendingUsdAmount] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => makeIdempotencyKey());

  const browserCaps = useMemo(() => detectBrowserCapabilities(), [open]);

  useEffect(() => {
    if (!open || !game || !edition) return;
    let cancelled = false;
    setError(null);
    setPendingRef(null);
    setPendingChannel(null);
    setPendingUsdAmount(null);
    setAuthUrl(null);
    setIdempotencyKey(makeIdempotencyKey());
    setCapabilitiesLoading(true);
    setCapabilitiesError(null);

    api
      .getPaymentCapabilities()
      .then((res) => {
        if (!cancelled) {
          setCapabilities(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCapabilitiesError(
            err instanceof Error ? err.message : 'Unable to load payment processor capabilities.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCapabilitiesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, game?.id, edition?.id]);

  const visibleMethods = useMemo(() => {
    if (!capabilities) return [];
    return capabilities.methods.filter((m) => isMethodCompatibleWithBrowser(m, browserCaps));
  }, [capabilities, browserCaps]);

  useEffect(() => {
    if (visibleMethods.length > 0 && !visibleMethods.some((m) => m.id === channel)) {
      setChannel(visibleMethods[0].id);
    }
  }, [visibleMethods, channel]);

  if (!open || !game || !edition) return null;

  const selectedMethod = visibleMethods.find((m) => m.id === channel) || null;
  const usdRate = capabilities?.paypalKesPerUsd || 129;
  const displayUsdAmount = toUsdAmount(edition.priceKsh, usdRate).toFixed(2);
  const paypalUsdQuote = displayUsdAmount;

  const activeTestMode =
    selectedMethod?.id === 'paypal'
      ? capabilities?.paypalMode === 'sandbox'
      : capabilities?.paystackMode === 'test';

  function handleSelectChannel(next: PaymentChannel) {
    if (next !== channel) {
      setChannel(next);
      setError(null);
      setIdempotencyKey(makeIdempotencyKey());
    }
  }

  async function handleCheckout(e: FormEvent) {
    e.preventDefault();
    if (!customerToken) {
      onRequireSignIn();
      return;
    }
    if (!game || !edition || !selectedMethod) return;

    setError(null);
    setLoading(true);
    try {
      if (selectedMethod.id === 'paypal') {
        const res = await api.initializePayPal(customerToken, {
          gameId: game.id,
          editionId: edition.id,
          idempotencyKey,
        });
        setPendingRef(res.reference);
        setPendingChannel('paypal');
        setPendingUsdAmount(res.settlementAmount);
        setAuthUrl(res.approvalUrl);
      } else {
        const res = await api.initializePaystack(customerToken, {
          gameId: game.id,
          editionId: edition.id,
          channel: selectedMethod.id,
          mpesaPhone: selectedMethod.id === 'mpesa' ? mpesaPhone : undefined,
          idempotencyKey,
        });
        setPendingRef(res.reference);
        setPendingChannel(selectedMethod.id);
        setPendingUsdAmount(null);
        setAuthUrl(res.authorizationUrl || null);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not initialize verified checkout session.'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify() {
    if (!customerToken || !pendingRef) return;
    setVerifying(true);
    setError(null);
    try {
      const res =
        pendingChannel === 'paypal'
          ? await api.capturePayPal(customerToken, pendingRef)
          : await api.verifyPaystack(customerToken, pendingRef);
      if (res.verified) {
        onOrderVerified(res.order);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Payment has not been confirmed by the processor yet.'
      );
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
    >
      <div className="samcorp-surface-elevated w-full max-w-lg rounded-2xl p-6">
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <div className="text-[11px] font-medium text-zinc-400">SAMCORP GAME STORE</div>
            <h2
              id="checkout-modal-title"
              className="mt-0.5 font-display text-xl font-semibold text-white"
            >
              International Verified Checkout
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              {game.title} · {edition.label} · v{edition.version}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white"
            aria-label="Close checkout"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950 px-4 py-3.5">
          <div>
            <div className="text-xs text-zinc-400">Total Payable</div>
            <div className="font-mono text-lg font-semibold text-white tabular-nums">
              ${pendingUsdAmount || displayUsdAmount} USD
            </div>
          </div>
          <div className="text-right text-xs text-zinc-400">
            <div className="text-zinc-200">{edition.platform} Digital Edition</div>
            <div className="font-mono">{edition.fileSizeLabel}</div>
          </div>
        </div>

        {!customerToken ? (
          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-zinc-950 p-5 text-center">
            <p className="text-sm text-zinc-300">
              Sign in or register a SAMCORP customer account to link this license permanently to your
              Library.
            </p>
            <button
              type="button"
              onClick={onRequireSignIn}
              className="min-h-[44px] w-full rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white"
            >
              Sign In or Register to Continue
            </button>
          </div>
        ) : pendingRef && authUrl ? (
          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-zinc-950 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
              <span>
                Order Reference: <span className="font-mono text-zinc-100">{pendingRef}</span>
              </span>
              <span className="font-mono text-[11px] text-zinc-300">
                {pendingChannel === 'paypal' ? 'PayPal Orders v2' : 'Paystack Checkout'}
              </span>
            </div>
            <p className="text-sm leading-relaxed text-zinc-300">
              {pendingChannel === 'paypal'
                ? `Approve the $${pendingUsdAmount || paypalUsdQuote} USD payment in PayPal, then return here and click Capture & Verify Payment to unlock your Library download.`
                : 'Complete authorization in the Paystack secure window, then click Verify Payment Status below to confirm settlement on our server.'}
            </p>
            {error && (
              <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
                {error}
              </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                href={authUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-white/[0.14] bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-zinc-800"
              >
                {pendingChannel === 'paypal' ? 'Open PayPal Checkout' : 'Open Paystack Payment'}
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={handleVerify}
                disabled={verifying}
                className="min-h-[44px] flex-1 rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
              >
                {verifying
                  ? 'Verifying on Server...'
                  : pendingChannel === 'paypal'
                    ? 'Capture & Verify Payment'
                    : 'Verify Payment Status'}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingRef(null);
                setPendingChannel(null);
                setPendingUsdAmount(null);
                setAuthUrl(null);
                setError(null);
                setIdempotencyKey(makeIdempotencyKey());
              }}
              className="text-xs text-zinc-400 underline-offset-4 hover:text-zinc-200 hover:underline"
            >
              Choose a different payment method
            </button>
          </div>
        ) : capabilitiesLoading ? (
          <div className="space-y-3 rounded-xl border border-white/[0.08] bg-zinc-950 p-5">
            <div className="samcorp-skeleton h-4 w-48 rounded" />
            <div className="grid grid-cols-2 gap-2">
              <div className="samcorp-skeleton h-14 rounded-lg" />
              <div className="samcorp-skeleton h-14 rounded-lg" />
            </div>
            <p className="text-center text-xs text-zinc-400">
              Checking active merchant payment processors &amp; browser support...
            </p>
          </div>
        ) : visibleMethods.length === 0 ? (
          <div className="space-y-3 rounded-xl border border-amber-800/60 bg-amber-950/30 p-4 text-xs text-amber-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-semibold text-amber-100">No Approved Payment Methods Active</p>
                <p className="mt-1 leading-relaxed text-amber-200/90">
                  {capabilitiesError
                    ? capabilitiesError
                    : paystackConfigured
                      ? 'No enabled payment methods matched this device browser.'
                      : 'No payment processors are configured and approved on the server yet. SAMCORP GAME STORE never simulates successful payments.'}
                </p>
                {capabilities && capabilities.missingEnvVars.length > 0 && (
                  <p className="mt-2 font-mono text-[11px] text-amber-300">
                    Missing / disabled env vars: {capabilities.missingEnvVars.join(', ')}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCheckout} className="space-y-4">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">
                  Select Approved Payment Method
                </span>
                {activeTestMode && (
                  <span className="font-mono text-[10px] font-medium text-amber-300">
                    {selectedMethod?.id === 'paypal' ? 'PAYPAL SANDBOX' : 'PAYSTACK TEST MODE'}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {visibleMethods.map((method) => {
                  const selected = channel === method.id;
                  return (
                    <button
                      key={method.id}
                      type="button"
                      onClick={() => handleSelectChannel(method.id)}
                      className={`flex min-h-[54px] items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                        selected
                          ? 'border-zinc-200 bg-zinc-900 text-white'
                          : 'border-white/[0.08] bg-zinc-950 text-zinc-400 hover:border-white/[0.18] hover:text-zinc-200'
                      }`}
                    >
                      {renderMethodIcon(method.id)}
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{method.label}</div>
                        <div className="truncate text-[11px] text-zinc-400">{method.subtitle}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedMethod && (
              <div className="rounded-lg border border-white/[0.06] bg-zinc-950/70 px-3.5 py-2 text-[11px] text-zinc-400">
                Processor currency: <span className="font-mono text-zinc-200">{selectedMethod.chargeCurrency}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{selectedMethod.feeSummary}</span>
              </div>
            )}

            {selectedMethod?.id === 'mpesa' && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="mpesa-phone">
                  Mobile Number
                </label>
                <input
                  id="mpesa-phone"
                  type="tel"
                  required
                  value={mpesaPhone}
                  onChange={(e) => setMpesaPhone(e.target.value)}
                  placeholder="Phone number with country code"
                  className="w-full rounded-lg border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              </div>
            )}

            {selectedMethod?.id === 'paypal' && (
              <div className="rounded-lg border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 text-xs text-zinc-300">
                PayPal settles directly in USD:{' '}
                <span className="font-mono font-semibold text-white">${paypalUsdQuote} USD</span>.
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
                {error}
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <ShieldCheck className="h-4 w-4 shrink-0 text-zinc-300" />
              <span>
                Downloads remain locked until{' '}
                {selectedMethod?.processor === 'paypal' ? 'PayPal' : 'our payment gateway'} confirms
                settlement on the server.
              </span>
            </div>

            <button
              type="submit"
              disabled={loading || !selectedMethod}
              className="min-h-[44px] w-full rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
            >
              {loading
                ? `Connecting to ${selectedMethod?.processor === 'paypal' ? 'PayPal' : 'Checkout'}...`
                : selectedMethod?.id === 'paypal'
                  ? `Continue with PayPal — $${paypalUsdQuote} USD`
                  : `Pay with ${selectedMethod?.label || 'Checkout'} — $${displayUsdAmount} USD`}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
