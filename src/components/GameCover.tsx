import { useEffect, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import { resolveGameArtworkSrc } from '../lib/gameArt';

interface GameCoverProps {
  src: string;
  alt: string;
  title: string;
  gameId?: string;
  className?: string;
  loading?: 'eager' | 'lazy';
}

export function GameCover({
  src,
  alt,
  title,
  gameId,
  className = '',
  loading = 'eager',
}: GameCoverProps) {
  const resolvedSrc = resolveGameArtworkSrc(src, gameId);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [resolvedSrc]);

  const isSvgFallback = !resolvedSrc || resolvedSrc.startsWith('svg:') || failed;

  if (isSvgFallback) {
    return (
      <div
        className={`relative flex flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-zinc-900 via-zinc-950 to-zinc-800 text-zinc-300 ${className}`}
        role="img"
        aria-label={alt}
      >
        <svg
          className="absolute inset-0 h-full w-full opacity-25"
          viewBox="0 0 400 300"
          fill="none"
          aria-hidden="true"
        >
          <path d="M0 240L160 80L260 180L400 40" stroke="url(#silverLine)" strokeWidth="1.5" />
          <path d="M0 270L200 70L310 180L400 90" stroke="#71717a" strokeWidth="1" />
          <circle cx="200" cy="150" r="88" stroke="#52525b" strokeWidth="1" strokeDasharray="4 6" />
          <defs>
            <linearGradient id="silverLine" x1="0" y1="0" x2="400" y2="300" gradientUnits="userSpaceOnUse">
              <stop stopColor="#f4f4f5" />
              <stop offset="1" stopColor="#52525b" />
            </linearGradient>
          </defs>
        </svg>
        <Gamepad2 className="relative z-10 mb-2 h-8 w-8 text-zinc-400" />
        <span className="relative z-10 px-4 text-center font-display text-sm font-semibold tracking-wide text-zinc-200">
          {title}
        </span>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-zinc-950">
      {!loaded && <div className="samcorp-skeleton absolute inset-0" aria-hidden="true" />}
      <img
        src={resolvedSrc}
        alt={alt}
        loading={loading}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`${className} transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
}
