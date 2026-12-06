import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Menu, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { api, type PortalData } from './lib/api';
import type {
  Announcement,
  CustomerUser,
  EditionKey,
  GameEdition,
  GameProduct,
  OrderRecord,
  PaymentCapabilitiesResponse,
  SupportTicket,
} from './types';
import { StorefrontView } from './components/StorefrontView';
import { AppStoreView } from './components/AppStoreView';
import { StoreSwitcher, type StoreMode } from './components/StoreSwitcher';
import { ProductDetailView } from './components/ProductDetailView';
import { LibraryView } from './components/LibraryView';
import { SupportView } from './components/SupportView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { CustomerAuthModal } from './components/CustomerAuthModal';
import { CheckoutModal } from './components/CheckoutModal';
import { CompanyPages, type CompanyPageSlug } from './components/CompanyPages';

type ActiveRoute = 'store' | 'apps' | 'product' | 'library' | 'support' | 'admin' | CompanyPageSlug;

const STORE_STORAGE_KEY = 'samcorp.activeStore';

function readExplicitStoreFromLocation(): StoreMode | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (path === '/apps' || path === '/app-store') return 'apps';
  if (path === '/games' || path === '/game-store') return 'games';
  const param = new URLSearchParams(window.location.search).get('store')?.toLowerCase();
  if (param === 'apps' || param === 'app-store') return 'apps';
  if (param === 'games' || param === 'game-store') return 'games';
  return null;
}

function readSavedStorePreference(): StoreMode {
  const explicit = readExplicitStoreFromLocation();
  if (explicit) return explicit;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(STORE_STORAGE_KEY);
      if (stored === 'apps' || stored === 'games') return stored;
    } catch {
      // Ignore storage access restrictions
    }
  }
  return 'games';
}

function readInitialRoute(initialStore: StoreMode): ActiveRoute {
  if (typeof window === 'undefined') return initialStore === 'apps' ? 'apps' : 'store';
  const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (path === '/apps' || path === '/app-store') return 'apps';
  if (path === '/games' || path === '/game-store') return 'store';
  if (path === '/library') return 'library';
  if (path === '/support') return 'support';
  if (path === '/admin') return 'admin';
  if (path === '/about') return 'about';
  if (path === '/contact') return 'contact';
  if (path === '/privacy') return 'privacy';
  if (path === '/terms') return 'terms';
  if (path === '/refunds') return 'refunds';
  return initialStore === 'apps' ? 'apps' : 'store';
}

function getPathForRoute(next: ActiveRoute): string {
  switch (next) {
    case 'store':
      return '/';
    case 'apps':
      return '/apps';
    case 'library':
      return '/library';
    case 'support':
      return '/support';
    case 'admin':
      return '/admin';
    case 'about':
    case 'contact':
    case 'privacy':
    case 'terms':
    case 'refunds':
      return `/${next}`;
    case 'product':
      return '/';
  }
}

const EMPTY_PORTAL: PortalData = {
  library: [],
  wishlist: [],
  orders: [],
  downloads: [],
  supportTickets: [],
};

const COMPANY_PAGES = new Set<string>(['about', 'contact', 'privacy', 'terms', 'refunds']);

export default function App() {
  const [activeStore, setActiveStore] = useState<StoreMode>(() => readSavedStorePreference());
  const [route, setRoute] = useState<ActiveRoute>(() =>
    readInitialRoute(readSavedStorePreference())
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const [games, setGames] = useState<GameProduct[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [paystackConfigured, setPaystackConfigured] = useState(false);
  const [supportEmail, setSupportEmail] = useState<string | null>(null);
  const [paymentCapabilities, setPaymentCapabilities] =
    useState<PaymentCapabilitiesResponse | null>(null);

  // Tokens held strictly in React state memory (never localStorage/sessionStorage)
  const [customerToken, setCustomerToken] = useState<string | null>(null);
  const [customer, setCustomer] = useState<CustomerUser | null>(null);
  const [portal, setPortal] = useState<PortalData>(EMPTY_PORTAL);
  const [portalLoading, setPortalLoading] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [checkoutTarget, setCheckoutTarget] = useState<{
    game: GameProduct;
    edition: GameEdition;
  } | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORE_STORAGE_KEY, activeStore);
    } catch {
      // Ignore storage write errors
    }
    document.title = activeStore === 'apps' ? 'SAMCORP APP STORE' : 'SAMCORP GAME STORE';
  }, [activeStore]);

  useEffect(() => {
    function handlePopState() {
      const nextStore = readSavedStorePreference();
      setActiveStore(nextStore);
      setRoute(readInitialRoute(nextStore));
      setMobileMenuOpen(false);
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const loadPublicData = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [healthRes, catalogRes, annRes, capsRes] = await Promise.all([
        api.getHealth(),
        api.getCatalog(),
        api.getAnnouncements(),
        api.getPaymentCapabilities().catch(() => null),
      ]);
      setPaystackConfigured(healthRes.paystackConfigured);
      setSupportEmail(healthRes.supportEmail || null);
      setGames(catalogRes.games);
      setAnnouncements(annRes.announcements);
      if (capsRes) setPaymentCapabilities(capsRes);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load store catalog from server.';
      setCatalogError(msg);
      showToast('error', msg);
    } finally {
      setCatalogLoading(false);
    }
  }, [showToast]);

  const loadCustomerPortal = useCallback(async (token: string) => {
    setPortalLoading(true);
    try {
      const data = await api.getPortal(token);
      setPortal(data);
    } catch {
      // Ignore transient portal load failure
    } finally {
      setPortalLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPublicData();
  }, [loadPublicData]);

  useEffect(() => {
    if (customerToken) {
      loadCustomerPortal(customerToken);
    } else {
      setPortal(EMPTY_PORTAL);
    }
  }, [customerToken, loadCustomerPortal]);

  const selectedGame = games.find((g) => g.id === selectedGameId) || games[0] || null;

  async function handleDownloadEdition(game: GameProduct, edition: GameEdition) {
    const key = `${game.id}:${edition.id}`;
    setDownloadingKey(key);
    try {
      const res = await api.requestDownloadToken(
        { gameId: game.id, editionId: edition.id },
        customerToken
      );

      // Trigger download through the temporary signed server link in the current frame
      const link = document.createElement('a');
      link.href = res.downloadUrl;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      showToast(
        'success',
        res.isDemoBuild && !res.hasUploadedBuild
          ? `Issued temporary 5-minute link for ${game.title} ${edition.label} demonstration package.`
          : `Issued temporary 5-minute signed download link for ${game.title} ${edition.label} v${res.version}.`
      );

      if (customerToken) {
        loadCustomerPortal(customerToken);
      }
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Unable to prepare download link.'
      );
    } finally {
      setDownloadingKey(null);
    }
  }

  async function handleDownloadFreeDemoByKey(game: GameProduct, editionId: EditionKey) {
    const edition = game.editions.find((e) => e.id === editionId);
    if (!edition) return;
    await handleDownloadEdition(game, edition);
  }

  async function handleSyncVersion(gameId: string, editionId: EditionKey) {
    if (!customerToken) return;
    try {
      await api.syncLibraryVersion(customerToken, gameId, editionId);
      await loadCustomerPortal(customerToken);
      showToast('success', 'Library build version synchronized.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Version sync failed.');
    }
  }

  async function handleVerifyOrder(order: OrderRecord) {
    if (!customerToken) return;
    try {
      const res =
        order.channel === 'paypal'
          ? await api.capturePayPal(customerToken, order.reference)
          : await api.verifyPaystack(customerToken, order.reference);
      if (res.verified) {
        await loadCustomerPortal(customerToken);
        showToast(
          'success',
          `${order.channel === 'paypal' ? 'PayPal' : 'Paystack'} payment verified and edition unlocked in your Library.`
        );
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Order verification pending.');
    }
  }

  async function handleToggleWishlist(game: GameProduct) {
    if (!customerToken) {
      showToast('error', 'Sign in to save games to your Wishlist.');
      setAuthModalOpen(true);
      return;
    }
    try {
      const res = await api.toggleWishlist(customerToken, game.id);
      setPortal((prev) => ({ ...prev, wishlist: res.wishlist }));
      showToast(
        'success',
        res.wishlisted
          ? `Saved ${game.title} to your Wishlist.`
          : `Removed ${game.title} from your Wishlist.`
      );
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Could not update Wishlist.'
      );
    }
  }

  async function handleRemoveFromWishlist(game: GameProduct) {
    if (!customerToken) return;
    try {
      const res = await api.removeFromWishlist(customerToken, game.id);
      setPortal((prev) => ({ ...prev, wishlist: res.wishlist }));
      showToast('success', `Removed ${game.title} from your Wishlist.`);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Could not remove game from Wishlist.'
      );
    }
  }

  function navigateTo(next: ActiveRoute, game?: GameProduct) {
    if (game) {
      setSelectedGameId(game.id);
      setActiveStore(game.storeChannel === 'apps' ? 'apps' : 'games');
    } else if (next === 'apps') {
      setActiveStore('apps');
    } else if (next === 'store') {
      setActiveStore('games');
    }
    setRoute(next);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined' && next !== 'product') {
      const targetPath = getPathForRoute(next);
      const currentSearch = window.location.search;
      const cleanedParams = new URLSearchParams(currentSearch);
      cleanedParams.delete('store');
      const nextSearch = cleanedParams.toString();
      const nextUrl = nextSearch ? `${targetPath}?${nextSearch}` : targetPath;
      if (window.location.pathname + window.location.search !== nextUrl) {
        window.history.pushState({ route: next }, '', nextUrl);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleSelectStore(store: StoreMode) {
    setActiveStore(store);
    try {
      window.localStorage.setItem(STORE_STORAGE_KEY, store);
    } catch {
      // Ignore storage write errors
    }
    navigateTo(store === 'apps' ? 'apps' : 'store');
  }

  const activeStoreRoute: ActiveRoute = activeStore === 'apps' ? 'apps' : 'store';
  const gameStoreItems = games.filter((g) => (g.storeChannel || 'games') === 'games');
  const appStoreItems = games.filter((g) => g.storeChannel === 'apps');

  return (
    <div className="flex min-h-screen flex-col bg-[#09090b] text-zinc-100">
      {/* Strict 3-Zone Top Bar Contract with Store Switcher */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#09090b]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:gap-6 sm:px-6">
          {/* Zone 1: Clickable Brand Store Switcher */}
          <StoreSwitcher activeStore={activeStore} onSelectStore={handleSelectStore} />

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden items-center gap-6 md:flex" aria-label="Primary navigation">
            {(
              [
                { id: activeStoreRoute, key: 'storefront', label: 'Store' },
                { id: 'library', key: 'library', label: 'Library' },
                { id: 'support', key: 'support', label: 'Support' },
                { id: 'about', key: 'about', label: 'About' },
                { id: 'admin', key: 'admin', label: 'Admin' },
              ] as const
            ).map((item) => {
              const isActive =
                (item.key === 'storefront' &&
                  (route === 'store' || route === 'apps' || route === 'product')) ||
                (item.key !== 'storefront' && route === item.id) ||
                (COMPANY_PAGES.has(route) && item.key === 'about');
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 underline-offset-8 hover:text-white ${
                    isActive ? 'text-white underline decoration-zinc-400' : 'text-zinc-400'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action + Mobile Menu Trigger */}
          <div className="flex items-center gap-2 shrink-0">
            {customer ? (
              <button
                type="button"
                onClick={() => {
                  setCustomerToken(null);
                  setCustomer(null);
                  showToast('success', 'Signed out of SAMCORP account.');
                }}
                className="min-h-[40px] max-w-[168px] truncate rounded-lg border border-white/[0.14] bg-[#141419] px-4 py-2 text-xs font-medium text-zinc-100 transition-colors hover:border-white/[0.26] hover:bg-zinc-900 whitespace-nowrap shrink-0"
                title={`Signed in as ${customer.fullName} — click to sign out`}
              >
                {customer.fullName}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="min-h-[40px] rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.1] text-zinc-300 md:hidden"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer Navigation */}
        {mobileMenuOpen && (
          <div className="border-t border-white/[0.08] bg-[#09090b] px-4 py-3 md:hidden">
            <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
              {(
                [
                  { id: 'store', label: 'Game Store' },
                  { id: 'apps', label: 'App Store' },
                  { id: 'library', label: 'My Library & Updates' },
                  { id: 'support', label: 'Customer Support' },
                  { id: 'about', label: 'About SAMCORP Interactive' },
                  { id: 'contact', label: 'Contact & Policies' },
                  { id: 'admin', label: 'Admin Console' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`min-h-[44px] rounded-lg px-3 py-2 text-left text-sm font-medium ${
                    route === item.id
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-400 hover:bg-zinc-900/50 hover:text-zinc-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>
        )}
      </header>

      {/* Transient Feedback Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="samcorp-surface-elevated fixed bottom-4 right-4 z-50 max-w-sm rounded-xl p-4"
        >
          <div className="flex items-start gap-2.5 text-xs">
            {toast.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            )}
            <p className="leading-relaxed text-zinc-200">{toast.text}</p>
          </div>
        </div>
      )}

      {/* Main Route Content with Smooth Fade + Slide Transitions */}
      <main className="flex-1">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={route === 'product' ? `product:${selectedGame?.id || ''}` : route}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            {route === 'store' && (
              <StorefrontView
                games={gameStoreItems}
                announcements={announcements}
                loading={catalogLoading}
                error={catalogError}
                paymentCapabilities={paymentCapabilities}
                wishlistedGameIds={new Set(portal.wishlist.map((w) => w.gameId))}
                onRetryLoad={loadPublicData}
                onSelectGame={(game) => navigateTo('product', game)}
                onDownloadFreeDemo={handleDownloadFreeDemoByKey}
                onToggleWishlist={handleToggleWishlist}
                onOpenLibrary={() => navigateTo('library')}
                onNavigateCompany={(slug) => navigateTo(slug)}
                downloadingKey={downloadingKey}
              />
            )}

            {route === 'apps' && (
              <AppStoreView
                apps={appStoreItems}
                loading={catalogLoading}
                error={catalogError}
                paymentCapabilities={paymentCapabilities}
                onRetryLoad={loadPublicData}
                onSelectApp={(app) => navigateTo('product', app)}
                onSwitchToGameStore={() => handleSelectStore('games')}
                onOpenLibrary={() => navigateTo('library')}
                onOpenSupport={() => navigateTo('support')}
                onNavigateCompany={(slug) => navigateTo(slug)}
              />
            )}

            {route === 'product' && selectedGame && (
              <ProductDetailView
                game={selectedGame}
                library={portal.library}
                paymentCapabilities={paymentCapabilities}
                isWishlisted={portal.wishlist.some((w) => w.gameId === selectedGame.id)}
                downloadingKey={downloadingKey}
                onBack={() =>
                  navigateTo(selectedGame.storeChannel === 'apps' ? 'apps' : 'store')
                }
                onDownloadEdition={handleDownloadEdition}
                onBuyEdition={(game, edition) => setCheckoutTarget({ game, edition })}
                onToggleWishlist={handleToggleWishlist}
              />
            )}

            {route === 'library' && (
              <LibraryView
                customerToken={customerToken}
                customerName={customer?.fullName || null}
                games={games}
                portal={portal}
                loading={portalLoading}
                downloadingKey={downloadingKey}
                onOpenAuth={() => setAuthModalOpen(true)}
                onBrowseStore={() => navigateTo(activeStoreRoute)}
                onDownloadEdition={handleDownloadEdition}
                onSyncVersion={handleSyncVersion}
                onVerifyOrder={handleVerifyOrder}
                onSelectGame={(game) => navigateTo('product', game)}
                onRemoveFromWishlist={handleRemoveFromWishlist}
              />
            )}

            {route === 'support' && (
              <SupportView
                games={games}
                customer={customer}
                customerToken={customerToken}
                tickets={portal.supportTickets}
                supportEmail={supportEmail}
                paymentCapabilities={paymentCapabilities}
                onOpenRefundPolicy={() => navigateTo('refunds')}
                onTicketCreated={(ticket: SupportTicket) =>
                  setPortal((prev) => ({
                    ...prev,
                    supportTickets: [ticket, ...prev.supportTickets],
                  }))
                }
              />
            )}

            {COMPANY_PAGES.has(route) && (
              <CompanyPages
                page={route as CompanyPageSlug}
                supportEmail={supportEmail}
                paymentCapabilities={paymentCapabilities}
                onNavigatePage={(p) => navigateTo(p)}
                onNavigateSupport={() => navigateTo('support')}
                onNavigateStore={() => navigateTo(activeStoreRoute)}
              />
            )}

            {route === 'admin' && (
              <AdminDashboardView
                adminToken={adminToken}
                activeStore={activeStore}
                onAdminAuthenticated={(token) => setAdminToken(token)}
                onAdminLogout={() => setAdminToken(null)}
                onCatalogMutated={loadPublicData}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* International Multi-Column Architectural Footer */}
      <footer className="border-t border-white/[0.08] bg-[#09090b] py-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
            <div className="space-y-2 md:col-span-5">
              <div className="font-display text-sm font-bold tracking-[0.08em] text-white">
                {activeStore === 'apps' ? 'SAMCORP APP STORE' : 'SAMCORP GAME STORE'}
              </div>
              <p className="max-w-sm text-xs leading-relaxed text-zinc-400">
                Official international digital storefront of SAMCORP Interactive. Transparent USD
                pricing, server-verified checkout, and private encrypted build delivery.
              </p>
              {supportEmail && (
                <div className="pt-1 text-xs text-zinc-400">
                  Support:{' '}
                  <a
                    href={`mailto:${supportEmail}`}
                    className="font-mono text-zinc-200 underline underline-offset-4 hover:text-white"
                  >
                    {supportEmail}
                  </a>
                </div>
              )}
            </div>

            <div className="space-y-2.5 text-xs md:col-span-2">
              <div className="font-semibold text-zinc-200">Storefronts</div>
              <div className="flex flex-col items-start gap-2 text-zinc-400">
                <button type="button" onClick={() => handleSelectStore('games')} className="hover:text-white">
                  Game Store
                </button>
                <button type="button" onClick={() => handleSelectStore('apps')} className="hover:text-white">
                  App Store
                </button>
                <button type="button" onClick={() => navigateTo('library')} className="hover:text-white">
                  My Library
                </button>
                <button type="button" onClick={() => navigateTo('support')} className="hover:text-white">
                  Support Desk
                </button>
                <button type="button" onClick={() => navigateTo('admin')} className="hover:text-white">
                  Admin Console
                </button>
              </div>
            </div>

            <div className="space-y-2.5 text-xs md:col-span-2">
              <div className="font-semibold text-zinc-200">Company</div>
              <div className="flex flex-col items-start gap-2 text-zinc-400">
                <button type="button" onClick={() => navigateTo('about')} className="hover:text-white">
                  About Us
                </button>
                <button type="button" onClick={() => navigateTo('contact')} className="hover:text-white">
                  Contact
                </button>
              </div>
            </div>

            <div className="space-y-2.5 text-xs md:col-span-3">
              <div className="font-semibold text-zinc-200">Legal &amp; Billing Policies</div>
              <div className="flex flex-col items-start gap-2 text-zinc-400">
                <button type="button" onClick={() => navigateTo('privacy')} className="hover:text-white">
                  Privacy Policy
                </button>
                <button type="button" onClick={() => navigateTo('terms')} className="hover:text-white">
                  Terms of Service
                </button>
                <button type="button" onClick={() => navigateTo('refunds')} className="hover:text-white">
                  Refund Policy
                </button>
              </div>
            </div>
          </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-white/[0.06] pt-6 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
            <div>SAMCORP Interactive · Global Digital PC &amp; Mobile Distribution</div>
            <div className="font-mono text-[11px] text-zinc-500">
              Verified Checkout · Signed 5-Minute Delivery
            </div>
          </div>
        </div>
      </footer>

      <CustomerAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token, user) => {
          setCustomerToken(token);
          setCustomer(user);
          showToast('success', `Welcome, ${user.fullName}.`);
        }}
      />

      <CheckoutModal
        open={Boolean(checkoutTarget)}
        game={checkoutTarget?.game || null}
        edition={checkoutTarget?.edition || null}
        customerToken={customerToken}
        paystackConfigured={paystackConfigured}
        onClose={() => setCheckoutTarget(null)}
        onRequireSignIn={() => {
          setCheckoutTarget(null);
          setAuthModalOpen(true);
        }}
        onOrderVerified={() => {
          if (customerToken) loadCustomerPortal(customerToken);
          showToast('success', 'Payment verified on server! Edition added to your Library.');
        }}
      />
    </div>
  );
}
