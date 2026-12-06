import { useState, type FormEvent } from 'react';
import { CheckCircle2, LifeBuoy, Mail, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import type {
  CustomerUser,
  GameProduct,
  PaymentCapabilitiesResponse,
  SupportTicket,
} from '../types';

interface SupportViewProps {
  games: GameProduct[];
  customer: CustomerUser | null;
  customerToken: string | null;
  tickets: SupportTicket[];
  supportEmail: string | null;
  paymentCapabilities: PaymentCapabilitiesResponse | null;
  onOpenRefundPolicy: () => void;
  onTicketCreated: (ticket: SupportTicket) => void;
}

export function SupportView({
  games,
  customer,
  customerToken,
  tickets,
  supportEmail,
  paymentCapabilities,
  onOpenRefundPolicy,
  onTicketCreated,
}: SupportViewProps) {
  const [name, setName] = useState(customer?.fullName || '');
  const [email, setEmail] = useState(customer?.email || '');
  const [gameTitle, setGameTitle] = useState(games[0]?.title || 'APEX HORIZON');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const activeMethods = paymentCapabilities?.methods.filter((m) => m.enabled) || [];

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await api.submitSupportTicket(
        {
          name: name || customer?.fullName || '',
          email: email || customer?.email || '',
          gameTitle,
          subject,
          message,
        },
        customerToken
      );
      onTicketCreated(res.ticket);
      setSubject('');
      setMessage('');
      setSuccessMsg(`Support ticket ${res.ticket.id.slice(0, 8).toUpperCase()} submitted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit support ticket.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-20 sm:px-6">
      <div className="mb-8 border-b border-white/[0.08] pb-6">
        <div className="text-xs text-zinc-400">SAMCORP Interactive · Support Desk</div>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-white">
          Customer Support
        </h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          Get help with Windows Lite demos, verified card or PayPal settlements, or temporary
          download links.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="samcorp-surface-elevated rounded-2xl p-6 lg:col-span-7">
          <div className="mb-5 flex items-center gap-2.5">
            <LifeBuoy className="h-5 w-5 text-zinc-300" />
            <h2 className="font-display text-lg font-semibold text-white">Submit a Support Ticket</h2>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-900/70 bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="sup-name">
                  Your Name
                </label>
                <input
                  id="sup-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full rounded-lg border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="sup-email">
                  Email Address
                </label>
                <input
                  id="sup-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="player@example.com"
                  className="w-full rounded-lg border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="sup-game">
                  Game / Topic
                </label>
                <select
                  id="sup-game"
                  value={gameTitle}
                  onChange={(e) => setGameTitle(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-zinc-400 focus:outline-none"
                >
                  {games.map((g) => (
                    <option key={g.id} value={g.title}>
                      {g.title}
                    </option>
                  ))}
                  <option value="Billing & Payment Verification">
                    Billing &amp; Payment Verification
                  </option>
                  <option value="Account & Downloads">Account &amp; Downloads</option>
                </select>
              </div>

              <div>
                <label
                  className="mb-1.5 block text-xs font-medium text-zinc-300"
                  htmlFor="sup-subject"
                >
                  Subject
                </label>
                <input
                  id="sup-subject"
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. Payment reference inquiry"
                  className="w-full rounded-lg border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="sup-msg">
                Message Details
              </label>
              <textarea
                id="sup-msg"
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe your issue, edition (Windows Lite/Full), or order reference..."
                className="w-full rounded-lg border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-lg bg-zinc-100 px-6 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Support Ticket'}
            </button>
          </form>
        </div>

        <div className="space-y-6 lg:col-span-5">
          {supportEmail && (
            <div className="samcorp-surface rounded-2xl p-6 text-xs text-zinc-400">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Mail className="h-4 w-4 text-zinc-300" />
                <span>Direct Email Support</span>
              </div>
              <p className="mt-2 leading-relaxed">
                Prefer email? Contact SAMCORP Interactive Support directly at:
              </p>
              <a
                href={`mailto:${supportEmail}`}
                className="mt-2 inline-block break-all font-mono font-semibold text-white underline underline-offset-4 hover:text-zinc-300"
              >
                {supportEmail}
              </a>
            </div>
          )}

          <div className="samcorp-surface rounded-2xl p-6">
            <h2 className="font-display text-lg font-semibold text-white">Your Recent Tickets</h2>
            {!customerToken ? (
              <p className="mt-2 text-xs text-zinc-400">
                Sign in to view ticket history tied to your SAMCORP customer account.
              </p>
            ) : tickets.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-400">
                You have not submitted any support tickets yet.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {tickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl border border-white/[0.08] bg-zinc-950 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{t.subject}</span>
                      <span className="font-mono uppercase text-zinc-400">{t.status}</span>
                    </div>
                    <div className="mt-1 text-zinc-400">
                      {t.gameTitle} · {t.createdAt.slice(0, 10)}
                    </div>
                    <p className="mt-2 text-zinc-300">{t.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="samcorp-surface space-y-3 rounded-2xl p-6 text-xs text-zinc-400">
            <div className="flex items-center gap-2 text-base font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-zinc-300" />
              <h3 className="font-display">Download &amp; Payment Policy</h3>
            </div>
            <p className="leading-relaxed">
              Free Windows Lite demos never require payment or card details. Paid Full Editions
              unlock automatically after server-side confirmation via{' '}
              {activeMethods.length > 0
                ? activeMethods.map((m) => m.label).join(', ')
                : 'our supported checkout processors'}
              .
            </p>
            <p className="leading-relaxed">
              Temporary signed download links remain valid for 5 minutes. You can generate a fresh
              link anytime from your Customer Library.
            </p>
            <button
              type="button"
              onClick={onOpenRefundPolicy}
              className="font-medium text-zinc-200 underline underline-offset-4 hover:text-white"
            >
              Read Refund Policy
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
