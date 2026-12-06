import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Code2,
  FolderCog,
  Gamepad2,
  Headphones,
  Layers,
  Lock,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AppCategory,
  CatalogCategory,
  GameProduct,
  PaymentCapabilitiesResponse,
} from '../types';
import { formatUsdPrice } from '../lib/currency';
import { GameCover } from './GameCover';

type PlatformFilter = 'All' | 'Windows' | 'Android';

const APP_CATEGORIES: Array<'All' | AppCategory> = [
  'All',
  'Productivity',
  'Utilities',
  'Developer Tools',
  'Media & Audio',
  'System Security',
];

const PLATFORM_FILTERS: Array<{ id: PlatformFilter; label: string }> = [
  { id: 'All', label: 'All Platforms' },
  { id: 'Windows', label: 'Windows' },
  { id: 'Android', label: 'Android' },
];

interface AppStoreViewProps {
  apps: GameProduct[];
  loading: boolean;
  error: string | null;
  paymentCapabilities: PaymentCapabilitiesResponse | null;
  onRetryLoad: () => void;
  onSelectApp: (app: GameProduct) => void;
  onSwitchToGameStore: () => void;
  onOpenLibrary: () => void;
  onOpenSupport: () => void;
  onNavigateCompany: (slug: 'about' | 'contact' | 'privacy' | 'terms' | 'refunds') => void;
}

function renderCategoryArt(category: CatalogCategory) {
  switch (category) {
    case 'Productivity':
      return <Layers className="h-6 w-6 text-zinc-200" aria-hidden="true" />;
    case 'Utilities':
      return <SlidersHorizontal className="h-6 w-6 text-zinc-200" aria-hidden="true" />;
    case 'Developer Tools':
      return <Code2 className="h-6 w-6 text-zinc-200" aria-hidden="true" />;
    case 'Media & Audio':
      return <Headphones className="h-6 w-6 text-zinc-200" aria-hidden="true" />;
    case 'System Security':
      return <FolderCog className="h-6 w-6 text-zinc-200" aria-hidden="true" />;
    default:
      return <Gamepad2 className="h-6 w-6 text-zinc-200" aria-hidden="true" />;
  }
}

function deriveAppPlatforms(app: GameProduct): Array<'Windows' | 'Android'> {
  const available = app.editions.filter((ed) => ed.availability === 'available');
  if (available.length > 0) {
    const platforms: Array<'Windows' | 'Android'> = [];
    if (available.some((ed) => ed.platform === 'Windows')) platforms.push('Windows');
    if (available.some((ed) => ed.platform === 'Android')) platforms.push('Android');
    return platforms;
  }

  const hint = `${app.subtitle} ${app.features.join(' ')}`.toLowerCase();
  const mentionsWin = hint.includes('windows') || hint.includes('.zip');
  const mentionsAndroid = hint.includes('android') || hint.includes('.apk');
  if (mentionsWin && !mentionsAndroid) return ['Windows'];
  if (mentionsAndroid && !mentionsWin) return ['Android'];
  return ['Windows', 'Android'];
}

function getPackageFormatLabel(platforms: Array<'Windows' | 'Android'>): string {
  if (platforms.includes('Windows') && platforms.includes('Android')) {
    return 'Windows .zip · Android .apk';
  }
  if (platforms.includes('Windows')) {
    return 'Windows .zip Archive';
  }
  return 'Android .apk Package';
}

export function AppStoreView({
  apps,
  loading,
  error,
  paymentCapabilities,
  onRetryLoad,
  onSelectApp,
  onSwitchToGameStore,
  onOpenLibrary,
  onOpenSupport,
  onNavigateCompany,
}: AppStoreViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | AppCategory>('All');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('All');

  const exchangeRate = paymentCapabilities?.paypalKesPerUsd || 129;
  const activeMethods = paymentCapabilities?.methods.filter((m) => m.enabled) || [];

  const publishedAppsCount = useMemo(
    () => apps.filter((app) => app.editions.some((ed) => ed.availability === 'available')).length,
    [apps]
  );

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return apps.filter((app) => {
      if (selectedCategory !== 'All' && app.category !== selectedCategory) return false;
      const platforms = deriveAppPlatforms(app);
      if (platformFilter !== 'All' && !platforms.includes(platformFilter)) return false;
      if (!q) return true;
      return (
        app.title.toLowerCase().includes(q) ||
        app.subtitle.toLowerCase().includes(q) ||
        app.developer.toLowerCase().includes(q) ||
        app.category.toLowerCase().includes(q) ||
        app.shortDescription.toLowerCase().includes(q) ||
        platforms.some((p) => p.toLowerCase().includes(q)) ||
        getPackageFormatLabel(platforms).toLowerCase().includes(q)
      );
    });
  }, [apps, searchQuery, selectedCategory, platformFilter]);

  function resetFilters() {
    setSearchQuery('');
    setSelectedCategory('All');
    setPlatformFilter('All');
  }

  return (
    <div className="space-y-12 pb-20">
      {/* Sub-Navigation & Search Toolbar matching SAMCORP Storefront rhythm */}
      <div className="border-b border-white/[0.06] bg-[#101014]">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 lg:pb-0">
            {APP_CATEGORIES.map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 font-semibold'
                      : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search app store..."
                aria-label="Search SAMCORP App Store"
                className="h-9 w-full rounded-md border border-white/[0.12] bg-[#09090b] pl-8 pr-3 text-xs text-white placeholder-zinc-500 transition-colors focus:border-zinc-300 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-md border border-white/[0.1] bg-[#09090b] p-0.5 shrink-0">
              {PLATFORM_FILTERS.map((plat) => {
                const active = platformFilter === plat.id;
                return (
                  <button
                    key={plat.id}
                    type="button"
                    onClick={() => setPlatformFilter(plat.id)}
                    className={`min-h-[32px] rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-zinc-100 text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {plat.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* App Store Landing Hero */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" aria-labelledby="appstore-hero-title">
        <div className="samcorp-surface-elevated overflow-hidden rounded-2xl p-6 sm:p-10">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span>SAMCORP Interactive</span>
                <span aria-hidden="true">·</span>
                <span>SAMCORP APP STORE</span>
                <span aria-hidden="true">·</span>
                <span>Android &amp; Windows Distribution</span>
              </div>

              <h1
                id="appstore-hero-title"
                className="max-w-2xl font-display text-3xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-4xl"
              >
                Android &amp; Windows Applications Platform
              </h1>

              <p className="max-w-2xl text-sm leading-relaxed text-zinc-300 sm:text-base">
                {publishedAppsCount > 0 ? (
                  <>
                    Browse verified Android (<span className="font-mono text-zinc-200">.apk</span>)
                    and Windows (<span className="font-mono text-zinc-200">.zip</span>) software
                    releases distributed with SAMCORP customer accounts, verified USD checkout, and
                    encrypted private build delivery.
                  </>
                ) : (
                  <>
                    The SAMCORP App Store directory is being prepared for upcoming Android (
                    <span className="font-mono text-zinc-200">.apk</span>) and Windows (
                    <span className="font-mono text-zinc-200">.zip</span>) software releases. No
                    standalone applications are published yet—existing SAMCORP customer accounts,
                    Library access, verified USD checkout, and encrypted build delivery are ready
                    for launch.
                  </>
                )}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onSwitchToGameStore}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-zinc-100 px-5 py-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap shrink-0"
                >
                  Browse Game Store
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenSupport}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/[0.14] bg-[#0b0b0f] px-5 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.28] hover:text-white whitespace-nowrap shrink-0"
                >
                  Contact Support Desk
                </button>
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/[0.1] bg-transparent px-4 py-2.5 text-xs font-medium text-zinc-400 transition-colors hover:border-white/[0.2] hover:text-zinc-100 whitespace-nowrap shrink-0"
                >
                  My Library
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#0b0b0f] p-5 lg:col-span-4">
              <div className="text-xs font-semibold text-zinc-200">Platform Status</div>
              <div className="space-y-3 text-xs text-zinc-400">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
                  <span>Published Apps</span>
                  <span className="font-mono font-semibold text-white tabular-nums">
                    {publishedAppsCount}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
                  <span>
                    {publishedAppsCount > 0 ? 'Catalog Listings' : 'Planned Directory Slots'}
                  </span>
                  <span className="font-mono font-semibold text-white tabular-nums">
                    {apps.length}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
                  <span>Target Formats</span>
                  <span className="font-mono text-zinc-200">.apk / .zip</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Checkout &amp; Auth</span>
                  <span className="text-zinc-200">Shared SAMCORP Account</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Application Directory Cards */}
      <section className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6" aria-labelledby="app-directory-title">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2
              id="app-directory-title"
              className="font-display text-xl font-semibold tracking-tight text-white sm:text-2xl"
            >
              {publishedAppsCount > 0
                ? 'Application Directory'
                : 'Upcoming Application Directory'}
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              {publishedAppsCount > 0
                ? 'Verified Android and Windows software releases alongside upcoming catalog tracks.'
                : 'Planned Android and Windows release tracks. Download links become active only after an application build is verified and published.'}
            </p>
          </div>
          <div className="text-xs text-zinc-400 tabular-nums">
            Showing <span className="font-mono text-zinc-200">{filteredApps.length}</span> of{' '}
            <span className="font-mono text-zinc-200">{apps.length}</span> tracks
          </div>
        </div>

        {loading && apps.length === 0 ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="samcorp-surface h-72 rounded-xl p-5">
                <div className="samcorp-skeleton aspect-[16/9] w-full rounded-lg" />
                <div className="samcorp-skeleton mt-4 h-4 w-2/3 rounded" />
                <div className="samcorp-skeleton mt-2 h-3 w-full rounded" />
              </div>
            ))}
          </div>
        ) : error && apps.length === 0 ? (
          <div className="samcorp-surface rounded-2xl p-8 text-center">
            <AlertCircle className="mx-auto h-6 w-6 text-amber-400" aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-semibold text-white">
              Unable to load App Store catalog
            </h3>
            <p className="mt-1 text-xs text-zinc-400">{error}</p>
            <button
              type="button"
              onClick={onRetryLoad}
              className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Load
            </button>
          </div>
        ) : filteredApps.length === 0 ? (
          <div className="samcorp-surface rounded-2xl p-10 text-center">
            <h3 className="font-display text-base font-semibold text-white">
              No matching application tracks
            </h3>
            <p className="mt-1.5 text-xs text-zinc-400">
              Try clearing your search or switching category and platform filters.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-5 min-h-[40px] rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filteredApps.map((app) => {
              const platforms = deriveAppPlatforms(app);
              const packageFormat = getPackageFormatLabel(platforms);
              const availableEditions = app.editions.filter((ed) => ed.availability === 'available');
              const isPublished = availableEditions.length > 0;
              const paidEditions = availableEditions.filter((ed) => ed.priceKsh > 0);
              const hasFreeEdition = availableEditions.some((ed) => ed.priceKsh === 0);
              const lowestPaidPrice =
                paidEditions.length > 0
                  ? Math.min(...paidEditions.map((ed) => ed.priceKsh))
                  : null;
              const hasCustomArt =
                Boolean(app.coverImage) && !app.coverImage.startsWith('svg:');

              return (
                <article
                  key={app.id}
                  className="samcorp-surface flex flex-col justify-between rounded-xl p-5 transition-colors hover:border-white/[0.16]"
                >
                  <div className="space-y-4">
                    {hasCustomArt ? (
                      <div className="aspect-[16/9] overflow-hidden rounded-lg border border-white/[0.06] bg-zinc-950">
                        <GameCover
                          src={app.coverImage}
                          gameId={app.id}
                          alt={`${app.title} cover artwork`}
                          title={app.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="flex aspect-[16/9] items-center justify-between rounded-lg border border-white/[0.06] bg-gradient-to-br from-[#17171d] via-[#111116] to-[#0a0a0d] p-5">
                        <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.1] bg-[#0b0b0f]">
                          {renderCategoryArt(app.category)}
                        </div>
                        <div className="flex items-center gap-2 text-zinc-400">
                          {platforms.includes('Windows') && (
                            <span className="inline-flex items-center gap-1 text-[11px]">
                              <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                              Windows
                            </span>
                          )}
                          {platforms.includes('Android') && (
                            <span className="inline-flex items-center gap-1 text-[11px]">
                              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                              Android
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                        <span>{app.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] text-zinc-400">
                          {packageFormat}
                        </span>
                      </div>

                      <h3 className="font-display text-base font-semibold leading-snug text-white">
                        {app.title}
                      </h3>

                      <p className="text-xs leading-relaxed text-zinc-400">
                        {app.shortDescription}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
                    {isPublished ? (
                      <>
                        <div className="text-xs font-medium text-zinc-200 tabular-nums">
                          {hasFreeEdition && lowestPaidPrice !== null
                            ? `Free Demo · ${formatUsdPrice(lowestPaidPrice, exchangeRate)}`
                            : lowestPaidPrice !== null
                              ? `From ${formatUsdPrice(lowestPaidPrice, exchangeRate)}`
                              : 'Free Demo Available'}
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectApp(app)}
                          className="min-h-[36px] rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap shrink-0"
                        >
                          Open App
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="text-xs font-medium text-zinc-400">
                          Upcoming · No Published Build Yet
                        </span>
                        <button
                          type="button"
                          onClick={onOpenSupport}
                          className="min-h-[36px] rounded-lg border border-white/[0.12] bg-[#0b0b0f] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.24] hover:text-white whitespace-nowrap shrink-0"
                        >
                          Inquire
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Shared Distribution & Verification Guarantees */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" aria-label="Shared delivery architecture">
        <div className="samcorp-surface rounded-2xl p-6 sm:p-8">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="h-4 w-4 text-zinc-300" aria-hidden="true" />
                Unified SAMCORP Account
              </div>
              <p className="text-xs leading-relaxed text-zinc-400">
                Sign in once across SAMCORP Game Store and SAMCORP App Store to manage licenses,
                order receipts, and support tickets in one Library.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Lock className="h-4 w-4 text-zinc-300" aria-hidden="true" />
                Private Signed Delivery
              </div>
              <p className="text-xs leading-relaxed text-zinc-400">
                Android and Windows packages are stored privately in access-controlled storage and
                unlocked only after server-side payment verification.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Monitor className="h-4 w-4 text-zinc-300" aria-hidden="true" />
                Active Checkout Rails
              </div>
              <p className="text-xs leading-relaxed text-zinc-400">
                {activeMethods.length > 0
                  ? `Supported global payment methods: ${activeMethods
                      .map((m) => m.label)
                      .join(', ')}.`
                  : 'Server-verified global checkout in USD powered by SAMCORP payment integrations.'}
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-5 text-xs text-zinc-400">
            <span>Looking for released PC games including APEX HORIZON?</span>
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onSwitchToGameStore}
                className="font-medium text-white underline underline-offset-4 hover:text-zinc-200"
              >
                Switch to SAMCORP Game Store
              </button>
              <button
                type="button"
                onClick={() => onNavigateCompany('about')}
                className="hover:text-white"
              >
                About SAMCORP Interactive
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
