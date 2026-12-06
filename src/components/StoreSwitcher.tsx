import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, Gamepad2, LayoutGrid } from 'lucide-react';

export type StoreMode = 'games' | 'apps';

interface StoreOption {
  id: StoreMode;
  title: string;
  headerLabel: string;
  description: string;
}

const STORE_OPTIONS: StoreOption[] = [
  {
    id: 'games',
    title: 'GAME STORE',
    headerLabel: 'SAMCORP GAME STORE',
    description: 'Games, racing and digital gaming products.',
  },
  {
    id: 'apps',
    title: 'APP STORE',
    headerLabel: 'SAMCORP APP STORE',
    description: 'Android and Windows applications.',
  },
];

interface StoreSwitcherProps {
  activeStore: StoreMode;
  onSelectStore: (store: StoreMode) => void;
}

export function StoreSwitcher({ activeStore, onSelectStore }: StoreSwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const prefersReducedMotion = useReducedMotion();

  const activeOption = STORE_OPTIONS.find((o) => o.id === activeStore) || STORE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleDocumentKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleDocumentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleDocumentKeyDown);
    };
  }, [open]);

  function openMenuWithFocus(index: number) {
    setOpen(true);
    requestAnimationFrame(() => {
      optionRefs.current[index]?.focus();
    });
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      if (event.key === 'ArrowDown' || !open) {
        event.preventDefault();
        const activeIdx = Math.max(
          0,
          STORE_OPTIONS.findIndex((o) => o.id === activeStore)
        );
        openMenuWithFocus(activeIdx);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openMenuWithFocus(STORE_OPTIONS.length - 1);
    }
  }

  function handleOptionKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, idx: number) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      optionRefs.current[(idx + 1) % STORE_OPTIONS.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      optionRefs.current[(idx - 1 + STORE_OPTIONS.length) % STORE_OPTIONS.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      optionRefs.current[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      optionRefs.current[STORE_OPTIONS.length - 1]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  function handleChoose(store: StoreMode) {
    setOpen(false);
    onSelectStore(store);
    triggerRef.current?.focus();
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Switch SAMCORP store. Currently viewing ${activeOption.headerLabel}`}
        className={`group flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 py-1.5 font-display text-sm font-bold tracking-[0.06em] text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-zinc-300 sm:gap-2 sm:px-2.5 sm:text-lg sm:tracking-[0.08em] ${
          open ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'
        }`}
      >
        <span className="truncate max-w-[190px] sm:max-w-none">{activeOption.headerLabel}</span>
        <ChevronDown
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 group-hover:text-white ${
            open ? 'rotate-180 text-white' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={menuId}
            role="menu"
            aria-label="SAMCORP store switcher"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -6, scale: 0.98 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="absolute left-0 top-full z-50 mt-2 w-[min(21rem,calc(100vw-2rem))] rounded-xl border border-white/[0.14] bg-[#0e0e13] p-2 shadow-[0_24px_56px_-14px_rgba(0,0,0,0.95)] backdrop-blur-xl"
          >
            <div className="px-2.5 pb-1.5 pt-1 text-[11px] font-medium tracking-[0.06em] text-zinc-400">
              Select SAMCORP Storefront
            </div>

            <div className="space-y-1">
              {STORE_OPTIONS.map((option, idx) => {
                const isActive = option.id === activeStore;
                return (
                  <button
                    key={option.id}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => handleChoose(option.id)}
                    onKeyDown={(e) => handleOptionKeyDown(e, idx)}
                    className={`flex min-h-[52px] w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-zinc-300 ${
                      isActive
                        ? 'border-white/[0.22] bg-[#191921] text-white'
                        : 'border-transparent bg-transparent text-zinc-300 hover:border-white/[0.08] hover:bg-white/[0.04] hover:text-white'
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                        isActive
                          ? 'border-white/[0.2] bg-zinc-100 text-zinc-950'
                          : 'border-white/[0.1] bg-[#14141a] text-zinc-300'
                      }`}
                    >
                      {option.id === 'games' ? (
                        <Gamepad2 className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display text-xs font-bold tracking-[0.08em] text-white">
                          {option.title}
                        </span>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-200">
                            <Check className="h-3.5 w-3.5 text-white" aria-hidden="true" />
                            Active
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
                        {option.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
