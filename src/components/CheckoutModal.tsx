import { useState, type FormEvent } from 'react';
import { CreditCard, ShieldCheck, Smartphone, X, AlertTriangle, ExternalLink } from 'lucide-react';
import { api } from '../lib/api';
import type { GameEdition, GameProduct, OrderRecord } from '../types';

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
  const [channel, setChannel] = useState<'mpesa' | 'card'>('mpesa');
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);

  if (!open || !game || !edition) return null;

  async function handleCheckout(e: FormEvent) {
    e.preventDefault();
    if (!customerToken) {
      onRequireSignIn();
      return;
    }
    if (!game || !edition) return;

    setError(null);
    setLoading(true);
    try {
      const res = await api.initializePaystack(customerToken, {
        gameId: game.id,
        editionId: edition.id,
        channel,
        mpesaPhone: channel === 'mpesa' ? mpesaPhone : undefined,
      });

      setPendingRef(res.reference);
      setAuthUrl(res.authorizationUrl || null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not initialize Paystack checkout.'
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
      const res = await api.verifyPaystack(customerToken, pendingRef);
      if (res.verified) {
        onOrderVerified(res.order);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Payment has not been confirmed by Paystack yet.'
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
      <div className="w-full max-w-lg rounded-xl border border-zinc-800 bg-[#121216] p-6 shadow-2xl">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 id="checkout-modal-title" className="font-display text-xl font-semibold text-zinc-100">
              Verified Checkout
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              {game.title} · {edition.label} · Version {edition.version}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close checkout"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-5 flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-3">
          <div>
            <div className="text-xs text-zinc-400">Total Payable</div>
            <div className="font-mono text-lg font-semibold text-zinc-100 tabular-nums">
              KSh {edition.priceKsh.toLocaleString()}
            </div>
          </div>
          <div className="text-right text-xs text-zinc-400">
            <div>Platform: {edition.platform}</div>
            <div>{edition.fileSizeLabel}</div>
          </div>
        </div>

        {!paystackConfigured && (
          <div className="mb-5 flex items-start gap-3 rounded-lg border border-amber-800/60 bg-amber-950/30 p-3.5 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold text-amber-100">
                Paystack Gateway Not Yet Configured
              </p>
              <p className="mt-1 leading-relaxed text-amber-200/90">
                Server environment variable <code className="font-mono">PAYSTACK_SECRET_KEY</code> is
                currently unset. Checkout initialization logs the attempt and blocks download release
                because SAMCORP GAME STORE never simulates successful payments.
              </p>
            </div>
          </div>
        )}

        {!customerToken ? (
          <div className="space-y-4 rounded-lg border border-zinc-800 bg-zinc-950 p-4 text-center">
            <p className="text-sm text-zinc-300">
              Sign in or register a SAMCORP customer account to link this purchase to your Library.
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
          <div className="space-y-4 rounded-lg border border-zinc-800 bg-zinc-950 p-4">
            <div className="text-xs text-zinc-400">
              Paystack Reference:{' '}
              <span className="font-mono text-zinc-200">{pendingRef}</span>
            </div>
            <p className="text-sm text-zinc-300">
              Complete payment in the Paystack secure window, then click Verify Payment Status below
              to confirm settlement on our server and unlock your Library download.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                href={authUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
              >
                Open Paystack Payment
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={handleVerify}
                disabled={verifying}
                className="min-h-[44px] flex-1 rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
              >
                {verifying ? 'Verifying on Server...' : 'Verify Payment Status'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCheckout} className="space-y-4">
            <div>
              <div className="mb-2 text-xs font-medium text-zinc-300">
                Select Payment Method (Paystack Kenya & Global)
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setChannel('mpesa')}
                  className={`flex min-h-[48px] items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    channel === 'mpesa'
                      ? 'border-zinc-200 bg-zinc-900 text-zinc-100'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <Smartphone className="h-4 w-4 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Kenyan M-Pesa</div>
                    <div className="text-[11px] text-zinc-400">STK Push via Paystack</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setChannel('card')}
                  className={`flex min-h-[48px] items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                    channel === 'card'
                      ? 'border-zinc-200 bg-zinc-900 text-zinc-100'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  <CreditCard className="h-4 w-4 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Visa & Mastercard</div>
                    <div className="text-[11px] text-zinc-400">International 3DS Card</div>
                  </div>
                </button>
              </div>
            </div>

            {channel === 'mpesa' && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="mpesa-phone">
                  M-Pesa Mobile Number
                </label>
                <input
                  id="mpesa-phone"
                  type="tel"
                  required
                  value={mpesaPhone}
                  onChange={(e) => setMpesaPhone(e.target.value)}
                  placeholder="0712345678 or 254712345678"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-500 focus:outline-none"
                />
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
                Downloads remain locked until Paystack confirms payment on the server.
              </span>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] w-full rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
            >
              {loading
                ? 'Connecting to Paystack...'
                : `Initialize Paystack Payment — KSh ${edition.priceKsh.toLocaleString()}`}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
