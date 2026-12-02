import { useState } from 'react';
import { Gamepad2 } from 'lucide-react';

interface GameCoverProps {
  src: string;
  alt: string;
  title: string;
  className?: string;
}

export function GameCover({ src, alt, title, className = '' }: GameCoverProps) {
  const [failed, setFailed] = useState(false);

  const isSvgFallback = !src || src.startsWith('svg:') || failed;

  if (isSvgFallback) {
    return (
      <div
        className={`relative flex flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-zinc-900 via-zinc-950 to-zinc-800 text-zinc-300 ${className}`}
        role="img"
        aria-label={alt}
      >
        <svg
          className="absolute inset-0 h-full w-full opacity-20"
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
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
