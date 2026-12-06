import { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Globe,
  Heart,
  Lock,
  Megaphone,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type {
  Announcement,
  EditionKey,
  GameCategory,
  GameProduct,
  PaymentCapabilitiesResponse,
} from '../types';
import { getEnrichedGalleryImages } from '../lib/gameArt';
import { formatUsdPrice } from '../lib/currency';
import { GameCover } from './GameCover';

interface StorefrontViewProps {
  games: GameProduct[];
  announcements: Announcement[];
  loading: boolean;
  error: string | null;
  paymentCapabilities: PaymentCapabilitiesResponse | null;
  wishlistedGameIds: Set<string>;
  onRetryLoad: () => void;
  onSelectGame: (game: GameProduct) => void;
  onDownloadFreeDemo: (game: GameProduct, editionId: EditionKey) => void;
  onToggleWishlist: (game: GameProduct) => void;
  onOpenLibrary: () => void;
  onNavigateCompany: (slug: 'about' | 'contact' | 'privacy' | 'terms' | 'refunds') => void;
  downloadingKey: string | null;
}

const CATEGORIES: Array<'All' | GameCategory> = [
  'All',
  'Racing',
  'Action',
  'Tactical',
  'Simulation',
];

export function StorefrontView({
  games,
  announcements,
  loading,
  error,
  paymentCapabilities,
  wishlistedGameIds,
  onRetryLoad,
  onSelectGame,
  onDownloadFreeDemo,
  onToggleWishlist,
  onOpenLibrary,
  onNavigateCompany,
  downloadingKey,
}: StorefrontViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | GameCategory>('All');
  const [showLatestOnly, setShowLatestOnly] = useState(false);
  const [carouselIdx, setCarouselIdx] = useState(0);
  const [hoveredThumbIdx, setHoveredThumbIdx] = useState<number>(0);
  const prefersReducedMotion = useReducedMotion();

  const exchangeRate = paymentCapabilities?.paypalKesPerUsd || 129;
  const activeMethods = paymentCapabilities?.methods.filter((m) => m.enabled) || [];

  const carouselGames = useMemo(() => {
    if (games.length === 0) return [];
    const sorted = [...games].sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
    return sorted;
  }, [games]);

  useEffect(() => {
    setHoveredThumbIdx(0);
  }, [carouselIdx]);

  const activeShowcaseGame =
    carouselGames[carouselIdx % Math.max(1, carouselGames.length)] || null;

  const showcaseGallery = useMemo(() => {
    if (!activeShowcaseGame) return [];
    const imgs = getEnrichedGalleryImages(
      activeShowcaseGame.id,
      activeShowcaseGame.heroImage,
      activeShowcaseGame.coverImage,
      activeShowcaseGame.screenshots
    );
    return imgs.slice(0, 4);
  }, [activeShowcaseGame]);

  const flagshipGame = useMemo(
    () => games.find((g) => g.featured || g.id === 'apex-horizon') || games[0] || null,
    [games]
  );

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return games.filter((game) => {
      if (selectedCategory !== 'All' && game.category !== selectedCategory) return false;
      if (showLatestOnly && !game.isLatest) return false;
      if (!q) return true;
      return (
        game.title.toLowerCase().includes(q) ||
        game.subtitle.toLowerCase().includes(q) ||
        game.developer.toLowerCase().includes(q) ||
        game.category.toLowerCase().includes(q)
      );
    });
  }, [games, searchQuery, selectedCategory, showLatestOnly]);

  const latestReleases = useMemo(
    () =>
      [...games]
        .filter((g) => g.isLatest)
        .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate))
        .slice(0, 4),
    [games]
  );

  const showcaseFull = activeShowcaseGame?.editions.find((e) => e.id === 'windows-full');
  const showcaseLite = activeShowcaseGame?.editions.find((e) => e.id === 'windows-lite');
  const showcaseMainImg =
    showcaseGallery[hoveredThumbIdx] ||
    showcaseGallery[0] ||
    activeShowcaseGame?.heroImage ||
    activeShowcaseGame?.coverImage ||
    '';

  const flagshipWinLite = flagshipGame?.editions.find((e) => e.id === 'windows-lite');

  function handlePrevSlide() {
    if (carouselGames.length <= 1) return;
    setCarouselIdx((prev) => (prev - 1 + carouselGames.length) % carouselGames.length);
  }

  function handleNextSlide() {
    if (carouselGames.length <= 1) return;
    setCarouselIdx((prev) => (prev + 1) % carouselGames.length);
  }

  return (
    <div className="space-y-12 pb-20">
      {/* Steam-Style Store Sub-Navigation & Search Bar */}
      <div className="border-b border-white/[0.06] bg-[#101014]">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Browse store categories">
            {CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                role="tab"
                aria-selected={selectedCategory === category && !showLatestOnly}
                onClick={() => {
                  setSelectedCategory(category);
                  setShowLatestOnly(false);
                }}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedCategory === category && !showLatestOnly
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-white'
                }`}
              >
                {category === 'All' ? 'Your Store' : category}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowLatestOnly((prev) => !prev)}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showLatestOnly
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-white'
              }`}
            >
              New &amp; Trending
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 sm:w-64 lg:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search the store..."
                aria-label="Search games in store"
                className="min-h-[36px] w-full rounded-md border border-white/[0.1] bg-[#09090b] pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#16161b] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.25] hover:text-white whitespace-nowrap shrink-0"
            >
              <Heart className="h-3.5 w-3.5" />
              <span>Wishlist ({wishlistedGameIds.size})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Loading & Error Recovery States */}
      {loading && games.length === 0 && (
        <section className="mx-auto max-w-6xl space-y-10 px-4 sm:px-6" aria-label="Loading storefront">
          <div className="samcorp-surface grid grid-cols-1 overflow-hidden rounded-xl lg:grid-cols-12">
            <div className="samcorp-skeleton aspect-[16/9] lg:col-span-8 lg:min-h-[410px]" />
            <div className="space-y-4 p-6 lg:col-span-4">
              <div className="samcorp-skeleton h-6 w-2/3 rounded" />
              <div className="grid grid-cols-2 gap-2">
                <div className="samcorp-skeleton aspect-[16/9] rounded" />
                <div className="samcorp-skeleton aspect-[16/9] rounded" />
                <div className="samcorp-skeleton aspect-[16/9] rounded" />
                <div className="samcorp-skeleton aspect-[16/9] rounded" />
              </div>
              <div className="samcorp-skeleton h-10 w-full rounded-lg" />
            </div>
          </div>
        </section>
      )}

      {!loading && error && games.length === 0 && (
        <section className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
          <div className="samcorp-surface rounded-2xl p-8 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-amber-400" />
            <h1 className="mt-4 font-display text-xl font-semibold text-white">
              Unable to load store catalog
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">{error}</p>
            <button
              type="button"
              onClick={onRetryLoad}
              className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-zinc-100 px-5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Connection
            </button>
          </div>
        </section>
      )}

      {/* Section 1: Steam-Style FEATURED & RECOMMENDED Showcase Carousel */}
      {activeShowcaseGame && (
        <section className="mx-auto max-w-6xl px-4 sm:px-6" aria-label="Featured and recommended games">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h1 className="font-display text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300">
              Featured &amp; Recommended
            </h1>
            <span className="font-mono text-[11px] text-zinc-500">
              Global Digital Editions · Prices in USD
            </span>
          </div>

          <div className="relative flex items-center">
            {carouselGames.length > 1 && (
              <button
                type="button"
                onClick={handlePrevSlide}
                aria-label="Previous featured game"
                className="hidden h-24 w-9 -ml-10 shrink-0 items-center justify-center rounded-l-lg border border-r-0 border-white/[0.08] bg-[#111115]/90 text-zinc-300 transition-colors hover:bg-zinc-900 hover:text-white xl:flex"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}

            <motion.div
              key={activeShowcaseGame.id}
              initial={prefersReducedMotion ? false : { opacity: 0.7 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.22 }}
              className="samcorp-surface-elevated w-full overflow-hidden rounded-xl"
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 lg:items-stretch">
                {/* Main Stage Left (65% width) */}
                <div className="relative aspect-[16/9] w-full overflow-hidden bg-zinc-950 lg:col-span-8 lg:aspect-auto lg:min-h-[410px]">
                  <button
                    type="button"
                    onClick={() => onSelectGame(activeShowcaseGame)}
                    className="block h-full w-full text-left focus-visible:outline-2 focus-visible:outline-zinc-200"
                  >
                    <GameCover
                      src={showcaseMainImg}
                      gameId={activeShowcaseGame.id}
                      alt={`${activeShowcaseGame.title} featured artwork`}
                      title={activeShowcaseGame.title}
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <div
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-transparent lg:to-[#15151a]"
                    aria-hidden="true"
                  />
                  <div className="pointer-events-none absolute bottom-4 left-5 right-5 flex items-end justify-between gap-4">
                    <div>
                      <div className="text-xs text-zinc-300">
                        {activeShowcaseGame.developer} · {activeShowcaseGame.category}
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-xs text-zinc-400">
                        {activeShowcaseGame.subtitle}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Right Info & 2x2 Screenshots Panel (35% width) */}
                <div className="flex flex-col justify-between bg-[#141418] p-5 sm:p-6 lg:col-span-4">
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                        <button
                          type="button"
                          onClick={() => onSelectGame(activeShowcaseGame)}
                          className="text-left hover:underline"
                        >
                          {activeShowcaseGame.title}
                        </button>
                      </h2>
                      <button
                        type="button"
                        onClick={() => onToggleWishlist(activeShowcaseGame)}
                        aria-label={`Save ${activeShowcaseGame.title} to wishlist`}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          wishlistedGameIds.has(activeShowcaseGame.id)
                            ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                            : 'border-white/[0.12] bg-zinc-900 text-zinc-300 hover:text-white'
                        }`}
                      >
                        <Heart
                          className={`h-3.5 w-3.5 ${
                            wishlistedGameIds.has(activeShowcaseGame.id) ? 'fill-zinc-950' : ''
                          }`}
                        />
                      </button>
                    </div>

                    {/* 2x2 Preview Grid matching Steam Featured Showcase */}
                    <div className="grid grid-cols-2 gap-2">
                      {[0, 1, 2, 3].map((slot) => {
                        const thumbSrc = showcaseGallery[slot];
                        if (thumbSrc) {
                          const isSelected = hoveredThumbIdx === slot;
                          return (
                            <button
                              key={`${activeShowcaseGame.id}-slot-${slot}`}
                              type="button"
                              onMouseEnter={() => setHoveredThumbIdx(slot)}
                              onClick={() => setHoveredThumbIdx(slot)}
                              className={`aspect-[16/9] overflow-hidden rounded border transition-all ${
                                isSelected
                                  ? 'border-zinc-200 opacity-100 ring-1 ring-zinc-200'
                                  : 'border-white/[0.08] opacity-70 hover:opacity-100'
                              }`}
                            >
                              <GameCover
                                src={thumbSrc}
                                gameId={activeShowcaseGame.id}
                                alt={`${activeShowcaseGame.title} preview ${slot + 1}`}
                                title={activeShowcaseGame.title}
                                className="h-full w-full object-cover"
                              />
                            </button>
                          );
                        }
                        return (
                          <div
                            key={`${activeShowcaseGame.id}-spec-${slot}`}
                            className="flex aspect-[16/9] flex-col justify-center rounded border border-white/[0.06] bg-zinc-950/90 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="text-zinc-500">
                              {slot === 1
                                ? 'Windows Full'
                                : slot === 2
                                  ? 'Windows Lite'
                                  : 'Build Version'}
                            </span>
                            <span className="truncate font-mono font-medium text-zinc-200">
                              {slot === 1
                                ? formatUsdPrice(showcaseFull?.priceKsh ?? 0, exchangeRate)
                                : slot === 2
                                  ? 'FREE DEMO'
                                  : `v${showcaseFull?.version || '1.0.0'}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-sm font-semibold text-white">Now Available</div>
                      <p className="line-clamp-2 text-xs leading-relaxed text-zinc-400">
                        {activeShowcaseGame.shortDescription}
                      </p>
                      <div className="flex items-center gap-2 pt-1 text-[11px] text-zinc-400">
                        <Monitor className="h-3.5 w-3.5 text-zinc-300" />
                        <span>Windows PC</span>
                        <span aria-hidden="true">·</span>
                        <Smartphone className="h-3.5 w-3.5 text-zinc-500" />
                        <span>Android Coming Soon</span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 space-y-3 border-t border-white/[0.08] pt-4">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-zinc-400">
                        {showcaseLite?.priceKsh === 0 ? 'Free Demo + Full Edition' : 'Full Edition'}
                      </span>
                      <span className="font-mono text-base font-semibold text-white tabular-nums">
                        {showcaseFull
                          ? formatUsdPrice(showcaseFull.priceKsh, exchangeRate, {
                              includeCurrencyCode: true,
                            })
                          : 'TBA'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectGame(activeShowcaseGame)}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap"
                      >
                        Explore Title
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>

                      {showcaseLite && showcaseLite.availability === 'available' && (
                        <button
                          type="button"
                          disabled={downloadingKey === `${activeShowcaseGame.id}:windows-lite`}
                          onClick={() => onDownloadFreeDemo(activeShowcaseGame, 'windows-lite')}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.14] bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {downloadingKey === `${activeShowcaseGame.id}:windows-lite`
                            ? 'Link...'
                            : 'Free Demo'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>

            {carouselGames.length > 1 && (
              <button
                type="button"
                onClick={handleNextSlide}
                aria-label="Next featured game"
                className="hidden h-24 w-9 -mr-10 shrink-0 items-center justify-center rounded-r-lg border border-l-0 border-white/[0.08] bg-[#111115]/90 text-zinc-300 transition-colors hover:bg-zinc-900 hover:text-white xl:flex"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
          </div>

          {/* Carousel Controls & Pagination Dots */}
          {carouselGames.length > 1 && (
            <div className="mt-3 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handlePrevSlide}
                aria-label="Previous slide"
                className="flex h-7 w-7 items-center justify-center rounded border border-white/[0.08] bg-[#111115] text-zinc-400 hover:text-white xl:hidden"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="flex items-center gap-1.5" role="tablist" aria-label="Featured slides">
                {carouselGames.map((g, idx) => (
                  <button
                    key={g.id}
                    type="button"
                    aria-label={`Show ${g.title}`}
                    aria-selected={idx === carouselIdx}
                    onClick={() => setCarouselIdx(idx)}
                    className={`h-2 rounded-sm transition-all ${
                      idx === carouselIdx
                        ? 'w-7 bg-zinc-200'
                        : 'w-3.5 bg-zinc-700 hover:bg-zinc-500'
                    }`}
                  />
                ))}
              </div>

              <button
                type="button"
                onClick={handleNextSlide}
                aria-label="Next slide"
                className="flex h-7 w-7 items-center justify-center rounded border border-white/[0.08] bg-[#111115] text-zinc-400 hover:text-white xl:hidden"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </section>
      )}

      {/* Section 2: Horizontal Flagship Spotlight Banner (matching Steam's slim horizontal promo banner) */}
      {flagshipGame && (
        <section className="mx-auto max-w-6xl px-4 sm:px-6" aria-label="Flagship release spotlight">
          <div className="samcorp-surface overflow-hidden rounded-xl bg-gradient-to-r from-[#111116] via-[#17171d] to-[#111116]">
            <div className="flex flex-col items-stretch justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex items-center gap-4">
                <div className="hidden h-20 w-36 shrink-0 overflow-hidden bg-zinc-950 sm:block">
                  <GameCover
                    src={flagshipGame.heroImage || flagshipGame.coverImage}
                    gameId={flagshipGame.id}
                    alt={`${flagshipGame.title} banner`}
                    title={flagshipGame.title}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="px-4 pt-4 sm:px-0 sm:py-3">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    SAMCORP Interactive Flagship
                  </div>
                  <div className="mt-0.5 font-display text-base font-semibold text-white sm:text-lg">
                    Play {flagshipGame.title} — Windows Lite Free Demo Available
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 px-4 pb-4 sm:px-6 sm:pb-0">
                {flagshipWinLite && flagshipWinLite.availability === 'available' && (
                  <button
                    type="button"
                    disabled={downloadingKey === `${flagshipGame.id}:windows-lite`}
                    onClick={() => onDownloadFreeDemo(flagshipGame, 'windows-lite')}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloadingKey === `${flagshipGame.id}:windows-lite`
                      ? 'Preparing Demo...'
                      : 'Download Free Demo'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectGame(flagshipGame)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/[0.14] px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.28] hover:text-white whitespace-nowrap"
                >
                  Full Edition ($1.55)
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Section 3: Browse Store Catalog */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="browse-games">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h2 className="font-display text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300">
              Browse Catalog &amp; Digital Editions
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Instant Windows builds and upcoming Android titles distributed globally by SAMCORP
              Interactive.
            </p>
          </div>
          {(selectedCategory !== 'All' || showLatestOnly || searchQuery.trim()) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All');
                setShowLatestOnly(false);
              }}
              className="text-xs font-medium text-zinc-300 underline underline-offset-4 hover:text-white"
            >
              Show All Titles
            </button>
          )}
        </div>

        {filteredGames.length === 0 ? (
          <div className="samcorp-surface rounded-xl p-10 text-center">
            <p className="text-sm text-zinc-300">
              No games matched your current search or category filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All');
                setShowLatestOnly(false);
              }}
              className="mt-4 min-h-[40px] rounded-lg border border-white/[0.14] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filteredGames.map((game) => {
              const winLite = game.editions.find((e) => e.id === 'windows-lite');
              const winFull = game.editions.find((e) => e.id === 'windows-full');
              const hasFreeDemo =
                Boolean(winLite) && winLite?.availability === 'available' && winLite.priceKsh === 0;
              const isWishlisted = wishlistedGameIds.has(game.id);
              const isDownloadingDemo = downloadingKey === `${game.id}:windows-lite`;

              return (
                <article
                  key={game.id}
                  className="samcorp-surface group flex flex-col overflow-hidden rounded-xl transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.2]"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => onSelectGame(game)}
                      className="h-full w-full text-left focus-visible:outline-2 focus-visible:outline-zinc-200"
                    >
                      <GameCover
                        src={game.coverImage}
                        gameId={game.id}
                        alt={`${game.title} cover artwork`}
                        title={game.title}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleWishlist(game)}
                      aria-label={
                        isWishlisted
                          ? `Remove ${game.title} from wishlist`
                          : `Save ${game.title} to wishlist`
                      }
                      aria-pressed={isWishlisted}
                      title={isWishlisted ? 'Remove from Wishlist' : 'Save to Wishlist'}
                      className={`absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-lg border backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-zinc-200 ${
                        isWishlisted
                          ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                          : 'border-white/[0.15] bg-black/70 text-zinc-200 hover:border-white/[0.3] hover:text-white'
                      }`}
                    >
                      <Heart
                        className={`h-4 w-4 transition-transform ${
                          isWishlisted ? 'fill-zinc-950 scale-105' : ''
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="text-xs text-zinc-400">
                        <span>{game.category}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{game.developer}</span>
                      </div>

                      <h3 className="mt-1.5 font-display text-lg font-semibold text-white">
                        <button
                          type="button"
                          onClick={() => onSelectGame(game)}
                          className="text-left hover:underline focus-visible:outline-none"
                        >
                          {game.title}
                        </button>
                      </h3>

                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                        {game.shortDescription}
                      </p>
                    </div>

                    <div className="mt-5 space-y-3 border-t border-white/[0.06] pt-4">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-zinc-400">
                          {hasFreeDemo ? 'Free Demo · Full Edition' : 'Windows Full'}
                        </span>
                        <span className="font-mono text-sm font-semibold text-white tabular-nums">
                          {winFull
                            ? formatUsdPrice(winFull.priceKsh, exchangeRate, {
                                freeLabel: 'FREE',
                                includeCurrencyCode: true,
                              })
                            : 'TBA'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectGame(game)}
                          className="min-h-[40px] flex-1 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap"
                        >
                          View Editions
                        </button>
                        {hasFreeDemo && (
                          <button
                            type="button"
                            disabled={isDownloadingDemo}
                            onClick={() => onDownloadFreeDemo(game, 'windows-lite')}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.25] hover:text-white disabled:opacity-50 whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {isDownloadingDemo ? 'Link...' : 'Free Demo'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 4: Global Checkout & Delivery Trust Band */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="samcorp-surface rounded-2xl p-6 sm:p-8">
          <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-5 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Global Verified Checkout &amp; Digital Delivery
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Built by SAMCORP Interactive for worldwide PC and mobile game distribution.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              <button
                type="button"
                onClick={() => onNavigateCompany('refunds')}
                className="text-zinc-300 underline underline-offset-4 hover:text-white"
              >
                Refund Policy
              </button>
              <button
                type="button"
                onClick={() => onNavigateCompany('about')}
                className="text-zinc-300 underline underline-offset-4 hover:text-white"
              >
                About SAMCORP Interactive
              </button>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
            <div className="space-y-2 rounded-xl border border-white/[0.06] bg-zinc-950/60 p-4">
              <CreditCard className="h-4 w-4 text-zinc-300" />
              <h3 className="font-display text-sm font-semibold text-white">
                International Payment Methods
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                {activeMethods.length > 0
                  ? `Active checkout options: ${activeMethods.map((m) => m.label).join(', ')}.`
                  : 'Supports global Visa/Mastercard, PayPal Checkout, and compatible digital wallets once active on the server.'}
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.06] bg-zinc-950/60 p-4">
              <ShieldCheck className="h-4 w-4 text-zinc-300" />
              <h3 className="font-display text-sm font-semibold text-white">
                Server-Verified Ownership
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                Purchases unlock in your Library strictly after official server-side verification,
                preventing duplicate orders or unconfirmed downloads.
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.06] bg-zinc-950/60 p-4">
              <Lock className="h-4 w-4 text-zinc-300" />
              <h3 className="font-display text-sm font-semibold text-white">
                5-Minute Signed Cloud Links
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                Full Windows (.zip) and upcoming Android (.apk) archives remain private in encrypted
                cloud storage and generate fresh signed links anytime.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Latest Releases Strip */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="samcorp-surface rounded-xl p-6 sm:p-8">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">Latest Releases</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Active Windows release versions across SAMCORP Interactive and partner studios.
              </p>
            </div>
            <Globe className="h-4 w-4 text-zinc-500" />
          </div>

          <div className="divide-y divide-white/[0.06]">
            {latestReleases.map((game) => {
              const fullEd = game.editions.find((e) => e.id === 'windows-full');
              return (
                <div
                  key={game.id}
                  className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                      <button
                        type="button"
                        onClick={() => onSelectGame(game)}
                        className="hover:underline"
                      >
                        {game.title}
                      </button>
                      <span className="font-mono text-xs font-normal text-zinc-400">
                        v{fullEd?.version || '1.0.0'}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-zinc-400">
                      {game.developer} · {game.category} · Released {game.releaseDate}
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <span className="font-mono text-xs font-medium text-zinc-200 tabular-nums">
                      Lite Free · Full {formatUsdPrice(fullEd?.priceKsh ?? 0, exchangeRate)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectGame(game)}
                      className="min-h-[38px] rounded-lg border border-white/[0.12] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.26] hover:text-white whitespace-nowrap shrink-0"
                    >
                      Open
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 6: Studio Announcements */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="announcements">
        <div className="mb-6 flex items-center gap-2.5">
          <Megaphone className="h-5 w-5 text-zinc-300" />
          <h2 className="font-display text-2xl font-semibold tracking-tight text-white">
            Announcements
          </h2>
        </div>

        {announcements.length === 0 ? (
          <div className="samcorp-surface rounded-xl p-6 text-sm text-zinc-400">
            No store announcements published yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {announcements.map((item) => (
              <article
                key={item.id}
                className="samcorp-surface flex flex-col justify-between rounded-xl p-5"
              >
                <div>
                  <div className="text-xs text-zinc-400">
                    <span>{item.category}</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{item.publishedAt}</span>
                  </div>
                  <h3 className="mt-2 font-display text-base font-semibold text-white">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">{item.body}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
