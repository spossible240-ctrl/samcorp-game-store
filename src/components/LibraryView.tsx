import { useState } from 'react';
import { Download, RefreshCw, ShieldCheck, Package, History, Receipt, Heart, Trash2 } from 'lucide-react';
import type { PortalData } from '../lib/api';
import type { EditionKey, GameEdition, GameProduct } from '../types';
import { GameCover } from './GameCover';

interface LibraryViewProps {
  customerToken: string | null;
  customerName: string | null;
  games: GameProduct[];
  portal: PortalData;
  downloadingKey: string | null;
  onOpenAuth: () => void;
  onDownloadEdition: (game: GameProduct, edition: GameEdition) => void;
  onSyncVersion: (gameId: string, editionId: EditionKey) => void;
  onVerifyOrder: (reference: string) => void;
  onSelectGame: (game: GameProduct) => void;
  onRemoveFromWishlist: (game: GameProduct) => void;
}

type LibraryTab = 'library' | 'wishlist' | 'updates' | 'purchases' | 'downloads';

export function LibraryView({
  customerToken,
  customerName,
  games,
  portal,
  downloadingKey,
  onOpenAuth,
  onDownloadEdition,
  onSyncVersion,
  onVerifyOrder,
  onSelectGame,
  onRemoveFromWishlist,
}: LibraryViewProps) {
  const [tab, setTab] = useState<LibraryTab>('library');

  if (!customerToken) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
        <div className="rounded-2xl border border-zinc-800 bg-[#121216] p-8 sm:p-10">
          <Package className="mx-auto h-10 w-10 text-zinc-400" />
          <h1 className="mt-4 font-display text-2xl font-semibold text-zinc-100">
            Customer Library &amp; Account Portal
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
            Sign in or register an account to view owned editions, track purchase verification,
            inspect download history, and receive game updates.
          </p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-6 min-h-[44px] rounded-lg bg-zinc-100 px-6 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white"
          >
            Sign In or Create Account
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 pb-16 sm:px-6">
      <div className="flex flex-col gap-4 border-b border-zinc-800 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs text-zinc-400">Customer Account</div>
          <h1 className="mt-1 font-display text-3xl font-bold text-zinc-100">
            {customerName || 'My Library'}
          </h1>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-lg bg-[#121216] p-1 border border-zinc-800">
          {(
            [
              { id: 'library', label: 'My Library' },
              { id: 'wishlist', label: `Wishlist (${portal.wishlist.length})` },
              { id: 'updates', label: 'Game Updates' },
              { id: 'purchases', label: 'Purchase History' },
              { id: 'downloads', label: 'Download History' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab 1: My Library */}
      {tab === 'library' && (
        <section className="space-y-4">
          {portal.library.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-[#121216] p-8 text-center">
              <p className="text-sm text-zinc-300">
                You do not have any paid editions in your Library yet. Free Windows Lite demos can
                be downloaded directly from any game page.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {portal.library.map((item) => {
                const game = games.find((g) => g.id === item.gameId);
                const edition = game?.editions.find((e) => e.id === item.editionId);
                if (!game || !edition) return null;
                const needsUpdate = item.installedVersion !== edition.version;
                const isBusy = downloadingKey === `${game.id}:${edition.id}`;

                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-[#121216] p-5"
                  >
                    <div className="flex gap-4">
                      <div className="h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
                        <GameCover
                          src={game.coverImage}
                          alt={game.title}
                          title={game.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-display text-base font-semibold text-zinc-100">
                          <button
                            type="button"
                            onClick={() => onSelectGame(game)}
                            className="hover:underline"
                          >
                            {game.title}
                          </button>
                        </h3>
                        <div className="mt-1 text-xs text-zinc-400">
                          {edition.label} · {edition.platform}
                        </div>
                        <div className="mt-1 font-mono text-xs text-zinc-300">
                          Latest: v{edition.version} · Installed: v{item.installedVersion}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-4">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onDownloadEdition(game, edition)}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50 whitespace-nowrap"
                      >
                        <Download className="h-4 w-4" />
                        {isBusy ? 'Preparing Link...' : 'Download Build'}
                      </button>

                      {needsUpdate && (
                        <button
                          type="button"
                          onClick={() => onSyncVersion(game.id, edition.id)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Mark Updated
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Wishlist Section */}
      {tab === 'wishlist' && (
        <section className="space-y-4">
          {portal.wishlist.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-[#121216] p-8 text-center">
              <Heart className="mx-auto h-8 w-8 text-zinc-500" />
              <p className="mt-3 text-sm text-zinc-300">
                Your Wishlist is currently empty. Click the heart icon on any game card in the
                Storefront to save titles for later.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {portal.wishlist.map((entry) => {
                const game = games.find((g) => g.id === entry.gameId);
                if (!game) return null;
                const winLite = game.editions.find((e) => e.id === 'windows-lite');
                const winFull = game.editions.find((e) => e.id === 'windows-full');

                return (
                  <div
                    key={entry.id}
                    className="flex flex-col justify-between rounded-xl border border-zinc-800 bg-[#121216] p-5"
                  >
                    <div className="flex gap-4">
                      <button
                        type="button"
                        onClick={() => onSelectGame(game)}
                        className="h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950"
                      >
                        <GameCover
                          src={game.coverImage}
                          alt={game.title}
                          title={game.title}
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-display text-base font-semibold text-zinc-100">
                          <button
                            type="button"
                            onClick={() => onSelectGame(game)}
                            className="hover:underline"
                          >
                            {game.title}
                          </button>
                        </h3>
                        <div className="mt-1 text-xs text-zinc-400">
                          {game.developer} · {game.category}
                        </div>
                        <div className="mt-1 font-mono text-xs text-zinc-200 tabular-nums">
                          {winLite ? 'Windows Lite Free · ' : ''}
                          {winFull
                            ? winFull.priceKsh === 0
                              ? 'Full Free'
                              : `Full KSh ${winFull.priceKsh.toLocaleString()}`
                            : ''}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-zinc-500 tabular-nums">
                          Saved {entry.addedAt.slice(0, 10)}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center gap-2 border-t border-zinc-800 pt-4">
                      <button
                        type="button"
                        onClick={() => onSelectGame(game)}
                        className="min-h-[40px] flex-1 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white whitespace-nowrap"
                      >
                        View Editions
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFromWishlist(game)}
                        aria-label={`Remove ${game.title} from wishlist`}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Game Updates */}
      {tab === 'updates' && (
        <section className="space-y-4">
          {games.map((game) => (
            <div
              key={game.id}
              className="rounded-xl border border-zinc-800 bg-[#121216] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <div>
                  <h3 className="font-display text-lg font-semibold text-zinc-100">
                    {game.title}
                  </h3>
                  <div className="text-xs text-zinc-400">
                    {game.developer} · {game.category}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectGame(game)}
                  className="min-h-[36px] rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                >
                  Open Game Page
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {game.updateHistory.map((upd) => (
                  <div key={upd.id} className="text-xs">
                    <div className="flex items-center gap-2 font-mono text-zinc-200">
                      <span className="font-semibold">v{upd.version}</span>
                      <span className="text-zinc-500">·</span>
                      <span className="text-zinc-400 tabular-nums">{upd.date}</span>
                    </div>
                    <div className="mt-1 font-medium text-zinc-300">{upd.summary}</div>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-zinc-400">
                      {upd.changes.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Tab 3: Purchase History */}
      {tab === 'purchases' && (
        <section className="overflow-hidden rounded-xl border border-zinc-800 bg-[#121216]">
          <div className="flex items-center gap-2 border-b border-zinc-800 px-5 py-4">
            <Receipt className="h-4 w-4 text-zinc-400" />
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Purchase History
            </h2>
          </div>

          {portal.orders.length === 0 ? (
            <div className="p-8 text-center text-sm text-zinc-400">
              No checkout orders recorded on your account yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Reference</th>
                    <th className="px-4 py-3 font-medium">Game &amp; Edition</th>
                    <th className="px-4 py-3 font-medium">Method</th>
                    <th className="px-4 py-3 font-medium">Amount</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {portal.orders.map((order) => (
                    <tr key={order.id} className="hover:bg-zinc-900/40">
                      <td className="px-4 py-3 font-mono text-zinc-200">{order.reference}</td>
                      <td className="px-4 py-3 text-zinc-200">
                        {order.gameTitle} · {order.editionLabel}
                      </td>
                      <td className="px-4 py-3 text-zinc-400">
                        {order.channel === 'mpesa' ? 'M-Pesa' : 'Visa / Mastercard'}
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-200 tabular-nums">
                        KSh {order.amountKsh.toLocaleString()}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-medium ${
                            order.status === 'paid'
                              ? 'text-emerald-400'
                              : order.status === 'failed'
                                ? 'text-red-400'
                                : 'text-amber-300'
                          }`}
                        >
                          {order.status.toUpperCase()}
                        </span>
                        <div className="text-[11px] text-zinc-500">{order.paystackStatusText}</div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {order.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => onVerifyOrder(order.reference)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Verify
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 4: Download History */}
      {tab === 'downloads' && (
        <section className="overflow-hidden rounded-xl border border-zinc-800 bg-[#121216]">
          <div className="flex items-center gap-2 border-b border-zinc-800 px-5 py-4">
            <History className="h-4 w-4 text-zinc-400" />
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Download History
            </h2>
          </div>

          {portal.downloads.length === 0 ? (
            <div className="p-8 text-center text-sm text-zinc-400">
              No downloads logged while signed into this account yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Game &amp; Edition</th>
                    <th className="px-4 py-3 font-medium">Platform</th>
                    <th className="px-4 py-3 font-medium">Version</th>
                    <th className="px-4 py-3 font-medium">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {portal.downloads.map((log) => (
                    <tr key={log.id} className="hover:bg-zinc-900/40">
                      <td className="px-4 py-3 font-mono text-zinc-400 tabular-nums">
                        {new Date(log.downloadedAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-zinc-200">
                        {log.gameTitle} · {log.editionLabel}
                      </td>
                      <td className="px-4 py-3 text-zinc-300">{log.platform}</td>
                      <td className="px-4 py-3 font-mono text-zinc-300">v{log.version}</td>
                      <td className="px-4 py-3 text-zinc-400">
                        {log.isDemo ? 'Free Demo' : 'Licensed Full'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
