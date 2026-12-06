import {
  ArrowLeft,
  Building2,
  CreditCard,
  Download,
  FileText,
  LifeBuoy,
  Lock,
  Mail,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type { PaymentCapabilitiesResponse } from '../types';

export type CompanyPageSlug = 'about' | 'contact' | 'privacy' | 'terms' | 'refunds';

interface CompanyPagesProps {
  page: CompanyPageSlug;
  supportEmail: string | null;
  paymentCapabilities: PaymentCapabilitiesResponse | null;
  onNavigatePage: (page: CompanyPageSlug) => void;
  onNavigateSupport: () => void;
  onNavigateStore: () => void;
}

const POLICY_NAV: Array<{ id: CompanyPageSlug; label: string }> = [
  { id: 'about', label: 'About SAMCORP Interactive' },
  { id: 'contact', label: 'Contact & Store Info' },
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms of Service' },
  { id: 'refunds', label: 'Refund Policy' },
];

export function CompanyPages({
  page,
  supportEmail,
  paymentCapabilities,
  onNavigatePage,
  onNavigateSupport,
  onNavigateStore,
}: CompanyPagesProps) {
  const activeMethods = paymentCapabilities?.methods.filter((m) => m.enabled) || [];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-20 sm:px-6">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
        <button
          type="button"
          onClick={onNavigateStore}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/[0.1] bg-[#111115] px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/[0.2] hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Storefront
        </button>

        <nav
          aria-label="Company and legal pages"
          className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.08] bg-[#111115] p-1"
        >
          {POLICY_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigatePage(item.id)}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                page === item.id
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>

      {page === 'about' && (
        <div className="space-y-10">
          <header className="max-w-3xl space-y-4">
            <div className="text-xs font-medium text-zinc-400">
              SAMCORP Interactive · Official Digital Storefront
            </div>
            <h1
              className="font-display text-3xl font-bold tracking-tight text-white sm:text-5xl"
              style={{ textWrap: 'balance' }}
            >
              Direct-from-studio digital distribution built on verified delivery.
            </h1>
            <p className="text-base leading-relaxed text-zinc-300">
              SAMCORP GAME STORE is the official digital PC and mobile storefront operated by{' '}
              <span className="font-medium text-white">SAMCORP Interactive</span>. We publish
              first-party titles led by <span className="font-medium text-white">APEX HORIZON</span>{' '}
              alongside selected partner releases, pairing free playable Windows Lite demos with
              server-verified full-edition licensing in USD.
            </p>
          </header>

          <section className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <article className="samcorp-surface rounded-2xl p-6">
              <Building2 className="h-5 w-5 text-zinc-300" />
              <h2 className="mt-4 font-display text-lg font-semibold text-white">
                Studio &amp; Publisher Identity
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                Operated by SAMCORP Interactive as an independent digital game publisher and
                storefront. Catalog editions are priced clearly in US Dollars (USD) with
                transparent edition tiers and hardware requirements.
              </p>
            </article>

            <article className="samcorp-surface rounded-2xl p-6">
              <CreditCard className="h-5 w-5 text-zinc-300" />
              <h2 className="mt-4 font-display text-lg font-semibold text-white">
                Server-Verified Settlement
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                Paid editions unlock strictly after official payment processor verification via
                supported international cards, PayPal Checkout, and compatible digital wallets.
                Every transaction reference and order record is persisted server-side.
              </p>
            </article>

            <article className="samcorp-surface rounded-2xl p-6">
              <Lock className="h-5 w-5 text-zinc-300" />
              <h2 className="mt-4 font-display text-lg font-semibold text-white">
                Private Build Architecture
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                Full Windows (.zip) and upcoming Android (.apk) archives remain outside public web
                assets inside private encrypted cloud storage and unlock for verified accounts via
                short-lived 5-minute signed download URLs.
              </p>
            </article>
          </section>

          <section className="samcorp-surface-elevated rounded-2xl p-6 sm:p-8">
            <h2 className="font-display text-xl font-semibold text-white">
              How Customers Receive Game Downloads
            </h2>
            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-4">
              {[
                {
                  step: '01',
                  title: 'Test Hardware First',
                  body: 'Download free Windows Lite demos directly without creating an order or submitting card details.',
                },
                {
                  step: '02',
                  title: 'Complete Verified Checkout',
                  body: 'Purchase Full Editions through verified international card, PayPal, or enabled digital wallet checkout.',
                },
                {
                  step: '03',
                  title: 'Instant Library Grant',
                  body: 'Once server verification or webhook settlement succeeds, the edition attaches permanently to your customer Library.',
                },
                {
                  step: '04',
                  title: 'Signed 5-Minute Links',
                  body: 'Request fresh temporary signed download URLs anytime from your Library or the game detail page.',
                },
              ].map((item) => (
                <div key={item.step} className="space-y-2 border-t border-white/[0.08] pt-4">
                  <div className="font-mono text-xs font-semibold text-zinc-500">{item.step}</div>
                  <h3 className="font-display text-sm font-semibold text-white">{item.title}</h3>
                  <p className="text-xs leading-relaxed text-zinc-400">{item.body}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {page === 'contact' && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div className="text-xs font-medium text-zinc-400">
              SAMCORP Interactive · Customer Assistance
            </div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Contact SAMCORP Interactive
            </h1>
            <p className="text-sm leading-relaxed text-zinc-300">
              Need assistance with a card transaction reference, a PayPal order capture, or a
              temporary game download link? Use our verified Support Ticket portal or configured
              direct support channel below.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="samcorp-surface rounded-2xl p-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <LifeBuoy className="h-4 w-4 text-zinc-300" />
                  <span>Support Ticket Portal</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  Submit billing references, download inquiries, or bug reports directly to our
                  review queue and track status updates inside your account.
                </p>
                <button
                  type="button"
                  onClick={onNavigateSupport}
                  className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
                >
                  Open Support Ticket Form
                </button>
              </div>

              <div className="samcorp-surface rounded-2xl p-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Mail className="h-4 w-4 text-zinc-300" />
                  <span>Direct Support Email</span>
                </div>
                {supportEmail ? (
                  <>
                    <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                      Reach our support desk directly by email for order verification or build
                      assistance:
                    </p>
                    <a
                      href={`mailto:${supportEmail}`}
                      className="mt-3 inline-block break-all font-mono text-xs font-semibold text-white underline underline-offset-4 hover:text-zinc-300"
                    >
                      {supportEmail}
                    </a>
                  </>
                ) : (
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    Direct email contact is currently managed through the built-in Support Ticket
                    portal so every inquiry links reliably to our store database.
                  </p>
                )}
              </div>
            </div>
          </div>

          <aside className="space-y-4 lg:col-span-5">
            <div className="samcorp-surface-elevated rounded-2xl p-6">
              <h2 className="font-display text-base font-semibold text-white">
                Storefront &amp; Currency Details
              </h2>
              <dl className="mt-4 space-y-3 text-xs">
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-400">Company</dt>
                  <dd className="font-medium text-zinc-100">SAMCORP Interactive</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-400">Distribution Scope</dt>
                  <dd className="font-medium text-zinc-100">Global Digital Storefront</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-white/[0.06] pb-2.5">
                  <dt className="text-zinc-400">Storefront Pricing</dt>
                  <dd className="font-mono text-zinc-100">USD (US Dollar)</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-zinc-400">Active Processors</dt>
                  <dd className="text-right font-medium text-zinc-100">
                    {activeMethods.length > 0
                      ? activeMethods.map((m) => m.label).join(', ')
                      : 'Configuration pending'}
                  </dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      )}

      {page === 'privacy' && (
        <article className="samcorp-surface mx-auto max-w-4xl space-y-6 rounded-2xl p-6 sm:p-10">
          <header className="border-b border-white/[0.08] pb-5">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <ShieldCheck className="h-4 w-4 text-zinc-300" />
              <span>SAMCORP Interactive · Privacy Policy</span>
            </div>
            <h1 className="mt-2 font-display text-3xl font-bold text-white">Privacy Policy</h1>
            <p className="mt-2 text-xs text-zinc-400">
              Effective for SAMCORP GAME STORE digital customer accounts, orders, and downloads.
            </p>
          </header>

          <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
            <h2 className="font-display text-base font-semibold text-white">
              1. Account &amp; Order Information We Collect
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              When you register a SAMCORP customer account or submit a support inquiry, we store your
              name, email address, optional contact phone number, salted password hash, order
              references, verified Library licenses, and download audit entries so you can access
              purchased builds and updates across sessions.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
            <h2 className="font-display text-base font-semibold text-white">
              2. Payment Data Handling
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              SAMCORP GAME STORE never collects, inspects, or stores full credit card numbers, CVV
              codes, or external wallet passwords. All payment authorization occurs directly inside
              verified third-party hosted checkout environments. Our servers store only processor
              order references, settlement currencies, amounts, and verification statuses.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-zinc-300">
            <h2 className="font-display text-base font-semibold text-white">
              3. Sessions &amp; Storage Security
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Customer session tokens are signed server-side and held strictly in application memory
              during your active visit. Game installation archives stored in private encrypted cloud
              storage are issued only via expiring 5-minute signed download URLs after verifying demo
              eligibility or confirmed paid ownership.
            </p>
          </section>
        </article>
      )}

      {page === 'terms' && (
        <article className="samcorp-surface mx-auto max-w-4xl space-y-6 rounded-2xl p-6 sm:p-10">
          <header className="border-b border-white/[0.08] pb-5">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <FileText className="h-4 w-4 text-zinc-300" />
              <span>SAMCORP Interactive · Terms of Service</span>
            </div>
            <h1 className="mt-2 font-display text-3xl font-bold text-white">Terms of Service</h1>
            <p className="mt-2 text-xs text-zinc-400">
              Governing digital software licenses and purchases made on SAMCORP GAME STORE.
            </p>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-base font-semibold text-white">
              1. Digital License Grant
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Purchasing a Full Edition on SAMCORP GAME STORE grants the registered account holder a
              personal, non-exclusive, non-transferable license to download and run that platform
              edition and its corresponding patch updates on personal hardware.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-semibold text-white">
              2. Pricing, Settlement &amp; Verification
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Storefront editions are priced in US Dollars (USD). Exact total amounts are displayed
              transparently prior to checkout authorization. Licenses unlock exclusively after our
              backend verifies confirmed settlement from our active payment processors.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-semibold text-white">
              3. Temporary Signed Download Links
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Each download request generates a single-purpose signed link valid for 5 minutes.
              Links must not be redistributed or scraped automatically. Registered owners may
              generate fresh download links anytime from their Customer Library.
            </p>
          </section>
        </article>
      )}

      {page === 'refunds' && (
        <article className="samcorp-surface mx-auto max-w-4xl space-y-6 rounded-2xl p-6 sm:p-10">
          <header className="border-b border-white/[0.08] pb-5">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <RotateCcw className="h-4 w-4 text-zinc-300" />
              <span>SAMCORP Interactive · Digital Refund Policy</span>
            </div>
            <h1 className="mt-2 font-display text-3xl font-bold text-white">Refund Policy</h1>
            <p className="mt-2 text-xs text-zinc-400">
              Clear guidelines for digital editions, free demos, and payment disputes.
            </p>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-base font-semibold text-white">
              1. Try Free Demos Before Purchasing
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Where a free Windows Lite demonstration edition is listed (such as APEX HORIZON
              Windows Lite), we encourage verifying system performance and hardware compatibility on
              your PC before purchasing a paid Full Edition.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-semibold text-white">
              2. Eligible Refund Cases
            </h2>
            <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-400">
              <li>
                Duplicate charges resulting from multiple settlement confirmations for the same
                order or edition.
              </li>
              <li>
                Confirmed payment settlement where the licensed edition cannot be downloaded or
                fails integrity verification due to a defect on our distribution servers.
              </li>
              <li>
                Unfulfilled purchases requested prior to downloading the licensed full archive,
                reviewed within 14 days of settlement date.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-semibold text-white">
              3. How to Request a Review
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Open a Support Ticket referencing your order ID (visible under Purchase History in
              your Library) or contact our configured support email. Verified refunds are returned
              through the original settlement processor.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onNavigateSupport}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/[0.12] bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Submit Order / Refund Inquiry
              </button>
            </div>
          </section>
        </article>
      )}
    </div>
  );
}
