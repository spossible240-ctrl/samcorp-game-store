import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
} from 'react';
import {
  Download,
  FlipHorizontal2,
  ImagePlus,
  RotateCcw,
  RotateCw,
  Save,
  Upload,
  X,
} from 'lucide-react';
import type { GameProduct } from '../types';
import { resolveGameArtworkSrc } from '../lib/gameArt';
import { formatUsdPrice } from '../lib/currency';

export type CreativeAspectKey = '16:9' | '1:1' | '16:5' | '4:5';
export type CreativeLayoutKey = 'none' | 'spotlight' | 'editorial' | 'corner';
export type CreativeAccentKey = 'silver' | 'white' | 'amber' | 'emerald';
export type CreativeScaleKey = 'compact' | 'standard' | 'bold';

const ASPECT_PRESETS: Record<
  CreativeAspectKey,
  { label: string; shortLabel: string; width: number; height: number }
> = {
  '16:9': { label: 'Storefront Wide (16:9)', shortLabel: '16:9 Wide', width: 1280, height: 720 },
  '1:1': { label: 'Square Ad Tile (1:1)', shortLabel: '1:1 Square', width: 1080, height: 1080 },
  '16:5': { label: 'Spotlight Banner (16:5)', shortLabel: '16:5 Banner', width: 1280, height: 400 },
  '4:5': { label: 'Vertical Poster (4:5)', shortLabel: '4:5 Portrait', width: 1080, height: 1350 },
};

const LAYOUT_OPTIONS: Array<{ id: CreativeLayoutKey; label: string }> = [
  { id: 'none', label: 'Image Only' },
  { id: 'spotlight', label: 'Spotlight Ad' },
  { id: 'editorial', label: 'Centered Ad' },
  { id: 'corner', label: 'Corner Card' },
];

const ACCENT_PALETTES: Record<
  CreativeAccentKey,
  {
    label: string;
    eyebrow: string;
    headline: string;
    tagline: string;
    ctaBg: string;
    ctaText: string;
    border: string;
    priceColor: string;
  }
> = {
  silver: {
    label: 'Obsidian & Silver',
    eyebrow: '#d4d4d8',
    headline: '#ffffff',
    tagline: '#e4e4e7',
    ctaBg: '#f4f4f5',
    ctaText: '#09090b',
    border: 'rgba(244, 244, 245, 0.28)',
    priceColor: '#f4f4f5',
  },
  white: {
    label: 'High-Contrast White',
    eyebrow: '#e4e4e7',
    headline: '#ffffff',
    tagline: '#f4f4f5',
    ctaBg: '#ffffff',
    ctaText: '#09090b',
    border: 'rgba(255, 255, 255, 0.35)',
    priceColor: '#ffffff',
  },
  amber: {
    label: 'Amber Offer',
    eyebrow: '#fcd34d',
    headline: '#ffffff',
    tagline: '#e4e4e7',
    ctaBg: '#f59e0b',
    ctaText: '#09090b',
    border: 'rgba(245, 158, 11, 0.45)',
    priceColor: '#fde68a',
  },
  emerald: {
    label: 'Emerald Launch',
    eyebrow: '#6ee7b7',
    headline: '#ffffff',
    tagline: '#e4e4e7',
    ctaBg: '#10b981',
    ctaText: '#052e16',
    border: 'rgba(16, 185, 129, 0.45)',
    priceColor: '#a7f3d0',
  },
};

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    let last = lines[maxLines - 1];
    while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

interface ItemImageCreativeModalProps {
  open: boolean;
  game: GameProduct;
  initialImageSrc: string | null;
  initialRole: 'cover' | 'screenshot';
  sourceGalleryUrl: string | null;
  usdRate: number;
  onClose: () => void;
  onSaveImageFile: (
    file: File,
    role: 'cover' | 'screenshot',
    replaceUrl?: string | null
  ) => Promise<void>;
}

export function ItemImageCreativeModal({
  open,
  game,
  initialImageSrc,
  initialRole,
  sourceGalleryUrl,
  usdRate,
  onClose,
  onSaveImageFile,
}: ItemImageCreativeModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(
    null
  );
  const localObjectUrlRef = useRef<string | null>(null);

  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [imageLoadError, setImageLoadError] = useState<string | null>(null);
  const [corsRestricted, setCorsRestricted] = useState(false);

  const [aspect, setAspect] = useState<CreativeAspectKey>('16:9');
  const [layout, setLayout] = useState<CreativeLayoutKey>(
    initialImageSrc ? 'spotlight' : 'spotlight'
  );
  const [accent, setAccent] = useState<CreativeAccentKey>('silver');
  const [textScale, setTextScale] = useState<CreativeScaleKey>('standard');

  // Image transform & tonal adjustments
  const [zoom, setZoom] = useState(100);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(104);
  const [saturation, setSaturation] = useState(102);
  const [scrimOpacity, setScrimOpacity] = useState(65);

  // Ad creative copy
  const [eyebrow, setEyebrow] = useState('');
  const [headline, setHeadline] = useState('');
  const [tagline, setTagline] = useState('');
  const [offerText, setOfferText] = useState('');
  const [ctaLabel, setCtaLabel] = useState('');
  const [showBrandMark, setShowBrandMark] = useState(true);

  const [savingTarget, setSavingTarget] = useState<'replace' | 'cover' | 'gallery' | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const existingItemSources = useMemo(() => {
    const items: Array<{ label: string; src: string }> = [];
    const coverResolved = resolveGameArtworkSrc(game.coverImage, game.id);
    if (coverResolved && !coverResolved.startsWith('svg:')) {
      items.push({ label: 'Current Cover', src: game.coverImage });
    }
    game.screenshots.forEach((shot, index) => {
      const resolved = resolveGameArtworkSrc(shot, game.id);
      if (resolved && !resolved.startsWith('svg:') && !items.some((i) => i.src === shot)) {
        items.push({ label: `Gallery ${index + 1}`, src: shot });
      }
    });
    return items;
  }, [game]);

  const computeDefaultOffer = useCallback(() => {
    const winFull = game.editions.find((e) => e.id === 'windows-full');
    const winLite = game.editions.find((e) => e.id === 'windows-lite');
    if (winFull && winFull.availability === 'available' && winFull.priceKsh > 0) {
      return `${formatUsdPrice(winFull.priceKsh, usdRate, { includeCurrencyCode: true })}${
        winLite && winLite.priceKsh === 0 ? ' · FREE DEMO' : ''
      }`;
    }
    if (winLite && winLite.availability === 'available' && winLite.priceKsh === 0) {
      return 'FREE DEMO AVAILABLE';
    }
    return game.storeChannel === 'apps' ? 'WINDOWS & ANDROID' : 'SAMCORP EDITION';
  }, [game, usdRate]);

  useEffect(() => {
    if (!open) return;

    const initialResolved = initialImageSrc
      ? resolveGameArtworkSrc(initialImageSrc, game.id)
      : '';
    const useInitialImg =
      initialImageSrc && initialResolved && !initialResolved.startsWith('svg:')
        ? initialImageSrc
        : '';

    setSourceUrl(useInitialImg);
    setAspect('16:9');
    setLayout(useInitialImg && sourceGalleryUrl ? 'none' : 'spotlight');
    setAccent('silver');
    setTextScale('standard');
    setZoom(100);
    setOffsetX(0);
    setOffsetY(0);
    setRotation(0);
    setFlipX(false);
    setBrightness(100);
    setContrast(104);
    setSaturation(102);
    setScrimOpacity(65);
    setEyebrow(
      `${game.storeChannel === 'apps' ? 'SAMCORP APP STORE' : 'SAMCORP GAME STORE'} · ${game.category.toUpperCase()}`
    );
    setHeadline(game.title);
    setTagline(game.subtitle || game.shortDescription);
    setOfferText(computeDefaultOffer());
    setCtaLabel(game.storeChannel === 'apps' ? 'Explore App' : 'Play Now');
    setShowBrandMark(true);
    setSaveError(null);
    setImageLoadError(null);
    setCorsRestricted(false);

    return () => {
      if (localObjectUrlRef.current) {
        URL.revokeObjectURL(localObjectUrlRef.current);
        localObjectUrlRef.current = null;
      }
    };
  }, [open, game.id, initialImageSrc, sourceGalleryUrl, computeDefaultOffer, game.storeChannel, game.category, game.title, game.subtitle, game.shortDescription]);

  // Load source image safely for canvas drawing
  useEffect(() => {
    if (!open) return;
    if (!sourceUrl) {
      setLoadedImage(null);
      setImageLoadError(null);
      setCorsRestricted(false);
      return;
    }

    const resolved = sourceUrl.startsWith('blob:')
      ? sourceUrl
      : resolveGameArtworkSrc(sourceUrl, game.id);

    if (!resolved || resolved.startsWith('svg:')) {
      setLoadedImage(null);
      setImageLoadError(null);
      return;
    }

    let cancelled = false;
    setImageLoadError(null);
    setCorsRestricted(false);

    const img = new Image();
    const isExternalHttp =
      /^https?:\/\//i.test(resolved) &&
      typeof window !== 'undefined' &&
      !resolved.startsWith(window.location.origin);

    if (isExternalHttp || resolved.startsWith('/')) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      if (!cancelled) {
        setLoadedImage(img);
      }
    };

    img.onerror = () => {
      if (cancelled) return;
      if (isExternalHttp) {
        // Retry without crossOrigin for visual preview, noting export restriction
        const fallbackImg = new Image();
        fallbackImg.onload = () => {
          if (!cancelled) {
            setLoadedImage(fallbackImg);
            setCorsRestricted(true);
          }
        };
        fallbackImg.onerror = () => {
          if (!cancelled) {
            setLoadedImage(null);
            setImageLoadError('Could not load that image URL into the editor.');
          }
        };
        fallbackImg.src = resolved;
      } else {
        setLoadedImage(null);
        setImageLoadError('Could not load the selected image.');
      }
    };

    img.src = resolved;
    return () => {
      cancelled = true;
    };
  }, [open, sourceUrl, game.id]);

  // Keyboard Escape handler
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingTarget) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, savingTarget, onClose]);

  const drawCreativeToCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const preset = ASPECT_PRESETS[aspect];
    if (canvas.width !== preset.width || canvas.height !== preset.height) {
      canvas.width = preset.width;
      canvas.height = preset.height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = preset.width;
    const H = preset.height;
    ctx.clearRect(0, 0, W, H);

    // 1. Base studio canvas backdrop (black / obsidian / brushed silver grid)
    const baseGrad = ctx.createLinearGradient(0, 0, W, H);
    baseGrad.addColorStop(0, '#09090d');
    baseGrad.addColorStop(0.55, '#131319');
    baseGrad.addColorStop(1, '#09090b');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    if (!loadedImage) {
      // Subtle geometric silver motif for Studio Dark Canvas creatives
      ctx.save();
      ctx.strokeStyle = 'rgba(244, 244, 245, 0.08)';
      ctx.lineWidth = 1.5;
      const step = Math.round(Math.min(W, H) / 8);
      for (let x = step; x < W; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = step; y < H; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      const glow = ctx.createRadialGradient(W * 0.72, H * 0.3, 20, W * 0.72, H * 0.3, W * 0.55);
      glow.addColorStop(0, 'rgba(228, 228, 231, 0.14)');
      glow.addColorStop(1, 'rgba(9, 9, 11, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    } else {
      // 2. Render source image with cover scaling, zoom, pan, rotation, flip, and tone filters
      ctx.save();
      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`;

      const rad = (rotation * Math.PI) / 180;
      const swapped = rotation % 180 !== 0;
      const srcW = swapped ? loadedImage.naturalHeight : loadedImage.naturalWidth;
      const srcH = swapped ? loadedImage.naturalWidth : loadedImage.naturalHeight;

      const coverScale = Math.max(W / Math.max(1, srcW), H / Math.max(1, srcH));
      const finalScale = coverScale * (zoom / 100);

      const panX = (offsetX / 100) * (W * 0.45);
      const panY = (offsetY / 100) * (H * 0.45);

      ctx.translate(W / 2 + panX, H / 2 + panY);
      ctx.rotate(rad);
      ctx.scale(flipX ? -finalScale : finalScale, finalScale);
      ctx.drawImage(
        loadedImage,
        -loadedImage.naturalWidth / 2,
        -loadedImage.naturalHeight / 2
      );
      ctx.restore();
    }

    if (layout === 'none') {
      if (scrimOpacity > 0 && loadedImage) {
        const edgeGrad = ctx.createRadialGradient(
          W / 2,
          H / 2,
          Math.min(W, H) * 0.25,
          W / 2,
          H / 2,
          Math.max(W, H) * 0.75
        );
        edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
        edgeGrad.addColorStop(1, `rgba(0,0,0,${((scrimOpacity * 0.45) / 100).toFixed(3)})`);
        ctx.fillStyle = edgeGrad;
        ctx.fillRect(0, 0, W, H);
      }
      return;
    }

    // 3. Contrast Scrim & Editorial Product Ad Creative Composition
    const palette = ACCENT_PALETTES[accent];
    const scrimFactor = Math.max(0, Math.min(1, scrimOpacity / 100));
    const unit = Math.min(W, H);
    const scaleMult = textScale === 'compact' ? 0.86 : textScale === 'bold' ? 1.15 : 1;
    const padX = Math.round(W * 0.055);
    const padY = Math.round(H * 0.08);

    if (layout === 'spotlight') {
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, `rgba(9, 9, 12, ${(scrimFactor * 0.28).toFixed(3)})`);
      grad.addColorStop(0.42, `rgba(9, 9, 12, ${(scrimFactor * 0.45).toFixed(3)})`);
      grad.addColorStop(1, `rgba(9, 9, 12, ${Math.min(0.95, scrimFactor * 0.92 + 0.12).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Subtle hairline framing border
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 2;
      ctx.strokeRect(18, 18, W - 36, H - 36);

      if (showBrandMark) {
        ctx.fillStyle = 'rgba(244, 244, 245, 0.85)';
        ctx.font = `600 ${Math.round(unit * 0.028)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText('SAMCORP INTERACTIVE', padX, Math.max(46, padY));
      }

      const headlineSize = Math.round(Math.min(unit * 0.095, W * 0.058) * scaleMult);
      const taglineSize = Math.round(headlineSize * 0.42);
      const eyebrowSize = Math.round(headlineSize * 0.28);

      const contentWidth = Math.round(W * 0.64);
      ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const headlineLines = wrapCanvasText(ctx, headline || game.title, contentWidth, 2);

      ctx.font = `400 ${taglineSize}px "DM Sans", system-ui, sans-serif`;
      const taglineLines = tagline ? wrapCanvasText(ctx, tagline, contentWidth, 2) : [];

      const lineH = Math.round(headlineSize * 1.12);
      const tagLineH = Math.round(taglineSize * 1.35);
      const totalCopyHeight =
        (eyebrow ? eyebrowSize * 1.8 : 0) +
        headlineLines.length * lineH +
        (taglineLines.length > 0 ? taglineLines.length * tagLineH + 14 : 0);

      let cursorY = H - padY - totalCopyHeight;

      if (eyebrow.trim()) {
        ctx.fillStyle = palette.eyebrow;
        ctx.font = `600 ${eyebrowSize}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'left';
        ctx.fillText(eyebrow.trim(), padX, cursorY);
        cursorY += Math.round(eyebrowSize * 1.65);
      }

      ctx.fillStyle = palette.headline;
      ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      for (const line of headlineLines) {
        ctx.fillText(line, padX, cursorY);
        cursorY += lineH;
      }

      if (taglineLines.length > 0) {
        cursorY += 6;
        ctx.fillStyle = palette.tagline;
        ctx.font = `400 ${taglineSize}px "DM Sans", system-ui, sans-serif`;
        for (const line of taglineLines) {
          ctx.fillText(line, padX, cursorY);
          cursorY += tagLineH;
        }
      }

      // Right-aligned offer & CTA block
      const rightAnchorX = W - padX;
      let rightY = H - padY;

      if (ctaLabel.trim()) {
        const btnFontSize = Math.round(Math.max(16, unit * 0.032) * scaleMult);
        ctx.font = `700 ${btnFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        const textW = ctx.measureText(ctaLabel.trim()).width;
        const btnW = Math.round(textW + btnFontSize * 2.4);
        const btnH = Math.round(btnFontSize * 2.2);
        const btnX = rightAnchorX - btnW;
        const btnY = rightY - btnH;

        ctx.fillStyle = palette.ctaBg;
        drawRoundedRectPath(ctx, btnX, btnY, btnW, btnH, 10);
        ctx.fill();

        ctx.fillStyle = palette.ctaText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ctaLabel.trim(), btnX + btnW / 2, btnY + btnH / 2 + 1);
        ctx.textBaseline = 'alphabetic';
        rightY = btnY - 14;
      }

      if (offerText.trim()) {
        const offerSize = Math.round(Math.max(16, unit * 0.033) * scaleMult);
        ctx.fillStyle = palette.priceColor;
        ctx.font = `700 ${offerSize}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'right';
        ctx.fillText(offerText.trim(), rightAnchorX, rightY);
      }
      ctx.textAlign = 'left';
    } else if (layout === 'editorial') {
      const radial = ctx.createRadialGradient(
        W / 2,
        H / 2,
        unit * 0.1,
        W / 2,
        H / 2,
        Math.max(W, H) * 0.72
      );
      radial.addColorStop(0, `rgba(9, 9, 12, ${(scrimFactor * 0.68).toFixed(3)})`);
      radial.addColorStop(1, `rgba(9, 9, 12, ${Math.min(0.94, scrimFactor * 0.92 + 0.1).toFixed(3)})`);
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 2;
      ctx.strokeRect(20, 20, W - 40, H - 40);

      const centerX = W / 2;
      ctx.textAlign = 'center';

      if (showBrandMark) {
        ctx.fillStyle = 'rgba(244, 244, 245, 0.85)';
        ctx.font = `600 ${Math.round(unit * 0.028)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillText('SAMCORP INTERACTIVE', centerX, Math.max(54, padY));
      }

      const headlineSize = Math.round(Math.min(unit * 0.105, W * 0.064) * scaleMult);
      const taglineSize = Math.round(headlineSize * 0.4);
      const eyebrowSize = Math.round(headlineSize * 0.26);
      const maxTextW = Math.round(W * 0.82);

      ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const headlineLines = wrapCanvasText(ctx, headline || game.title, maxTextW, 2);

      ctx.font = `400 ${taglineSize}px "DM Sans", system-ui, sans-serif`;
      const taglineLines = tagline ? wrapCanvasText(ctx, tagline, maxTextW, 2) : [];

      const lineH = Math.round(headlineSize * 1.12);
      const tagH = Math.round(taglineSize * 1.35);
      const ctaH = ctaLabel.trim() ? Math.round(unit * 0.075 * scaleMult) : 0;
      const totalH =
        (eyebrow.trim() ? eyebrowSize * 1.8 : 0) +
        headlineLines.length * lineH +
        taglineLines.length * tagH +
        (offerText.trim() ? taglineSize * 1.8 : 0) +
        (ctaH > 0 ? ctaH + 20 : 0);

      let y = Math.max(Math.round(H * 0.22), Math.round((H - totalH) / 2 + eyebrowSize));

      if (eyebrow.trim()) {
        ctx.fillStyle = palette.eyebrow;
        ctx.font = `600 ${eyebrowSize}px "JetBrains Mono", monospace`;
        ctx.fillText(eyebrow.trim(), centerX, y);
        y += Math.round(eyebrowSize * 1.7);
      }

      ctx.fillStyle = palette.headline;
      ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      for (const line of headlineLines) {
        ctx.fillText(line, centerX, y);
        y += lineH;
      }

      if (taglineLines.length > 0) {
        y += 6;
        ctx.fillStyle = palette.tagline;
        ctx.font = `400 ${taglineSize}px "DM Sans", system-ui, sans-serif`;
        for (const line of taglineLines) {
          ctx.fillText(line, centerX, y);
          y += tagH;
        }
      }

      if (offerText.trim()) {
        y += 14;
        ctx.fillStyle = palette.priceColor;
        ctx.font = `700 ${Math.round(taglineSize * 1.05)}px "JetBrains Mono", monospace`;
        ctx.fillText(offerText.trim(), centerX, y);
        y += Math.round(taglineSize * 1.3);
      }

      if (ctaLabel.trim()) {
        y += 14;
        const btnFontSize = Math.round(Math.max(16, unit * 0.032) * scaleMult);
        ctx.font = `700 ${btnFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        const btnW = Math.round(ctx.measureText(ctaLabel.trim()).width + btnFontSize * 2.6);
        const btnH = Math.round(btnFontSize * 2.15);
        const btnX = centerX - btnW / 2;

        ctx.fillStyle = palette.ctaBg;
        drawRoundedRectPath(ctx, btnX, y, btnW, btnH, 10);
        ctx.fill();

        ctx.fillStyle = palette.ctaText;
        ctx.textBaseline = 'middle';
        ctx.fillText(ctaLabel.trim(), centerX, y + btnH / 2 + 1);
        ctx.textBaseline = 'alphabetic';
      }

      ctx.textAlign = 'left';
    } else if (layout === 'corner') {
      if (scrimOpacity > 0 && loadedImage) {
        const subtleGrad = ctx.createLinearGradient(0, 0, 0, H);
        subtleGrad.addColorStop(0, 'rgba(9,9,12,0.05)');
        subtleGrad.addColorStop(1, `rgba(9,9,12,${(scrimFactor * 0.55).toFixed(3)})`);
        ctx.fillStyle = subtleGrad;
        ctx.fillRect(0, 0, W, H);
      }

      const cardW = Math.min(Math.round(W * 0.58), 660);
      const headlineSize = Math.round(Math.min(unit * 0.075, W * 0.045) * scaleMult);
      const taglineSize = Math.round(headlineSize * 0.44);
      const eyebrowSize = Math.round(headlineSize * 0.3);

      ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const headlineLines = wrapCanvasText(ctx, headline || game.title, cardW - 56, 2);

      ctx.font = `400 ${taglineSize}px "DM Sans", system-ui, sans-serif`;
      const taglineLines = tagline ? wrapCanvasText(ctx, tagline, cardW - 56, 2) : [];

      const cardH =
        46 +
        (eyebrow.trim() ? eyebrowSize * 1.7 : 0) +
        headlineLines.length * Math.round(headlineSize * 1.15) +
        taglineLines.length * Math.round(taglineSize * 1.35) +
        (offerText.trim() || ctaLabel.trim() ? Math.round(headlineSize * 1.15) : 0);

      const cardX = Math.round(W * 0.04);
      const cardY = H - Math.round(H * 0.06) - cardH;

      ctx.fillStyle = 'rgba(10, 10, 14, 0.88)';
      drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.fill();

      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.5;
      drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.stroke();

      let y = cardY + 34;
      const textX = cardX + 28;

      if (eyebrow.trim()) {
        ctx.fillStyle = palette.eyebrow;
        ctx.font = `600 ${eyebrowSize}px "JetBrains Mono", monospace`;
        ctx.fillText(eyebrow.trim(), textX, y);
        y += Math.round(eyebrowSize * 1.65);
      }

      ctx.fillStyle = palette.headline;
      ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      for (const line of headlineLines) {
        ctx.fillText(line, textX, y);
        y += Math.round(headlineSize * 1.15);
      }

      if (taglineLines.length > 0) {
        y += 4;
        ctx.fillStyle = palette.tagline;
        ctx.font = `400 ${taglineSize}px "DM Sans", system-ui, sans-serif`;
        for (const line of taglineLines) {
          ctx.fillText(line, textX, y);
          y += Math.round(taglineSize * 1.35);
        }
      }

      if (offerText.trim() || ctaLabel.trim()) {
        y += Math.round(headlineSize * 0.7);
        if (ctaLabel.trim()) {
          const btnFont = Math.round(taglineSize * 0.95);
          ctx.font = `700 ${btnFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
          const bw = Math.round(ctx.measureText(ctaLabel.trim()).width + btnFont * 2);
          const bh = Math.round(btnFont * 2.1);
          ctx.fillStyle = palette.ctaBg;
          drawRoundedRectPath(ctx, textX, y - bh + 8, bw, bh, 8);
          ctx.fill();
          ctx.fillStyle = palette.ctaText;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ctaLabel.trim(), textX + bw / 2, y - bh / 2 + 9);
          ctx.textBaseline = 'alphabetic';
          ctx.textAlign = 'left';

          if (offerText.trim()) {
            ctx.fillStyle = palette.priceColor;
            ctx.font = `700 ${btnFont}px "JetBrains Mono", monospace`;
            ctx.fillText(offerText.trim(), textX + bw + 18, y);
          }
        } else if (offerText.trim()) {
          ctx.fillStyle = palette.priceColor;
          ctx.font = `700 ${Math.round(taglineSize)}px "JetBrains Mono", monospace`;
          ctx.fillText(offerText.trim(), textX, y);
        }
      }

      if (showBrandMark) {
        ctx.fillStyle = 'rgba(244, 244, 245, 0.85)';
        ctx.font = `600 ${Math.round(unit * 0.026)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText('SAMCORP INTERACTIVE', W - cardX, Math.max(42, Math.round(H * 0.07)));
        ctx.textAlign = 'left';
      }
    }
  }, [
    aspect,
    loadedImage,
    brightness,
    contrast,
    saturation,
    rotation,
    zoom,
    offsetX,
    offsetY,
    flipX,
    layout,
    scrimOpacity,
    accent,
    textScale,
    showBrandMark,
    eyebrow,
    headline,
    tagline,
    offerText,
    ctaLabel,
    game.title,
  ]);

  useEffect(() => {
    if (!open) return;
    drawCreativeToCanvas();
  }, [open, drawCreativeToCanvas]);

  if (!open) return null;

  function handleUploadLocalSource(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (localObjectUrlRef.current) {
      URL.revokeObjectURL(localObjectUrlRef.current);
    }
    const objUrl = URL.createObjectURL(file);
    localObjectUrlRef.current = objUrl;
    setSourceUrl(objUrl);
    setZoom(100);
    setOffsetX(0);
    setOffsetY(0);
    setRotation(0);
    setFlipX(false);
    setSaveError(null);
  }

  function handleCanvasPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    if (!loadedImage) return;
    dragOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      offsetX,
      offsetY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleCanvasPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    if (!dragOriginRef.current || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxPct = ((e.clientX - dragOriginRef.current.x) / rect.width) * 180;
    const dyPct = ((e.clientY - dragOriginRef.current.y) / rect.height) * 180;
    setOffsetX(Math.max(-100, Math.min(100, Math.round(dragOriginRef.current.offsetX + dxPct))));
    setOffsetY(Math.max(-100, Math.min(100, Math.round(dragOriginRef.current.offsetY + dyPct))));
  }

  function handleCanvasPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    if (dragOriginRef.current) {
      dragOriginRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  }

  function handleResetFraming() {
    setZoom(100);
    setOffsetX(0);
    setOffsetY(0);
    setRotation(0);
    setFlipX(false);
    setBrightness(100);
    setContrast(104);
    setSaturation(102);
    setScrimOpacity(65);
  }

  async function renderCanvasPngFile(): Promise<File> {
    drawCreativeToCanvas();
    const canvas = canvasRef.current;
    if (!canvas) {
      throw new Error('Creative canvas is not ready.');
    }
    if (corsRestricted) {
      throw new Error(
        'This external image URL blocks browser pixel export. Upload the image file directly from your device to edit and save it.'
      );
    }

    const blob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob((result) => resolve(result), 'image/png', 0.96);
      } catch (err) {
        reject(err);
      }
    });

    if (!blob) {
      throw new Error('Failed to render PNG image from editor canvas.');
    }

    const safeSlug = (game.slug || game.id || 'item').replace(/[^a-z0-9-_]/gi, '-').toLowerCase();
    return new File([blob], `${safeSlug}-creative-${Date.now()}.png`, { type: 'image/png' });
  }

  async function handleSave(target: 'replace' | 'cover' | 'gallery') {
    setSaveError(null);
    setSavingTarget(target);
    try {
      const file = await renderCanvasPngFile();
      if (target === 'cover') {
        await onSaveImageFile(file, 'cover');
      } else if (target === 'replace' && sourceGalleryUrl) {
        await onSaveImageFile(file, 'screenshot', sourceGalleryUrl);
      } else {
        await onSaveImageFile(file, 'screenshot');
      }
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save edited image.');
    } finally {
      setSavingTarget(null);
    }
  }

  async function handleDownloadPng() {
    setSaveError(null);
    try {
      const file = await renderCanvasPngFile();
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to download PNG.');
    }
  }

  const preset = ASPECT_PRESETS[aspect];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="creative-editor-title"
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#0d0d11] shadow-2xl">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="creative-editor-title"
              className="truncate font-display text-base font-semibold text-white"
            >
              Image &amp; Product Ad Creative Studio — {game.title}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {game.storeChannel === 'apps' ? 'SAMCORP App Store' : 'SAMCORP Game Store'} ·{' '}
              <span className="font-mono tabular-nums">
                {preset.width}×{preset.height}px PNG
              </span>{' '}
              · Drag image to reposition
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={Boolean(savingTarget)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export PNG
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={Boolean(savingTarget)}
              aria-label="Close creative editor"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Workspace Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          {/* Left: Interactive Canvas Preview & Framing Bar */}
          <div className="flex flex-col justify-between gap-4 border-b border-zinc-800 bg-[#09090c] p-4 sm:p-6 lg:col-span-7 lg:border-b-0 lg:border-r">
            {/* Aspect Ratio Selector */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-[#121216] p-1">
                {(Object.keys(ASPECT_PRESETS) as CreativeAspectKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAspect(key)}
                    className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      aspect === key
                        ? 'bg-zinc-100 text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {ASPECT_PRESETS[key].shortLabel}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleResetFraming}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Framing
              </button>
            </div>

            {/* Canvas Stage */}
            <div className="flex flex-1 items-center justify-center rounded-xl border border-zinc-800/80 bg-[#050507] p-3 sm:p-4">
              <canvas
                ref={canvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                className={`max-h-[430px] w-auto max-w-full rounded-lg border border-zinc-800 shadow-lg ${
                  loadedImage ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                }`}
              />
            </div>

            {(imageLoadError || corsRestricted || saveError) && (
              <div className="rounded-lg border border-amber-900/70 bg-amber-950/35 px-3.5 py-2.5 text-xs text-amber-200">
                {saveError ||
                  imageLoadError ||
                  'External URL restricts canvas pixel export. Pick a local image file below to upload and edit cleanly.'}
              </div>
            )}

            {/* Background Image Source Switcher & Quick Transform */}
            <div className="space-y-3 rounded-xl border border-zinc-800 bg-[#121216] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">Background Layer</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    disabled={!loadedImage}
                    title="Rotate 90°"
                    className="inline-flex min-h-[30px] items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <RotateCw className="h-3 w-3" />
                    Rotate
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipX((f) => !f)}
                    disabled={!loadedImage}
                    title="Flip Horizontal"
                    className="inline-flex min-h-[30px] items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <FlipHorizontal2 className="h-3 w-3" />
                    Flip
                  </button>
                  <label className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-zinc-800">
                    <ImagePlus className="h-3 w-3" />
                    Use Device Photo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif"
                      onChange={handleUploadLocalSource}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSourceUrl('')}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    sourceUrl === ''
                      ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  Obsidian Studio Canvas
                </button>
                {existingItemSources.map((srcItem, idx) => (
                  <button
                    key={`${srcItem.src}-${idx}`}
                    type="button"
                    onClick={() => setSourceUrl(srcItem.src)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      sourceUrl === srcItem.src
                        ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {srcItem.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Ad Creative Copy, Layout & Adjustments Inspector */}
          <div className="space-y-5 p-4 sm:p-5 lg:col-span-5">
            {/* Layout Mode */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-zinc-200">
                Product Ad Creative Layout
              </label>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2">
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLayout(opt.id)}
                    className={`min-h-[34px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      layout === opt.id
                        ? 'border-zinc-200 bg-zinc-100 text-zinc-950 font-semibold'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Ad Creative Copy Inputs (when overlay active) */}
            {layout !== 'none' && (
              <div className="space-y-3 border-t border-zinc-800 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">Ad Creative Copy</span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400">
                    <input
                      type="checkbox"
                      checked={showBrandMark}
                      onChange={(e) => setShowBrandMark(e.target.checked)}
                      className="rounded border-zinc-700 bg-zinc-950"
                    />
                    Show SAMCORP Mark
                  </label>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Eyebrow / Campaign Kicker
                  </label>
                  <input
                    type="text"
                    value={eyebrow}
                    onChange={(e) => setEyebrow(e.target.value)}
                    placeholder="e.g. SAMCORP GAME STORE · NEW RELEASE"
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Headline</label>
                  <input
                    type="text"
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder={game.title}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Tagline / Value Proposition
                  </label>
                  <textarea
                    rows={2}
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="Highlight key platform or gameplay benefit..."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      Offer / Price Text
                    </label>
                    <input
                      type="text"
                      value={offerText}
                      onChange={(e) => setOfferText(e.target.value)}
                      placeholder="$1.55 USD · FREE DEMO"
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">
                      CTA Button Text
                    </label>
                    <input
                      type="text"
                      value={ctaLabel}
                      onChange={(e) => setCtaLabel(e.target.value)}
                      placeholder="Play Free Demo"
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Accent Theme</label>
                    <select
                      value={accent}
                      onChange={(e) => setAccent(e.target.value as CreativeAccentKey)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100"
                    >
                      {(Object.keys(ACCENT_PALETTES) as CreativeAccentKey[]).map((key) => (
                        <option key={key} value={key}>
                          {ACCENT_PALETTES[key].label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Type Scale</label>
                    <select
                      value={textScale}
                      onChange={(e) => setTextScale(e.target.value as CreativeScaleKey)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100"
                    >
                      <option value="compact">Compact</option>
                      <option value="standard">Standard</option>
                      <option value="bold">Bold Display</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Image Framing & Tone Sliders */}
            <div className="space-y-3 border-t border-zinc-800 pt-4">
              <span className="block text-xs font-semibold text-zinc-200">
                Image Adjustments &amp; Contrast Scrim
              </span>

              <div className="space-y-2.5">
                {loadedImage && (
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                      <span>Zoom</span>
                      <span className="font-mono tabular-nums">{zoom}%</span>
                    </div>
                    <input
                      type="range"
                      min={100}
                      max={220}
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      className="w-full accent-zinc-100"
                    />
                  </div>
                )}

                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-zinc-400">
                    <span>Dark Scrim / Vignette</span>
                    <span className="font-mono tabular-nums">{scrimOpacity}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={95}
                    value={scrimOpacity}
                    onChange={(e) => setScrimOpacity(Number(e.target.value))}
                    className="w-full accent-zinc-100"
                  />
                </div>

                {loadedImage && (
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                        <span>Bright</span>
                        <span className="font-mono tabular-nums">{brightness}%</span>
                      </div>
                      <input
                        type="range"
                        min={60}
                        max={150}
                        value={brightness}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                        className="w-full accent-zinc-100"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                        <span>Contrast</span>
                        <span className="font-mono tabular-nums">{contrast}%</span>
                      </div>
                      <input
                        type="range"
                        min={60}
                        max={160}
                        value={contrast}
                        onChange={(e) => setContrast(Number(e.target.value))}
                        className="w-full accent-zinc-100"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[10px] text-zinc-400">
                        <span>Color</span>
                        <span className="font-mono tabular-nums">{saturation}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={160}
                        value={saturation}
                        onChange={(e) => setSaturation(Number(e.target.value))}
                        className="w-full accent-zinc-100"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Save Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 bg-[#121216] px-5 py-3.5">
          <span className="text-xs text-zinc-400">
            Saves directly as a crisp PNG into SAMCORP media storage for this listing.
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {sourceGalleryUrl && (
              <button
                type="button"
                disabled={Boolean(savingTarget)}
                onClick={() => handleSave('replace')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-600 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-100 transition-colors hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="h-3.5 w-3.5" />
                {savingTarget === 'replace' ? 'Saving...' : 'Save & Replace Gallery Image'}
              </button>
            )}

            <button
              type="button"
              disabled={Boolean(savingTarget)}
              onClick={() => handleSave('gallery')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap ${
                initialRole === 'screenshot' && !sourceGalleryUrl
                  ? 'bg-zinc-100 text-zinc-950 hover:bg-white'
                  : 'border border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              {savingTarget === 'gallery' ? 'Saving...' : 'Add to Gallery'}
            </button>

            <button
              type="button"
              disabled={Boolean(savingTarget)}
              onClick={() => handleSave('cover')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap ${
                initialRole === 'cover' || sourceGalleryUrl
                  ? 'bg-zinc-100 text-zinc-950 hover:bg-white'
                  : 'border border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              {savingTarget === 'cover' ? 'Saving...' : 'Save as Cover Image'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
