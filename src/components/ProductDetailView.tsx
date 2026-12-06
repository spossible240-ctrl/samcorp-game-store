import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Heart,
  Lock,
  Monitor,
  ShieldCheck,
  Smartphone,
  Video,
} from 'lucide-react';
import type {
  EditionKey,
  GameEdition,
  GameProduct,
  LibraryItem,
  PaymentCapabilitiesResponse,
} from '../types';
import { getEnrichedGalleryImages } from '../lib/gameArt';
import { toUsdAmount } from '../lib/currency';
import { GameCover } from './GameCover';

interface ProductDetailViewProps {
  game: GameProduct;
  library: LibraryItem[];
  paymentCapabilities: PaymentCapabilitiesResponse | null;
  isWishlisted: boolean;
  downloadingKey: string | null;
  onBack: () => void;
  onDownloadEdition: (game: GameProduct, edition: GameEdition) => void;
  onBuyEdition: (game: GameProduct, edition: GameEdition) => void;
  onToggleWishlist: (game: GameProduct) => void;
}

export function ProductDetailView({
  game,
  library,
  paymentCapabilities,
  isWishlisted,
  downloadingKey,
  onBack,
  onDownloadEdition,
  onBuyEdition,
  onToggleWishlist,
}: ProductDetailViewProps) {
  const galleryImages = getEnrichedGalleryImages(
    game.id,
    game.heroImage,
    game.coverImage,
    game.screenshots
  );
  const [activeImageIndex, setActiveImageIndex] = useState(0);

  const ownedEditionIds = new Set<EditionKey>(
    library.filter((item) => item.gameId === game.id).map((item) => item.editionId)
  );

  const safeActiveImage = galleryImages[activeImageIndex] || game.coverImage;
  const activeMethods = paymentCapabilities?.methods.filter((m) => m.enabled) || [];
  const usdRate = paymentCapabilities?.paypalKesPerUsd || 129;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-20 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/[0.1] bg-[#111115] px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-white/[0.2] hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Catalog
        </button>

        <div className="text-xs text-zinc-500">
          <span>{game.storeChannel === 'apps' ? 'SAMCORP App Store' : 'SAMCORP Game Store'}</span>
          <span className="mx-1.5" aria-hidden="true">/</span>
          <span>{game.category}</span>
          <span className="mx-1.5" aria-hidden="true">/</span>
          <span className="text-zinc-200">{game.title}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        {/* Left Column: Media Gallery, Description, Features, Requirements, Updates */}
        <div className="space-y-8 lg:col-span-7">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span>{game.developer}</span>
              <span aria-hidden="true">·</span>
              <span>{game.publisher}</span>
              <span aria-hidden="true">·</span>
              <span>{game.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Released {game.releaseDate}</span>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                  {game.title}
                </h1>
                <p className="mt-2 text-base text-zinc-300">{game.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => onToggleWishlist(game)}
                aria-pressed={isWishlisted}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  isWishlisted
                    ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                    : 'border-white/[0.12] bg-[#111115] text-zinc-200 hover:border-white/[0.26] hover:text-white'
                }`}
              >
                <Heart className={`h-4 w-4 ${isWishlisted ? 'fill-zinc-950' : ''}`} />
                {isWishlisted ? 'Saved in Wishlist' : 'Save to Wishlist'}
              </button>
            </div>
          </div>

          {/* Primary Screenshot Stage */}
          <div className="space-y-3">
            <div className="samcorp-surface-elevated aspect-[16/9] w-full overflow-hidden rounded-xl">
              <GameCover
                src={safeActiveImage}
                gameId={game.id}
                alt={`${game.title} screenshot ${activeImageIndex + 1}`}
                title={game.title}
                className="h-full w-full object-cover"
              />
            </div>

            {galleryImages.length > 1 && (
              <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
                {galleryImages.map((img, idx) => (
                  <button
                    key={`${img}-${idx}`}
                    type="button"
                    onClick={() => setActiveImageIndex(idx)}
                    className={`aspect-[16/9] overflow-hidden rounded-lg border transition-all ${
                      idx === activeImageIndex
                        ? 'border-zinc-200 ring-1 ring-zinc-200'
                        : 'border-white/[0.1] opacity-65 hover:opacity-100'
                    }`}
                  >
                    <GameCover
                      src={img}
                      gameId={game.id}
                      alt={`${game.title} thumbnail ${idx + 1}`}
                      title={game.title}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            {game.videoUrl && (
              <div className="samcorp-surface flex items-center justify-between rounded-lg px-4 py-3 text-xs">
                <div className="flex items-center gap-2 text-zinc-300">
                  <Video className="h-4 w-4 text-zinc-400" />
                  <span>Official Gameplay Trailer</span>
                </div>
                <a
                  href={game.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-white underline underline-offset-4 hover:text-zinc-300"
                >
                  Watch Trailer
                </a>
              </div>
            )}
          </div>

          {/* Description */}
          <section className="space-y-3 border-t border-white/[0.08] pt-6">
            <h2 className="font-display text-lg font-semibold text-white">
              About {game.title}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-300">{game.fullDescription}</p>
          </section>

          {/* Features */}
          <section className="space-y-3 border-t border-white/[0.08] pt-6">
            <h2 className="font-display text-lg font-semibold text-white">Key Features</h2>
            <ul className="grid grid-cols-1 gap-2.5 text-sm text-zinc-300 sm:grid-cols-2">
              {game.features.map((feat, idx) => (
                <li
                  key={idx}
                  className="samcorp-surface flex items-start gap-2.5 rounded-xl p-3.5 text-xs leading-relaxed"
                >
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-zinc-300" />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* System Requirements */}
          <section className="space-y-4 border-t border-white/[0.08] pt-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Platform System Requirements
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="samcorp-surface rounded-xl p-5">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                  <Monitor className="h-4 w-4 text-zinc-400" />
                  <span>Windows PC</span>
                </div>
                <dl className="space-y-2.5 text-xs">
                  <div>
                    <dt className="text-zinc-500">OS</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.windows.os}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Processor</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.windows.processor}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Memory</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.windows.memory}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Graphics</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.windows.graphics}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Storage</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.windows.storage}</dd>
                  </div>
                </dl>
              </div>

              <div className="samcorp-surface rounded-xl p-5">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                  <Smartphone className="h-4 w-4 text-zinc-400" />
                  <span>Android (Coming Soon)</span>
                </div>
                <dl className="space-y-2.5 text-xs">
                  <div>
                    <dt className="text-zinc-500">OS</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.android.os}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Processor</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.android.processor}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Memory</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.android.memory}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Storage</dt>
                    <dd className="text-zinc-200">{game.systemRequirements.android.storage}</dd>
                  </div>
                </dl>
              </div>
            </div>
          </section>

          {/* Version History */}
          {game.updateHistory.length > 0 && (
            <section className="space-y-4 border-t border-white/[0.08] pt-6">
              <h2 className="font-display text-lg font-semibold text-white">
                Version &amp; Update History
              </h2>
              <div className="space-y-3">
                {game.updateHistory.map((note) => (
                  <div key={note.id} className="samcorp-surface rounded-xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-white">v{note.version}</span>
                      <span className="font-mono text-zinc-400 tabular-nums">{note.date}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-medium text-zinc-200">{note.summary}</div>
                    {note.changes.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-zinc-400">
                        {note.changes.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Column: Contiguous Editions & Purchase / Download Module */}
        <aside className="lg:sticky lg:top-24 lg:col-span-5">
          <div className="samcorp-surface-elevated rounded-2xl p-6">
            <div className="mb-5 border-b border-white/[0.08] pb-4">
              <h2 className="font-display text-xl font-semibold text-white">Select Edition</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Developer: {game.developer} · Signed download links expire after 5 minutes.
              </p>
            </div>

            <div className="space-y-4">
              {game.editions.map((edition) => {
                const isComingSoon = edition.availability === 'coming-soon';
                const isFreeDemo = edition.priceKsh === 0;
                const isOwned = ownedEditionIds.has(edition.id);
                const isBusy = downloadingKey === `${game.id}:${edition.id}`;
                const priceLabel = isComingSoon
                  ? 'TBA'
                  : isFreeDemo
                    ? 'FREE DEMO'
                    : `$${toUsdAmount(edition.priceKsh, usdRate).toFixed(2)} USD`;

                return (
                  <div
                    key={edition.id}
                    className="rounded-xl border border-white/[0.08] bg-zinc-950/90 p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          {edition.platform === 'Windows' ? (
                            <Monitor className="h-4 w-4 text-zinc-400" />
                          ) : (
                            <Smartphone className="h-4 w-4 text-zinc-400" />
                          )}
                          <h3 className="font-display text-base font-semibold text-white">
                            {edition.label}
                          </h3>
                        </div>

                        <div className="mt-1.5 text-xs text-zinc-400">
                          <span>{edition.platform}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono">
                            {edition.version === 'Coming Soon' ? 'TBA' : `v${edition.version}`}
                          </span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{edition.fileSizeLabel}</span>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="font-mono text-sm font-semibold text-white tabular-nums">
                          {priceLabel}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">
                          {isComingSoon
                            ? 'In Development'
                            : edition.hasUploadedBuild
                              ? 'Private Cloud Build Ready'
                              : 'Demonstration Package'}
                        </div>
                      </div>
                    </div>

                    {edition.releaseNotes && (
                      <p className="mt-2.5 text-xs leading-relaxed text-zinc-400">
                        {edition.releaseNotes}
                      </p>
                    )}

                    <div className="mt-4">
                      {isComingSoon ? (
                        <button
                          type="button"
                          disabled
                          className="min-h-[42px] w-full cursor-not-allowed rounded-lg border border-white/[0.06] bg-zinc-900/60 px-4 py-2 text-xs font-medium text-zinc-500"
                        >
                          Coming Soon
                        </button>
                      ) : isFreeDemo ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onDownloadEdition(game, edition)}
                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-white/[0.16] bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-white/[0.3] hover:bg-zinc-800 disabled:opacity-50"
                        >
                          <Download className="h-4 w-4" />
                          {isBusy
                            ? 'Generating Temporary Link...'
                            : `Download ${edition.label} (Free)`}
                        </button>
                      ) : isOwned ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onDownloadEdition(game, edition)}
                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
                        >
                          <Download className="h-4 w-4" />
                          {isBusy
                            ? 'Generating Temporary Link...'
                            : `Download ${edition.label} (Owned)`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onBuyEdition(game, edition)}
                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Purchase {edition.label} — ${toUsdAmount(edition.priceKsh, usdRate).toFixed(2)} USD
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex items-start gap-2.5 border-t border-white/[0.08] pt-4 text-xs text-zinc-400">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-zinc-300" />
              <p className="leading-relaxed">
                Free demo builds download directly without payment. Paid editions unlock permanently
                in your Library after server-side confirmation via{' '}
                {activeMethods.length > 0
                  ? activeMethods.map((m) => m.label).join(', ')
                  : 'verified checkout'}
                .
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
