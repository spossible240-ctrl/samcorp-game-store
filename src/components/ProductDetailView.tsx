import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Lock,
  Monitor,
  Smartphone,
  ShieldCheck,
  Video,
  Heart,
} from 'lucide-react';
import type { EditionKey, GameEdition, GameProduct, LibraryItem } from '../types';
import { GameCover } from './GameCover';

interface ProductDetailViewProps {
  game: GameProduct;
  library: LibraryItem[];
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
  isWishlisted,
  downloadingKey,
  onBack,
  onDownloadEdition,
  onBuyEdition,
  onToggleWishlist,
}: ProductDetailViewProps) {
  const galleryImages =
    game.screenshots.length > 0 ? game.screenshots : [game.heroImage || game.coverImage];
  const [activeImageIndex, setActiveImageIndex] = useState(0);

  const ownedEditionIds = new Set<EditionKey>(
    library.filter((item) => item.gameId === game.id).map((item) => item.editionId)
  );

  const safeActiveImage = galleryImages[activeImageIndex] || game.coverImage;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 pb-16 sm:px-6">
      <button
        type="button"
        onClick={onBack}
        className="mb-6 inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-zinc-800 bg-[#121216] px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Storefront
      </button>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        {/* Left Column: Media Gallery, Description, Features, Requirements, Updates */}
        <div className="space-y-8 lg:col-span-7">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span>{game.developer}</span>
              <span aria-hidden="true">·</span>
              <span>{game.category}</span>
              <span aria-hidden="true">·</span>
              <span>Released {game.releaseDate}</span>
              {game.isDemoData && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-zinc-300">Demonstration Catalog Data</span>
                </>
              )}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-50 sm:text-4xl">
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
                    : 'border-zinc-700 bg-[#121216] text-zinc-200 hover:border-zinc-500 hover:text-white'
                }`}
              >
                <Heart className={`h-4 w-4 ${isWishlisted ? 'fill-zinc-950' : ''}`} />
                {isWishlisted ? 'Saved in Wishlist' : 'Save to Wishlist'}
              </button>
            </div>
          </div>

          {/* Primary Screenshot Stage */}
          <div className="space-y-3">
            <div className="aspect-[16/9] w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
              <GameCover
                src={safeActiveImage}
                alt={`${game.title} screenshot ${activeImageIndex + 1}`}
                title={game.title}
                className="h-full w-full object-cover"
              />
            </div>

            {galleryImages.length > 1 && (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                {galleryImages.map((img, idx) => (
                  <button
                    key={`${img}-${idx}`}
                    type="button"
                    onClick={() => setActiveImageIndex(idx)}
                    className={`aspect-[16/9] overflow-hidden rounded-lg border transition-all ${
                      idx === activeImageIndex
                        ? 'border-zinc-200 ring-1 ring-zinc-200'
                        : 'border-zinc-800 opacity-65 hover:opacity-100'
                    }`}
                  >
                    <GameCover
                      src={img}
                      alt={`${game.title} thumbnail ${idx + 1}`}
                      title={game.title}
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            {game.videoUrl && (
              <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#121216] px-4 py-3 text-xs">
                <div className="flex items-center gap-2 text-zinc-300">
                  <Video className="h-4 w-4 text-zinc-400" />
                  <span>Official Gameplay Trailer Link</span>
                </div>
                <a
                  href={game.videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-zinc-100 underline hover:text-white"
                >
                  Watch Trailer
                </a>
              </div>
            )}
          </div>

          {/* Description */}
          <section className="space-y-3 border-t border-zinc-800 pt-6">
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              About {game.title}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-300">
              {game.fullDescription}
            </p>
          </section>

          {/* Features */}
          <section className="space-y-3 border-t border-zinc-800 pt-6">
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              Key Features
            </h2>
            <ul className="space-y-2.5 text-sm text-zinc-300">
              {game.features.map((feat, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* System Requirements */}
          <section className="space-y-4 border-t border-zinc-800 pt-6">
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              Platform System Requirements
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Monitor className="h-4 w-4 text-zinc-400" />
                  <span>Windows PC</span>
                </div>
                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-zinc-500">OS</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.windows.os}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Processor</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.windows.processor}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Memory</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.windows.memory}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Graphics</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.windows.graphics}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Storage</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.windows.storage}</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-[#121216] p-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Smartphone className="h-4 w-4 text-zinc-400" />
                  <span>Android (Coming Soon)</span>
                </div>
                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-zinc-500">OS</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.android.os}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Processor</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.android.processor}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Memory</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.android.memory}</dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">Storage</dt>
                    <dd className="text-zinc-300">{game.systemRequirements.android.storage}</dd>
                  </div>
                </dl>
              </div>
            </div>
          </section>

          {/* Version History */}
          {game.updateHistory.length > 0 && (
            <section className="space-y-4 border-t border-zinc-800 pt-6">
              <h2 className="font-display text-lg font-semibold text-zinc-100">
                Version &amp; Update History
              </h2>
              <div className="space-y-3">
                {game.updateHistory.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-xl border border-zinc-800 bg-[#121216] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-zinc-100">
                        v{note.version}
                      </span>
                      <span className="font-mono text-zinc-400 tabular-nums">{note.date}</span>
                    </div>
                    <div className="mt-1.5 text-sm font-medium text-zinc-200">
                      {note.summary}
                    </div>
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

        {/* Right Column: Contiguous Editions & Download Module */}
        <aside className="lg:sticky lg:top-24 lg:col-span-5">
          <div className="rounded-2xl border border-zinc-800 bg-[#121216] p-6">
            <div className="mb-5 border-b border-zinc-800 pb-4">
              <h2 className="font-display text-xl font-semibold text-zinc-100">
                Available Editions
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Developer: {game.developer} · Temporary signed download links expire after 5 minutes.
              </p>
            </div>

            <div className="space-y-4">
              {game.editions.map((edition) => {
                const isComingSoon = edition.availability === 'coming-soon';
                const isFreeDemo = edition.priceKsh === 0;
                const isOwned = ownedEditionIds.has(edition.id);
                const isBusy = downloadingKey === `${game.id}:${edition.id}`;

                return (
                  <div
                    key={edition.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          {edition.platform === 'Windows' ? (
                            <Monitor className="h-4 w-4 text-zinc-400" />
                          ) : (
                            <Smartphone className="h-4 w-4 text-zinc-400" />
                          )}
                          <h3 className="font-display text-base font-semibold text-zinc-100">
                            {edition.label}
                          </h3>
                        </div>

                        <div className="mt-1.5 text-xs text-zinc-400">
                          <span>Platform: {edition.platform}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono">
                            {edition.version === 'Coming Soon'
                              ? 'Version: TBA'
                              : `v${edition.version}`}
                          </span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{edition.fileSizeLabel}</span>
                          {edition.releaseDate && edition.releaseDate !== 'TBA' && (
                            <>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{edition.releaseDate}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                          {isComingSoon
                            ? 'TBA'
                            : isFreeDemo
                              ? 'FREE DEMO'
                              : `KSh ${edition.priceKsh.toLocaleString()}`}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500">
                          {isComingSoon
                            ? 'In Development'
                            : edition.hasUploadedBuild
                              ? 'Private R2 Build Ready'
                              : 'Demo Package'}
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
                          className="min-h-[42px] w-full cursor-not-allowed rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-2 text-xs font-medium text-zinc-500"
                        >
                          Coming Soon
                        </button>
                      ) : isFreeDemo ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onDownloadEdition(game, edition)}
                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-zinc-600 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-100 transition-colors hover:border-zinc-400 hover:bg-zinc-800 disabled:opacity-50"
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
                          Buy {edition.label} — KSh {edition.priceKsh.toLocaleString()}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 flex items-start gap-2.5 border-t border-zinc-800 pt-4 text-xs text-zinc-400">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-zinc-300" />
              <p className="leading-relaxed">
                Free demo builds download directly with no payment required. Paid full editions
                unlock automatically after server-side Paystack verification (M-Pesa or
                Visa/Mastercard).
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
