import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Download, Search, Megaphone, Heart } from 'lucide-react';
import type { Announcement, EditionKey, GameCategory, GameProduct } from '../types';
import { GameCover } from './GameCover';

interface StorefrontViewProps {
  games: GameProduct[];
  announcements: Announcement[];
  wishlistedGameIds: Set<string>;
  onSelectGame: (game: GameProduct) => void;
  onDownloadFreeDemo: (game: GameProduct, editionId: EditionKey) => void;
  onToggleWishlist: (game: GameProduct) => void;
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
  wishlistedGameIds,
  onSelectGame,
  onDownloadFreeDemo,
  onToggleWishlist,
  downloadingKey,
}: StorefrontViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | GameCategory>('All');
  const [showLatestOnly, setShowLatestOnly] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const featuredGame = useMemo(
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

  const featuredWinLite = featuredGame?.editions.find((e) => e.id === 'windows-lite');
  const featuredWinFull = featuredGame?.editions.find((e) => e.id === 'windows-full');

  return (
    <div className="space-y-16 pb-16">
      {/* Slim Demonstration Notice */}
      <div className="border-b border-zinc-800/80 bg-[#121216]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-zinc-400 sm:px-6">
          <span>
            SAMCORP GAME STORE — Demonstration Catalog active until live builds and Paystack server
            credentials are configured.
          </span>
          <span className="font-mono text-zinc-300">KES M-Pesa & Card Ready</span>
        </div>
      </div>

      {/* Section 1: Featured Game Hero Banner (APEX HORIZON) */}
      {featuredGame && (
        <section className="mx-auto max-w-6xl px-4 sm:px-6">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-[#121216]"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 lg:items-stretch">
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-zinc-950 lg:col-span-7 lg:aspect-auto lg:min-h-[440px]">
                <GameCover
                  src={featuredGame.heroImage}
                  alt={`${featuredGame.title} featured racing key art`}
                  title={featuredGame.title}
                  className="h-full w-full object-cover"
                />
                <div
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#121216] via-[#121216]/30 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-[#121216]/25 lg:to-[#121216]"
                  aria-hidden="true"
                />
              </div>

              <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-5 lg:p-10">
                <div>
                  <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    <span>Featured Release</span>
                    <span aria-hidden="true">·</span>
                    <span>{featuredGame.developer}</span>
                    <span aria-hidden="true">·</span>
                    <span>{featuredGame.category}</span>
                  </div>

                  <h1
                    className="font-display text-3xl font-bold tracking-tight text-zinc-50 sm:text-4xl lg:text-5xl"
                    style={{ textWrap: 'balance' }}
                  >
                    {featuredGame.title}
                  </h1>

                  <p className="mt-2 text-sm font-medium text-zinc-300">
                    {featuredGame.subtitle}
                  </p>

                  <p className="mt-4 text-sm leading-relaxed text-zinc-400">
                    {featuredGame.shortDescription}
                  </p>
                </div>

                <div className="mt-8 space-y-5 border-t border-zinc-800 pt-6">
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <div className="text-zinc-400">Windows Lite</div>
                      <div className="mt-0.5 font-mono font-semibold text-zinc-100">
                        {featuredWinLite?.priceKsh === 0
                          ? 'FREE DEMO'
                          : `KSh ${featuredWinLite?.priceKsh ?? 0}`}
                        <span className="ml-2 text-zinc-500">
                          v{featuredWinLite?.version ?? '1.4.2-demo'}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-zinc-400">Windows Full</div>
                      <div className="mt-0.5 font-mono font-semibold text-zinc-100 tabular-nums">
                        KSh {(featuredWinFull?.priceKsh ?? 200).toLocaleString()}
                        <span className="ml-2 text-zinc-500">
                          v{featuredWinFull?.version ?? '1.4.2'}
                        </span>
                      </div>
                    </div>
                    <div className="col-span-2 text-zinc-400">
                      Android Lite &amp; Android Full:{' '}
                      <span className="font-medium text-zinc-300">Coming Soon</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => onSelectGame(featuredGame)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap"
                    >
                      Explore Editions
                      <ArrowRight className="h-4 w-4" />
                    </button>

                    {featuredWinLite && featuredWinLite.availability === 'available' && (
                      <button
                        type="button"
                        disabled={downloadingKey === `${featuredGame.id}:windows-lite`}
                        onClick={() => onDownloadFreeDemo(featuredGame, 'windows-lite')}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-medium text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Download className="h-4 w-4" />
                        {downloadingKey === `${featuredGame.id}:windows-lite`
                          ? 'Preparing Link...'
                          : 'Free Windows Demo'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </section>
      )}

      {/* Section 2: Browse Games (Search + Categories + Latest Releases) */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="browse-games">
        <div className="mb-8 flex flex-col gap-5 border-b border-zinc-800 pb-6 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
              Browse Games
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Verified digital editions for Windows and upcoming Android releases.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search games or studios..."
                aria-label="Search games"
                className="min-h-[42px] w-full rounded-lg border border-zinc-800 bg-[#121216] pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowLatestOnly((prev) => !prev)}
              className={`min-h-[42px] rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showLatestOnly
                  ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                  : 'border-zinc-800 bg-[#121216] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
              }`}
            >
              Latest Releases
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="mb-8 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Game categories">
          {CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              role="tab"
              aria-selected={selectedCategory === category}
              onClick={() => setSelectedCategory(category)}
              className={`min-h-[40px] rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedCategory === category
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'bg-[#121216] text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100'
              }`}
            >
              {category}
            </button>
          ))}
        </div>

        {filteredGames.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 bg-[#121216] p-10 text-center">
            <p className="text-sm text-zinc-300">No games matched your current search or category filter.</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('All');
                setShowLatestOnly(false);
              }}
              className="mt-4 min-h-[40px] rounded-lg border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filteredGames.map((game) => {
              const winLite = game.editions.find((e) => e.id === 'windows-lite');
              const winFull = game.editions.find((e) => e.id === 'windows-full');

              const isWishlisted = wishlistedGameIds.has(game.id);

              return (
                <article
                  key={game.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#121216] transition-transform duration-200 hover:-translate-y-0.5 hover:border-zinc-700"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => onSelectGame(game)}
                      className="h-full w-full text-left focus-visible:outline-2 focus-visible:outline-zinc-200"
                    >
                      <GameCover
                        src={game.coverImage}
                        alt={`${game.title} cover artwork`}
                        title={game.title}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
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
                          : 'border-zinc-700/80 bg-black/70 text-zinc-200 hover:border-zinc-500 hover:text-white'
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
                        {game.isDemoData && (
                          <>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>Demo Data</span>
                          </>
                        )}
                      </div>

                      <h3 className="mt-1.5 font-display text-lg font-semibold text-zinc-100">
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

                    <div className="mt-5 flex items-center justify-between border-t border-zinc-800/80 pt-4">
                      <div className="text-xs">
                        <div className="text-zinc-400">
                          {winLite ? 'Free Demo + Full' : 'Windows Full'}
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                          {winFull
                            ? winFull.priceKsh === 0
                              ? 'FREE'
                              : `KSh ${winFull.priceKsh.toLocaleString()}`
                            : 'TBA'}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectGame(game)}
                        className="min-h-[40px] rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap shrink-0"
                      >
                        View Game
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Latest Releases Strip */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="rounded-xl border border-zinc-800 bg-[#121216] p-6 sm:p-8">
          <div className="mb-6 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-zinc-100">
                Latest Releases
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Recent Windows releases and active build versions across SAMCORP Interactive and partner studios.
              </p>
            </div>
          </div>

          <div className="divide-y divide-zinc-800/80">
            {latestReleases.map((game) => {
              const fullEd = game.editions.find((e) => e.id === 'windows-full');
              return (
                <div
                  key={game.id}
                  className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-zinc-100">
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
                      Lite Free · Full KSh {(fullEd?.priceKsh ?? 0).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectGame(game)}
                      className="min-h-[38px] rounded-lg border border-zinc-700 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white whitespace-nowrap shrink-0"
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

      {/* Section 4: Announcements */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="announcements">
        <div className="mb-6 flex items-center gap-2.5">
          <Megaphone className="h-5 w-5 text-zinc-300" />
          <h2 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">
            Announcements
          </h2>
        </div>

        {announcements.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 bg-[#121216] p-6 text-sm text-zinc-400">
            No store announcements published yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {announcements.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-[#121216] p-5"
              >
                <div>
                  <div className="text-xs text-zinc-400">
                    <span>{item.category}</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{item.publishedAt}</span>
                  </div>
                  <h3 className="mt-2 font-display text-base font-semibold text-zinc-100">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                    {item.body}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
