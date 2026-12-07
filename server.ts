import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import {
  hashPassword,
  signAuthToken,
  signDownloadToken,
  verifyAuthToken,
  verifyDownloadToken,
  verifyPassword,
  verifyPaystackSignature,
} from './server/crypto.ts';
import type { SessionClaims } from './server/crypto.ts';
import { readDb, resolveMediaFilePath, resolvePrivateBuildPath, writeDb } from './server/store.ts';
import {
  abortR2MultipartUpload,
  checkR2BucketConnectivity,
  completeR2MultipartUpload,
  createR2PresignedDownloadUrl,
  deleteBuildFromR2,
  getLiveR2ConfigStatus,
  getR2ConfigStatus,
  getR2Object,
  initiateR2MultipartUpload,
  runR2RoundTripTest,
  uploadBuildToR2,
  uploadR2MultipartPart,
} from './server/r2.ts';
import type { R2MultipartPart } from './server/r2.ts';
import {
  AdminPasscodeError,
  getLocalAdminPasscodeMeta,
  rotateLocalAdminPasscode,
  verifyCloudflareManagementIntegration,
  verifyEnvPasscode,
} from './server/adminAuth.ts';
import {
  convertKshToUsdString,
  createPayPalOrder,
  getPayPalAccessToken,
  getPayPalConfig,
  getPaystackInitializeChannels,
  getPaystackKeyMode,
  inspectPaymentCapabilities,
  isPaystackChannel,
  verifyAndCapturePayPalOrder,
  verifyPayPalWebhookSignature,
} from './server/payments.ts';
import type {
  AdminCustomerSummary,
  Announcement,
  CatalogCategory,
  EditionKey,
  GameProduct,
  PaymentChannel,
  StoreChannel,
} from './src/types.ts';

interface AuthenticatedRequest extends Request {
  auth?: SessionClaims;
}

function isSafeMediaUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('..')) return false;
  if (
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/api/media/') ||
    trimmed.startsWith('svg:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function detectSafeImageType(
  bytes: Buffer | Uint8Array
): { ext: 'png' | 'jpg' | 'webp' | 'avif'; contentType: string } | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    ((bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 && bytes[11] === 0x66) ||
      (bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 && bytes[11] === 0x73))
  ) {
    return { ext: 'avif', contentType: 'image/avif' };
  }
  return null;
}

function getImageMimeFromFileName(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return null;
}

function parseManagedMediaUrl(
  url: string
): { gameId: string; fileName: string; objectKey: string; contentType: string } | null {
  if (!url || url.includes('..')) return null;
  const match = url.match(/^\/api\/media\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/);
  if (!match) return null;
  const [, gameId, fileName] = match;
  const contentType = getImageMimeFromFileName(fileName);
  if (!contentType) return null;
  return {
    gameId,
    fileName,
    objectKey: `media/${gameId}/${fileName}`,
    contentType,
  };
}

async function deleteManagedMediaObjectIfUnused(
  dbGames: GameProduct[],
  mediaUrl: string
): Promise<void> {
  const parsed = parseManagedMediaUrl(mediaUrl);
  if (!parsed) return;
  const stillReferenced = dbGames.some(
    (g) => g.coverImage === mediaUrl || g.heroImage === mediaUrl || g.screenshots.includes(mediaUrl)
  );
  if (stillReferenced) return;

  const localPath = resolveMediaFilePath(parsed.gameId, parsed.fileName);
  if (localPath && fs.existsSync(localPath)) {
    fs.unlinkSync(localPath);
  }
  if (getR2ConfigStatus().connected) {
    await deleteBuildFromR2(parsed.objectKey).catch(() => {});
  }
}

const GAME_CATEGORIES = ['Racing', 'Action', 'Tactical', 'Simulation'] as const;
const APP_CATEGORIES = [
  'Productivity',
  'Utilities',
  'Developer Tools',
  'Media & Audio',
  'System Security',
] as const;
const ALL_CATALOG_CATEGORIES = [...GAME_CATEGORIES, ...APP_CATEGORIES] as const;

function sanitizeGameForPublic(game: GameProduct): GameProduct {
  return {
    ...game,
    editions: game.editions.map((ed) => ({
      ...ed,
      fileName: null, // Never expose private storage filenames publicly
      r2ObjectKey: null, // Never expose private Cloudflare R2 object keys publicly
    })),
  };
}

function formatFileSizeLabel(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function decodeHeaderParam(value: string | string[] | undefined): string {
  if (!value) return '';
  const raw = Array.isArray(value) ? value[0] : value;
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function validatePlatformBuildFile(
  platform: 'Windows' | 'Android',
  rawFileName: string
):
  | { ok: true; cleanBase: string; contentType: string }
  | { ok: false; error: string } {
  const cleanBase = path.basename(rawFileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleanBase || cleanBase === '.' || cleanBase === '..') {
    return { ok: false, error: 'Invalid build filename.' };
  }
  const ext = path.extname(cleanBase).toLowerCase();
  if (platform === 'Windows' && ext !== '.zip') {
    return {
      ok: false,
      error: 'Windows builds must be packaged as a .zip archive.',
    };
  }
  if (platform === 'Android' && ext !== '.apk') {
    return {
      ok: false,
      error: 'Android builds must be packaged as an .apk file.',
    };
  }
  return {
    ok: true,
    cleanBase,
    contentType:
      platform === 'Windows'
        ? 'application/zip'
        : 'application/vnd.android.package-archive',
  };
}

function isValidEditionR2Key(
  objectKey: string,
  gameId: string,
  editionId: string
): boolean {
  const prefix = `builds/${gameId}/${editionId}/`;
  return (
    objectKey.startsWith(prefix) &&
    objectKey.length > prefix.length &&
    !objectKey.includes('..') &&
    /^[a-zA-Z0-9._/-]+$/.test(objectKey)
  );
}

function applyUploadedBuildToEdition(params: {
  game: GameProduct;
  edition: GameProduct['editions'][number];
  cleanBase: string;
  sizeBytes: number;
  r2ObjectKey: string;
  checksumSha256: string | null;
  versionInput: string;
  releaseDateInput: string;
  releaseNotesInput: string;
  availabilityInput: string;
  priceInput: string | number | undefined;
}): void {
  const { game, edition } = params;
  const now = new Date().toISOString();
  const nextVersion =
    params.versionInput && params.versionInput !== 'Coming Soon'
      ? params.versionInput
      : edition.version === 'Coming Soon'
        ? '1.0.0'
        : edition.version;

  edition.fileName = params.cleanBase;
  edition.fileSizeBytes = params.sizeBytes;
  edition.fileSizeLabel = formatFileSizeLabel(params.sizeBytes);
  edition.storageProvider = 'cloudflare-r2';
  edition.r2ObjectKey = params.r2ObjectKey;
  edition.hasUploadedBuild = true;
  edition.isDemoBuild = false;
  edition.checksumSha256 = params.checksumSha256;
  edition.version = nextVersion;
  edition.releaseDate = params.releaseDateInput || now.slice(0, 10);
  if (params.releaseNotesInput) {
    edition.releaseNotes = params.releaseNotesInput;
  }
  edition.availability =
    params.availabilityInput === 'coming-soon' ? 'coming-soon' : 'available';
  if (
    params.priceInput !== undefined &&
    params.priceInput !== '' &&
    !Number.isNaN(Number(params.priceInput)) &&
    Number(params.priceInput) >= 0
  ) {
    edition.priceKsh = Math.round(Number(params.priceInput));
  }
  edition.updatedAt = now;
  game.isDemoData = false;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function requireCustomer(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const claims = verifyAuthToken(token);
  if (!claims || claims.role !== 'customer') {
    res.status(401).json({ error: 'Invalid or expired customer session.' });
    return;
  }
  req.auth = claims;
  next();
}

function optionalCustomer(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token) {
    const claims = verifyAuthToken(token);
    if (claims && claims.role === 'customer') {
      req.auth = claims;
    }
  }
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  const claims = verifyAuthToken(token);
  if (!claims || claims.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required.' });
    return;
  }
  req.auth = claims;
  next();
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  // Paystack webhook requires raw request body for HMAC-SHA512 signature verification
  app.post(
    '/api/payments/paystack/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req: Request, res: Response) => {
      const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({ error: 'PAYSTACK_SECRET_KEY is not configured.' });
        return;
      }

      const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      const signature = String(req.headers['x-paystack-signature'] || '');
      if (!verifyPaystackSignature(rawBody, signature, secretKey)) {
        res.status(401).json({ error: 'Invalid Paystack signature.' });
        return;
      }

      try {
        const event = JSON.parse(rawBody) as {
          event?: string;
          data?: {
            id?: number | string;
            reference?: string;
            status?: string;
            amount?: number;
            currency?: string;
            channel?: string;
          };
        };

        if (event.event === 'charge.success' && event.data?.reference) {
          const db = readDb();
          const txId = event.data.id !== undefined ? String(event.data.id) : undefined;
          const duplicateTxOrder = txId
            ? db.orders.find(
                (o) => o.processorTransactionId === txId && o.reference !== event.data?.reference
              )
            : null;
          const order = db.orders.find((o) => o.reference === event.data?.reference);
          if (
            order &&
            !duplicateTxOrder &&
            order.status !== 'paid' &&
            event.data.currency === 'KES' &&
            Number(event.data.amount || 0) >= order.amountKsh * 100
          ) {
            const now = new Date().toISOString();
            order.status = 'paid';
            order.processor = 'paystack';
            if (txId) order.processorTransactionId = txId;
            order.paystackStatusText = 'Verified via signed Paystack webhook';
            order.paidAt = now;

            const existingEntitlement = db.library.find(
              (item) =>
                item.userId === order.userId &&
                item.gameId === order.gameId &&
                item.editionId === order.editionId
            );
            if (!existingEntitlement) {
              const game = db.games.find((g) => g.id === order.gameId);
              const edition = game?.editions.find((e) => e.id === order.editionId);
              db.library.push({
                id: crypto.randomUUID(),
                userId: order.userId,
                gameId: order.gameId,
                editionId: order.editionId,
                orderId: order.id,
                grantedAt: now,
                installedVersion: edition?.version || '1.0.0',
              });
            }
            writeDb(db);
          }
        }
        res.json({ received: true });
      } catch {
        res.status(400).json({ error: 'Invalid webhook JSON payload.' });
      }
    }
  );

  // Standard JSON parser for API endpoints
  app.use(express.json({ limit: '10mb' }));

  // PayPal Webhook Verification (verifies signature via official PayPal API)
  app.post('/api/payments/paypal/webhook', async (req: Request, res: Response) => {
    const event = req.body as {
      event_type?: string;
      resource?: {
        id?: string;
        status?: string;
        custom_id?: string;
        amount?: { currency_code?: string; value?: string };
        supplementary_data?: { related_ids?: { order_id?: string } };
      };
    };

    const sigRes = await verifyPayPalWebhookSignature({
      env: process.env,
      headers: {
        authAlgo: String(req.headers['paypal-auth-algo'] || ''),
        certUrl: String(req.headers['paypal-cert-url'] || ''),
        transmissionId: String(req.headers['paypal-transmission-id'] || ''),
        transmissionSig: String(req.headers['paypal-transmission-sig'] || ''),
        transmissionTime: String(req.headers['paypal-transmission-time'] || ''),
      },
      webhookEvent: event,
    });

    if (!sigRes.ok) {
      res.status(401).json({ error: sigRes.error || 'Invalid PayPal webhook signature.' });
      return;
    }

    if (event?.event_type === 'PAYMENT.CAPTURE.COMPLETED' && event.resource) {
      const capture = event.resource;
      const captureId = String(capture.id || '').trim();
      const paypalOrderId = String(capture.supplementary_data?.related_ids?.order_id || '').trim();
      const reference = String(capture.custom_id || '').trim();
      const db = readDb();
      const order = db.orders.find(
        (o) =>
          o.channel === 'paypal' &&
          ((reference && o.reference === reference) ||
            (paypalOrderId && o.processorOrderId === paypalOrderId))
      );

      const duplicateCapture = captureId
        ? db.orders.find((o) => o.processorTransactionId === captureId && o.id !== order?.id)
        : null;

      if (
        order &&
        !duplicateCapture &&
        order.status !== 'paid' &&
        capture.status === 'COMPLETED' &&
        capture.amount?.currency_code === 'USD' &&
        Math.round(Number(capture.amount?.value || 0) * 100) >=
          Math.round(Number(order.settlementAmount || '0') * 100)
      ) {
        const now = new Date().toISOString();
        order.status = 'paid';
        order.processor = 'paypal';
        if (captureId) order.processorTransactionId = captureId;
        order.paystackStatusText = 'Verified via PayPal webhook API';
        order.paidAt = now;

        const existingEntitlement = db.library.find(
          (item) =>
            item.userId === order.userId &&
            item.gameId === order.gameId &&
            item.editionId === order.editionId
        );
        if (!existingEntitlement) {
          const game = db.games.find((g) => g.id === order.gameId);
          const edition = game?.editions.find((e) => e.id === order.editionId);
          db.library.push({
            id: crypto.randomUUID(),
            userId: order.userId,
            gameId: order.gameId,
            editionId: order.editionId,
            orderId: order.id,
            grantedAt: now,
            installedVersion: edition?.version || '1.0.0',
          });
        }
        writeDb(db);
      }
    }

    res.json({ received: true });
  });

  // Health & configuration status (boolean flags only; never expose credentials)
  app.get('/api/health', (_req, res) => {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY?.trim() || '';
    const paystackConfigured = Boolean(paystackSecret);
    const paystackMode = getPaystackKeyMode(paystackSecret);
    const paypalCfg = getPayPalConfig(process.env);
    const r2Configured = getR2ConfigStatus().connected;
    const supportEmail = process.env.SUPPORT_EMAIL?.trim() || null;
    res.json({
      ok: true,
      store: 'SAMCORP GAME STORE',
      company: 'SAMCORP Interactive',
      merchantCountry: 'KE',
      supportEmail,
      paystackConfigured,
      paystackMode,
      paypalConfigured: paypalCfg.mode !== 'unconfigured',
      paypalMode: paypalCfg.mode,
      r2Configured,
      mode: paystackConfigured ? `paystack-${paystackMode}` : 'demonstration-unconfigured',
    });
  });

  // Live server-verified payment capabilities (merchant approvals, currencies, fees, missing env vars)
  app.get('/api/payments/capabilities', async (req, res) => {
    const capabilities = await inspectPaymentCapabilities(process.env, req.get('host'));
    res.json(capabilities);
  });

  // Public Catalog
  app.get('/api/catalog', (_req, res) => {
    const db = readDb();
    res.json({
      games: db.games.map(sanitizeGameForPublic),
    });
  });

  // Public Uploaded Item Artwork & Screenshots (strictly scoped to media/* images)
  app.get('/api/media/:gameId/:fileName', async (req, res) => {
    const gameId = String(req.params.gameId || '');
    const fileName = String(req.params.fileName || '');
    const parsed = parseManagedMediaUrl(`/api/media/${gameId}/${fileName}`);
    if (!parsed) {
      res.status(404).json({ error: 'Media asset not found.' });
      return;
    }

    const localPath = resolveMediaFilePath(parsed.gameId, parsed.fileName);
    if (localPath && fs.existsSync(localPath)) {
      res.setHeader('Content-Type', parsed.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(localPath);
      return;
    }

    if (getR2ConfigStatus().connected) {
      try {
        const obj = await getR2Object(parsed.objectKey);
        if (obj) {
          res.setHeader('Content-Type', parsed.contentType);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.send(obj.body);
          return;
        }
      } catch {
        // Fall through to 404
      }
    }

    res.status(404).json({ error: 'Media asset not found.' });
  });

  // Public Announcements
  app.get('/api/announcements', (_req, res) => {
    const db = readDb();
    const sorted = [...db.announcements].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.publishedAt.localeCompare(a.publishedAt);
    });
    res.json({ announcements: sorted });
  });

  // Customer Registration
  app.post('/api/auth/register', (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const phoneNumber = String(req.body?.phoneNumber || '').trim();

    if (fullName.length < 2 || fullName.length > 80) {
      res.status(400).json({ error: 'Please enter your full name (2–80 characters).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const db = readDb();
    if (db.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const user = {
      id: crypto.randomUUID(),
      fullName,
      email,
      phoneNumber: phoneNumber || undefined,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };

    db.users.push(user);
    writeDb(db);

    const token = signAuthToken({ sub: user.id, role: 'customer', email: user.email });
    res.status(201).json({
      token,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        createdAt: user.createdAt,
      },
    });
  });

  // Customer Login
  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const db = readDb();
    const user = db.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signAuthToken({ sub: user.id, role: 'customer', email: user.email });
    res.json({
      token,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        createdAt: user.createdAt,
      },
    });
  });

  // Current Customer Session
  app.get('/api/auth/me', requireCustomer, (req: AuthenticatedRequest, res) => {
    const db = readDb();
    const user = db.users.find((u) => u.id === req.auth?.sub);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    res.json({
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        createdAt: user.createdAt,
      },
    });
  });

  // Customer Library, Orders, Downloads, Support Tickets
  app.get('/api/customer/portal', requireCustomer, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const db = readDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const library = db.library.filter((item) => item.userId === userId);
    const wishlist = db.wishlist
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    const orders = db.orders
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const downloads = db.downloads
      .filter((d) => d.userId === userId)
      .sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt));
    const supportTickets = db.supportTickets
      .filter((t) => t.userId === userId || t.email === user.email)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({ library, wishlist, orders, downloads, supportTickets });
  });

  // Toggle game in logged-in customer's wishlist
  app.post('/api/customer/wishlist/toggle', requireCustomer, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const gameId = String(req.body?.gameId || '').trim();
    if (!gameId) {
      res.status(400).json({ error: 'gameId is required.' });
      return;
    }

    const db = readDb();
    const game = db.games.find((g) => g.id === gameId);
    if (!game) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }

    const existingIdx = db.wishlist.findIndex(
      (item) => item.userId === userId && item.gameId === gameId
    );

    let wishlisted = false;
    if (existingIdx >= 0) {
      db.wishlist.splice(existingIdx, 1);
      wishlisted = false;
    } else {
      db.wishlist.unshift({
        id: crypto.randomUUID(),
        userId,
        gameId,
        addedAt: new Date().toISOString(),
      });
      wishlisted = true;
    }

    writeDb(db);
    const wishlist = db.wishlist
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    res.json({ wishlisted, wishlist });
  });

  // Remove game from logged-in customer's wishlist
  app.delete('/api/customer/wishlist/:gameId', requireCustomer, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const gameId = String(req.params.gameId || '').trim();
    const db = readDb();
    const idx = db.wishlist.findIndex(
      (item) => item.userId === userId && item.gameId === gameId
    );
    if (idx >= 0) {
      db.wishlist.splice(idx, 1);
      writeDb(db);
    }
    const wishlist = db.wishlist
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    res.json({ wishlist });
  });

  // Update installed version acknowledgement in customer library
  app.post('/api/customer/library/sync-version', requireCustomer, (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const gameId = String(req.body?.gameId || '');
    const editionId = String(req.body?.editionId || '');
    const db = readDb();
    const game = db.games.find((g) => g.id === gameId);
    const edition = game?.editions.find((e) => e.id === editionId);
    const item = db.library.find(
      (l) => l.userId === userId && l.gameId === gameId && l.editionId === editionId
    );
    if (!item || !edition) {
      res.status(404).json({ error: 'Library entry not found.' });
      return;
    }
    item.installedVersion = edition.version;
    writeDb(db);
    res.json({ item });
  });

  // Submit Customer Support Ticket
  app.post('/api/support/tickets', optionalCustomer, (req: AuthenticatedRequest, res) => {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const subject = String(req.body?.subject || '').trim();
    const gameTitle = String(req.body?.gameTitle || 'General Store Support').trim();
    const message = String(req.body?.message || '').trim();

    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Valid name and email are required.' });
      return;
    }
    if (subject.length < 3 || message.length < 10) {
      res.status(400).json({ error: 'Please provide a clear subject and detailed message.' });
      return;
    }

    const db = readDb();
    const ticket = {
      id: crypto.randomUUID(),
      userId: req.auth?.sub || null,
      name,
      email,
      subject,
      gameTitle,
      message,
      status: 'open' as const,
      createdAt: new Date().toISOString(),
    };
    db.supportTickets.unshift(ticket);
    writeDb(db);
    res.status(201).json({ ticket });
  });

  // Paystack Payment Initialization (M-Pesa, Cards, Google Pay, Apple Pay) — NEVER simulates payment
  app.post('/api/payments/paystack/initialize', requireCustomer, async (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const gameId = String(req.body?.gameId || '');
    const editionId = String(req.body?.editionId || '') as EditionKey;
    const rawChannel = String(req.body?.channel || 'card').trim();
    if (!isPaystackChannel(rawChannel)) {
      res.status(400).json({ error: 'Unsupported Paystack payment channel.' });
      return;
    }
    const channel = rawChannel;
    const rawPhone = String(req.body?.mpesaPhone || '').trim();
    const idempotencyKey =
      String(req.get('idempotency-key') || req.body?.idempotencyKey || '').trim().slice(0, 128) ||
      undefined;

    const db = readDb();
    const user = db.users.find((u) => u.id === userId);
    const game = db.games.find((g) => g.id === gameId);
    const edition = game?.editions.find((e) => e.id === editionId);

    if (!user || !game || !edition) {
      res.status(404).json({ error: 'Game edition or customer account not found.' });
      return;
    }
    if (edition.availability !== 'available') {
      res.status(400).json({ error: `${edition.label} is marked Coming Soon and is not yet available.` });
      return;
    }
    if (edition.priceKsh <= 0) {
      res.status(400).json({ error: 'Free editions do not require payment. Download directly.' });
      return;
    }

    const alreadyOwned = db.library.some(
      (item) => item.userId === userId && item.gameId === gameId && item.editionId === editionId
    );
    const existingPaidOrder = db.orders.find(
      (o) =>
        o.userId === userId &&
        o.gameId === gameId &&
        o.editionId === editionId &&
        o.status === 'paid'
    );
    if (alreadyOwned || existingPaidOrder) {
      if (existingPaidOrder && !alreadyOwned) {
        db.library.push({
          id: crypto.randomUUID(),
          userId,
          gameId,
          editionId,
          orderId: existingPaidOrder.id,
          grantedAt: existingPaidOrder.paidAt || new Date().toISOString(),
          installedVersion: edition.version || '1.0.0',
        });
        writeDb(db);
      }
      res.status(409).json({ error: 'You already own this edition in your Library.' });
      return;
    }

    if (channel === 'mpesa' && !/^(?:\+?254|0)[17]\d{8}$/.test(rawPhone.replace(/\s+/g, ''))) {
      res.status(400).json({
        error: 'Enter a valid mobile money phone number in international format.',
      });
      return;
    }

    // Deduplicate identical idempotency key or active recent pending order
    if (idempotencyKey) {
      const byKey = db.orders.find(
        (o) => o.userId === userId && o.idempotencyKey === idempotencyKey
      );
      if (byKey && byKey.status === 'pending' && byKey.authorizationUrl) {
        res.json({
          configured: true,
          reused: true,
          authorizationUrl: byKey.authorizationUrl,
          reference: byKey.reference,
          order: byKey,
        });
        return;
      }
    }

    const cutoffMs = Date.now() - 10 * 60 * 1000;
    const recentPending = db.orders.find(
      (o) =>
        o.userId === userId &&
        o.gameId === gameId &&
        o.editionId === editionId &&
        o.channel === channel &&
        o.status === 'pending' &&
        Boolean(o.authorizationUrl) &&
        new Date(o.createdAt).getTime() >= cutoffMs &&
        (channel !== 'mpesa' || o.mpesaPhone === rawPhone)
    );
    if (recentPending && recentPending.authorizationUrl) {
      res.json({
        configured: true,
        reused: true,
        authorizationUrl: recentPending.authorizationUrl,
        reference: recentPending.reference,
        order: recentPending,
      });
      return;
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
    const reference = `SC-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    // If Paystack credentials are not yet configured, record attempt cleanly and reject without faking success
    if (!secretKey) {
      const order = {
        id: crypto.randomUUID(),
        reference,
        userId: user.id,
        customerEmail: user.email,
        customerName: user.fullName,
        gameId: game.id,
        gameTitle: game.title,
        editionId: edition.id,
        editionLabel: edition.label,
        amountKsh: edition.priceKsh,
        currency: 'KES' as const,
        channel: channel as PaymentChannel,
        processor: 'paystack' as const,
        settlementCurrency: 'KES' as const,
        settlementAmount: String(edition.priceKsh),
        idempotencyKey,
        mpesaPhone: channel === 'mpesa' ? rawPhone : undefined,
        status: 'unconfigured' as const,
        paystackStatusText: 'Awaiting server PAYSTACK_SECRET_KEY configuration (simulated payments disabled)',
        createdAt: new Date().toISOString(),
        paidAt: null,
      };
      db.orders.unshift(order);
      writeDb(db);

      res.status(503).json({
        configured: false,
        order,
        error:
          'Payment gateway is in demonstration mode: PAYSTACK_SECRET_KEY is not configured on the server. Paid downloads cannot be unlocked until real Paystack verification succeeds.',
      });
      return;
    }

    const capabilities = await inspectPaymentCapabilities(process.env, req.get('host'));
    const methodCap = capabilities.methods.find((m) => m.id === channel);
    if (!methodCap || !methodCap.enabled) {
      res.status(403).json({
        configured: capabilities.paystackConfigured,
        error:
          methodCap?.reason ||
          `${channel} is not enabled or approved on the Paystack merchant account yet.`,
      });
      return;
    }

    const appUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    try {
      const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: user.email,
          amount: edition.priceKsh * 100,
          currency: 'KES',
          reference,
          channels: getPaystackInitializeChannels(channel),
          callback_url: `${appUrl}/?verify_ref=${encodeURIComponent(reference)}`,
          metadata: {
            customerName: user.fullName,
            userId: user.id,
            gameId: game.id,
            editionId: edition.id,
            requestedChannel: channel,
            mpesaPhone: channel === 'mpesa' ? rawPhone : undefined,
          },
        }),
      });

      const paystackData = (await paystackRes.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; access_code?: string; reference?: string };
      };

      if (!paystackRes.ok || !paystackData.status || !paystackData.data?.authorization_url) {
        res.status(502).json({
          configured: true,
          error: paystackData.message || 'Paystack rejected transaction initialization.',
        });
        return;
      }

      const order = {
        id: crypto.randomUUID(),
        reference,
        userId: user.id,
        customerEmail: user.email,
        customerName: user.fullName,
        gameId: game.id,
        gameTitle: game.title,
        editionId: edition.id,
        editionLabel: edition.label,
        amountKsh: edition.priceKsh,
        currency: 'KES' as const,
        channel: channel as PaymentChannel,
        processor: 'paystack' as const,
        settlementCurrency: 'KES' as const,
        settlementAmount: String(edition.priceKsh),
        authorizationUrl: paystackData.data.authorization_url,
        idempotencyKey,
        mpesaPhone: channel === 'mpesa' ? rawPhone : undefined,
        status: 'pending' as const,
        paystackStatusText: `Initialized via Paystack (${capabilities.paystackMode} mode) — awaiting confirmation`,
        createdAt: new Date().toISOString(),
        paidAt: null,
      };
      db.orders.unshift(order);
      writeDb(db);

      res.json({
        configured: true,
        authorizationUrl: paystackData.data.authorization_url,
        reference,
        order,
      });
    } catch {
      res.status(502).json({
        configured: true,
        error: 'Network error communicating with Paystack verification API.',
      });
    }
  });

  // Server-side Paystack Transaction Verification
  app.get('/api/payments/paystack/verify/:reference', requireCustomer, async (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const reference = String(req.params.reference || '').trim();
    const db = readDb();
    const order = db.orders.find((o) => o.reference === reference && o.userId === userId);
    if (!order) {
      res.status(404).json({ error: 'Order reference not found for your account.' });
      return;
    }

    if (order.status === 'paid') {
      res.json({ verified: true, order });
      return;
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!secretKey) {
      res.status(503).json({
        verified: false,
        error: 'PAYSTACK_SECRET_KEY is not configured on the server.',
      });
      return;
    }

    try {
      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: {
            Authorization: `Bearer ${secretKey}`,
            Accept: 'application/json',
          },
        }
      );

      const payload = (await verifyRes.json()) as {
        status?: boolean;
        message?: string;
        data?: {
          id?: number | string;
          reference?: string;
          status?: string;
          amount?: number;
          currency?: string;
          channel?: string;
          gateway_response?: string;
        };
      };

      if (!verifyRes.ok || !payload.status || !payload.data) {
        res.status(502).json({
          verified: false,
          error: payload.message || 'Could not verify transaction with Paystack.',
        });
        return;
      }

      const txId = payload.data.id !== undefined ? String(payload.data.id) : undefined;
      if (txId && db.orders.some((o) => o.processorTransactionId === txId && o.id !== order.id)) {
        res.status(409).json({
          verified: false,
          error: 'Duplicate Paystack transaction ID rejected.',
        });
        return;
      }

      const confirmed =
        payload.data.status === 'success' &&
        payload.data.currency === 'KES' &&
        (!payload.data.reference || payload.data.reference === order.reference) &&
        Number(payload.data.amount || 0) >= order.amountKsh * 100;

      if (!confirmed) {
        order.status = payload.data.status === 'failed' ? 'failed' : 'pending';
        order.paystackStatusText = `Paystack status: ${payload.data.status || 'pending'} (${payload.data.gateway_response || 'unverified'})`;
        writeDb(db);
        res.status(402).json({
          verified: false,
          order,
          error: `Payment not confirmed (${payload.data.status || 'pending'}). Paid downloads remain locked.`,
        });
        return;
      }

      const now = new Date().toISOString();
      order.status = 'paid';
      order.processor = 'paystack';
      if (txId) order.processorTransactionId = txId;
      order.paystackStatusText = `Verified on server via Paystack API (${payload.data.channel || order.channel})`;
      order.paidAt = now;

      const game = db.games.find((g) => g.id === order.gameId);
      const edition = game?.editions.find((e) => e.id === order.editionId);
      if (
        !db.library.some(
          (item) =>
            item.userId === userId &&
            item.gameId === order.gameId &&
            item.editionId === order.editionId
        )
      ) {
        db.library.push({
          id: crypto.randomUUID(),
          userId,
          gameId: order.gameId,
          editionId: order.editionId,
          orderId: order.id,
          grantedAt: now,
          installedVersion: edition?.version || '1.0.0',
        });
      }

      writeDb(db);
      res.json({ verified: true, order });
    } catch {
      res.status(502).json({ verified: false, error: 'Paystack verification request failed.' });
    }
  });

  // Official PayPal Orders v2 Initialization (converts KES -> USD server-side)
  app.post('/api/payments/paypal/initialize', requireCustomer, async (req: AuthenticatedRequest, res) => {
    const userId = req.auth!.sub;
    const gameId = String(req.body?.gameId || '');
    const editionId = String(req.body?.editionId || '') as EditionKey;
    const idempotencyKey =
      String(req.get('idempotency-key') || req.body?.idempotencyKey || '').trim().slice(0, 128) ||
      undefined;

    const db = readDb();
    const user = db.users.find((u) => u.id === userId);
    const game = db.games.find((g) => g.id === gameId);
    const edition = game?.editions.find((e) => e.id === editionId);

    if (!user || !game || !edition) {
      res.status(404).json({ error: 'Game edition or customer account not found.' });
      return;
    }
    if (edition.availability !== 'available') {
      res.status(400).json({ error: `${edition.label} is marked Coming Soon and is not yet available.` });
      return;
    }
    if (edition.priceKsh <= 0) {
      res.status(400).json({ error: 'Free editions do not require payment. Download directly.' });
      return;
    }

    const alreadyOwned = db.library.some(
      (item) => item.userId === userId && item.gameId === gameId && item.editionId === editionId
    );
    const existingPaidOrder = db.orders.find(
      (o) =>
        o.userId === userId &&
        o.gameId === gameId &&
        o.editionId === editionId &&
        o.status === 'paid'
    );
    if (alreadyOwned || existingPaidOrder) {
      if (existingPaidOrder && !alreadyOwned) {
        db.library.push({
          id: crypto.randomUUID(),
          userId,
          gameId,
          editionId,
          orderId: existingPaidOrder.id,
          grantedAt: existingPaidOrder.paidAt || new Date().toISOString(),
          installedVersion: edition.version || '1.0.0',
        });
        writeDb(db);
      }
      res.status(409).json({ error: 'You already own this edition in your Library.' });
      return;
    }

    if (idempotencyKey) {
      const byKey = db.orders.find(
        (o) => o.userId === userId && o.idempotencyKey === idempotencyKey && o.channel === 'paypal'
      );
      if (byKey && byKey.status === 'pending' && byKey.authorizationUrl && byKey.processorOrderId) {
        res.json({
          configured: true,
          reused: true,
          reference: byKey.reference,
          paypalOrderId: byKey.processorOrderId,
          approvalUrl: byKey.authorizationUrl,
          settlementCurrency: byKey.settlementCurrency || 'USD',
          settlementAmount: byKey.settlementAmount,
          order: byKey,
        });
        return;
      }
    }

    const cutoffMs = Date.now() - 10 * 60 * 1000;
    const recentPending = db.orders.find(
      (o) =>
        o.userId === userId &&
        o.gameId === gameId &&
        o.editionId === editionId &&
        o.channel === 'paypal' &&
        o.status === 'pending' &&
        Boolean(o.authorizationUrl) &&
        Boolean(o.processorOrderId) &&
        new Date(o.createdAt).getTime() >= cutoffMs
    );
    if (recentPending && recentPending.authorizationUrl && recentPending.processorOrderId) {
      res.json({
        configured: true,
        reused: true,
        reference: recentPending.reference,
        paypalOrderId: recentPending.processorOrderId,
        approvalUrl: recentPending.authorizationUrl,
        settlementCurrency: recentPending.settlementCurrency || 'USD',
        settlementAmount: recentPending.settlementAmount,
        order: recentPending,
      });
      return;
    }

    const tokenRes = await getPayPalAccessToken(process.env);
    if (!tokenRes.ok) {
      res.status(tokenRes.status).json({ configured: false, error: tokenRes.error });
      return;
    }

    const reference = `SC-PP-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const amountUsd = convertKshToUsdString(edition.priceKsh, tokenRes.kesPerUsd);
    const appUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    const created = await createPayPalOrder({
      accessToken: tokenRes.accessToken,
      baseUrl: tokenRes.baseUrl,
      reference,
      amountUsd,
      gameTitle: game.title,
      editionLabel: edition.label,
      returnUrl: `${appUrl}/?paypal_ref=${encodeURIComponent(reference)}`,
      cancelUrl: `${appUrl}/?paypal_cancelled=${encodeURIComponent(reference)}`,
    });

    if (!created.ok) {
      res.status(502).json({ configured: true, error: created.error });
      return;
    }

    const order = {
      id: crypto.randomUUID(),
      reference,
      userId: user.id,
      customerEmail: user.email,
      customerName: user.fullName,
      gameId: game.id,
      gameTitle: game.title,
      editionId: edition.id,
      editionLabel: edition.label,
      amountKsh: edition.priceKsh,
      currency: 'KES' as const,
      channel: 'paypal' as const,
      processor: 'paypal' as const,
      processorOrderId: created.paypalOrderId,
      settlementCurrency: 'USD' as const,
      settlementAmount: amountUsd,
      authorizationUrl: created.approvalUrl,
      idempotencyKey,
      status: 'pending' as const,
      paystackStatusText: `Initialized via PayPal (${tokenRes.mode}) — $${amountUsd} USD awaiting buyer approval`,
      createdAt: new Date().toISOString(),
      paidAt: null,
    };
    db.orders.unshift(order);
    writeDb(db);

    res.json({
      configured: true,
      reference,
      paypalOrderId: created.paypalOrderId,
      approvalUrl: created.approvalUrl,
      settlementCurrency: 'USD',
      settlementAmount: amountUsd,
      order,
    });
  });

  // Server-side PayPal Order Capture & Verification
  async function handlePayPalVerifyOrCapture(req: AuthenticatedRequest, res: Response, reference: string) {
    const userId = req.auth!.sub;
    const db = readDb();
    const order = db.orders.find(
      (o) =>
        o.userId === userId &&
        o.channel === 'paypal' &&
        (o.reference === reference || o.processorOrderId === reference)
    );
    if (!order) {
      res.status(404).json({ verified: false, error: 'PayPal order reference not found for your account.' });
      return;
    }

    if (order.status === 'paid') {
      res.json({ verified: true, order });
      return;
    }
    if (!order.processorOrderId) {
      res.status(400).json({ verified: false, error: 'Order has no PayPal order ID.' });
      return;
    }

    const tokenRes = await getPayPalAccessToken(process.env);
    if (!tokenRes.ok) {
      res.status(tokenRes.status).json({ verified: false, error: tokenRes.error });
      return;
    }

    const expectedUsd =
      order.settlementAmount || convertKshToUsdString(order.amountKsh, tokenRes.kesPerUsd);
    const result = await verifyAndCapturePayPalOrder({
      accessToken: tokenRes.accessToken,
      baseUrl: tokenRes.baseUrl,
      paypalOrderId: order.processorOrderId,
      expectedReference: order.reference,
      expectedAmountUsd: expectedUsd,
    });

    if (!result.verified) {
      if (result.terminalFailure) order.status = 'failed';
      order.paystackStatusText = `PayPal status: ${result.orderStatus} (${result.failureReason || 'unverified'})`;
      writeDb(db);
      res.status(402).json({
        verified: false,
        order,
        error: result.failureReason || 'PayPal payment has not been completed yet. Downloads remain locked.',
      });
      return;
    }

    if (
      result.captureId &&
      db.orders.some((o) => o.processorTransactionId === result.captureId && o.id !== order.id)
    ) {
      res.status(409).json({
        verified: false,
        error: 'Duplicate PayPal capture ID rejected.',
      });
      return;
    }

    const now = new Date().toISOString();
    order.status = 'paid';
    order.processor = 'paypal';
    if (result.captureId) order.processorTransactionId = result.captureId;
    order.paystackStatusText = `Verified & captured via PayPal API ($${result.value || expectedUsd} ${result.currency || 'USD'})`;
    order.paidAt = now;

    const game = db.games.find((g) => g.id === order.gameId);
    const edition = game?.editions.find((e) => e.id === order.editionId);
    if (
      !db.library.some(
        (item) =>
          item.userId === userId &&
          item.gameId === order.gameId &&
          item.editionId === order.editionId
      )
    ) {
      db.library.push({
        id: crypto.randomUUID(),
        userId,
        gameId: order.gameId,
        editionId: order.editionId,
        orderId: order.id,
        grantedAt: now,
        installedVersion: edition?.version || '1.0.0',
      });
    }

    writeDb(db);
    res.json({ verified: true, order });
  }

  app.post('/api/payments/paypal/capture', requireCustomer, async (req: AuthenticatedRequest, res) => {
    const reference = String(req.body?.reference || req.body?.paypalOrderId || '').trim();
    if (!reference) {
      res.status(400).json({ verified: false, error: 'PayPal order reference is required.' });
      return;
    }
    await handlePayPalVerifyOrCapture(req, res, reference);
  });

  app.get('/api/payments/paypal/verify/:reference', requireCustomer, async (req: AuthenticatedRequest, res) => {
    const reference = String(req.params.reference || '').trim();
    await handlePayPalVerifyOrCapture(req, res, reference);
  });

  // Request Temporary Signed Download Link (Free demo = no payment; Paid = verified purchase required)
  app.post('/api/downloads/request-token', optionalCustomer, (req: AuthenticatedRequest, res) => {
    const gameId = String(req.body?.gameId || '');
    const editionId = String(req.body?.editionId || '') as EditionKey;
    const db = readDb();

    const game = db.games.find((g) => g.id === gameId);
    const edition = game?.editions.find((e) => e.id === editionId);
    if (!game || !edition) {
      res.status(404).json({ error: 'Game edition not found.' });
      return;
    }

    if (edition.availability !== 'available') {
      res.status(403).json({
        error: `${edition.label} is currently marked Coming Soon and has no active download build.`,
      });
      return;
    }

    const userId = req.auth?.sub || null;

    if (edition.priceKsh > 0) {
      if (!userId) {
        res.status(401).json({
          error: 'Sign in and complete Paystack payment verification to download paid editions.',
        });
        return;
      }

      const hasLibraryEntitlement = db.library.some(
        (item) =>
          item.userId === userId && item.gameId === game.id && item.editionId === edition.id
      );
      const hasPaidOrder = db.orders.some(
        (o) =>
          o.userId === userId &&
          o.gameId === game.id &&
          o.editionId === edition.id &&
          o.status === 'paid'
      );

      if (!hasLibraryEntitlement || !hasPaidOrder) {
        res.status(403).json({
          error:
            'Paid edition locked. Verified Paystack payment confirmation is required before releasing download links.',
        });
        return;
      }
    }

    const user = userId ? db.users.find((u) => u.id === userId) : null;

    db.downloads.unshift({
      id: crypto.randomUUID(),
      userId,
      customerEmail: user?.email || null,
      gameId: game.id,
      gameTitle: game.title,
      editionId: edition.id,
      editionLabel: edition.label,
      platform: edition.platform,
      version: edition.version,
      isDemo: edition.priceKsh === 0,
      downloadedAt: new Date().toISOString(),
    });
    writeDb(db);

    const token = signDownloadToken({
      gameId: game.id,
      editionId: edition.id,
      userId,
      version: edition.version,
    });

    res.json({
      downloadUrl: `/api/downloads/file?token=${encodeURIComponent(token)}`,
      expiresInSeconds: 300,
      version: edition.version,
      hasUploadedBuild: edition.hasUploadedBuild,
      isDemoBuild: edition.isDemoBuild,
    });
  });

  // Temporary Signed Download Endpoint (serves private build or demonstration package)
  app.get('/api/downloads/file', (req, res) => {
    const token = String(req.query.token || '');
    const claims = verifyDownloadToken(token);
    if (!claims) {
      res.status(403).json({ error: 'Temporary download link is invalid or has expired.' });
      return;
    }

    const db = readDb();
    const game = db.games.find((g) => g.id === claims.gameId);
    const edition = game?.editions.find((e) => e.id === claims.editionId);
    if (!game || !edition || edition.availability !== 'available') {
      res.status(404).json({ error: 'Requested build is no longer available.' });
      return;
    }

    if (edition.priceKsh > 0) {
      if (!claims.userId) {
        res.status(403).json({ error: 'Verified purchaser session missing.' });
        return;
      }
      const entitled = db.library.some(
        (item) =>
          item.userId === claims.userId &&
          item.gameId === game.id &&
          item.editionId === edition.id
      );
      const hasPaidOrder = db.orders.some(
        (o) =>
          o.userId === claims.userId &&
          o.gameId === game.id &&
          o.editionId === edition.id &&
          o.status === 'paid'
      );
      if (!entitled || !hasPaidOrder) {
        res.status(403).json({ error: 'Verified purchase entitlement missing.' });
        return;
      }
    }

    if (edition.hasUploadedBuild) {
      if (edition.storageProvider === 'cloudflare-r2' && edition.r2ObjectKey) {
        const r2Status = getR2ConfigStatus();
        if (!r2Status.connected) {
          res.status(503).json({
            error: `Cloudflare R2 private storage is disconnected (missing: ${r2Status.missingVars.join(', ')}).`,
          });
          return;
        }
        const downloadContentType =
          edition.platform === 'Windows'
            ? 'application/zip'
            : 'application/vnd.android.package-archive';
        const signedUrl = createR2PresignedDownloadUrl(
          edition.r2ObjectKey,
          edition.fileName ||
            `${game.slug}-${edition.id}-v${edition.version}.${edition.platform === 'Windows' ? 'zip' : 'apk'}`,
          300,
          downloadContentType
        );
        res.setHeader('Cache-Control', 'private, no-store');
        res.redirect(302, signedUrl);
        return;
      }

      if (edition.fileName) {
        const resolved = resolvePrivateBuildPath(edition.fileName);
        if (resolved && fs.existsSync(resolved)) {
          res.setHeader('Cache-Control', 'private, no-store');
          res.download(resolved, edition.fileName);
          return;
        }
      }
    }

    // Demonstration manifest when real binary has not yet been uploaded by Admin
    const safeSlug = game.slug.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeEd = edition.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const manifestName = `SAMCORP_${safeSlug}_${safeEd}_v${edition.version}_DEMO_MANIFEST.txt`;
    const manifestBody = [
      'SAMCORP GAME STORE — PRIVATE BUILD DELIVERY MANIFEST (DEMONSTRATION PACKAGE)',
      '==============================================================================',
      `Title:       ${game.title}`,
      `Developer:   ${game.developer}`,
      `Edition:     ${edition.label} (${edition.platform} / ${edition.tier})`,
      `Version:     ${edition.version}`,
      `Size Target: ${edition.fileSizeLabel}`,
      `Price Tier:  ${edition.priceKsh === 0 ? 'FREE DEMO' : `$${(edition.priceKsh / 129).toFixed(2)} USD`}`,
      `Checksum:    ${edition.checksumSha256 || 'Pending real build upload'}`,
      `Issued At:   ${new Date().toISOString()}`,
      '',
      'NOTICE:',
      'This file was delivered via a temporary HMAC-SHA256 signed download token (5-minute expiry).',
      'No real executable binary has been uploaded to private_storage/builds/ for this edition yet.',
      'Upload an actual Windows (.exe/.zip) or Android (.apk/.aab) build in the SAMCORP Admin Dashboard',
      'to serve real binary files through this same private signed endpoint.',
      '',
    ].join('\n');

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${manifestName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(manifestBody);
  });

  // Admin Auth Status
  app.get('/api/admin/status', (req: AuthenticatedRequest, res) => {
    const db = readDb();
    const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const token = extractBearerToken(req);
    const claims = token ? verifyAuthToken(token) : null;
    const meta = getLocalAdminPasscodeMeta();
    res.json({
      envPasscodeConfigured: envConfigured,
      claimed: Boolean(db.adminCredential),
      authenticated: Boolean(claims && claims.role === 'admin'),
      canRotatePasscode: meta.canRotatePasscode,
      passcodeSource: meta.passcodeSource,
    });
  });

  // One-time Admin Claim (only allowed when ADMIN_PASSCODE env is unset and no hash saved)
  app.post('/api/admin/claim', (req, res) => {
    if (process.env.ADMIN_PASSCODE?.trim()) {
      res.status(409).json({
        error: 'ADMIN_PASSCODE is already configured via server environment variables.',
      });
      return;
    }

    const db = readDb();
    if (db.adminCredential) {
      res.status(409).json({
        error: 'Admin passcode has already been claimed on this server. Sign in instead.',
      });
      return;
    }

    const passcode = String(req.body?.passcode || '');
    if (passcode.length < 8) {
      res.status(400).json({ error: 'Admin passcode must be at least 8 characters.' });
      return;
    }

    db.adminCredential = {
      passwordHash: hashPassword(passcode),
      claimedAt: new Date().toISOString(),
    };
    writeDb(db);

    const token = signAuthToken({ sub: 'admin', role: 'admin' });
    res.status(201).json({ token });
  });

  // Admin Login
  app.post('/api/admin/login', (req, res) => {
    const passcode = String(req.body?.passcode || '');
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const db = readDb();

    if (envPasscode) {
      if (!verifyEnvPasscode(passcode, envPasscode)) {
        res.status(401).json({ error: 'Invalid admin passcode.' });
        return;
      }
      const token = signAuthToken({ sub: 'admin', role: 'admin' });
      res.json({ token });
      return;
    }

    if (!db.adminCredential) {
      res.status(409).json({
        error: 'No admin passcode configured yet. Claim the first-run admin passcode.',
      });
      return;
    }

    if (!verifyPassword(passcode, db.adminCredential.passwordHash)) {
      res.status(401).json({ error: 'Invalid admin passcode.' });
      return;
    }

    const token = signAuthToken({ sub: 'admin', role: 'admin' });
    res.json({ token });
  });

  // Admin: Rotate Passcode Securely (requires active admin session + current passcode verification)
  app.post('/api/admin/passcode', requireAdmin, async (req, res) => {
    const currentPasscode = String(req.body?.currentPasscode || '');
    const newPasscode = String(req.body?.newPasscode || '');

    try {
      const result = await rotateLocalAdminPasscode({ currentPasscode, newPasscode });
      const token = signAuthToken({ sub: 'admin', role: 'admin' });
      res.json({ ...result, token });
    } catch (err) {
      if (err instanceof AdminPasscodeError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to rotate admin passcode.',
      });
    }
  });

  // Admin: Read-only Cloudflare Management API verification (never exposes API token)
  app.get('/api/admin/cloudflare/verify', requireAdmin, async (_req, res) => {
    try {
      const report = await verifyCloudflareManagementIntegration();
      res.status(report.allPassed ? 200 : 502).json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Cloudflare verification failed.',
      });
    }
  });

  // Admin Overview
  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    const db = readDb();
    const customers: AdminCustomerSummary[] = db.users.map((u) => {
      const owned = db.library.filter((l) => l.userId === u.id);
      const paidOrders = db.orders.filter((o) => o.userId === u.id && o.status === 'paid');
      const totalSpentKsh = paidOrders.reduce((acc, o) => acc + o.amountKsh, 0);
      return {
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        phoneNumber: u.phoneNumber,
        createdAt: u.createdAt,
        ownedCount: owned.length,
        totalSpentKsh,
      };
    });

    const storageStatus = await getLiveR2ConfigStatus();

    res.json({
      games: db.games,
      announcements: db.announcements,
      orders: db.orders,
      customers,
      downloads: db.downloads.slice(0, 100),
      supportTickets: db.supportTickets,
      storageStatus,
    });
  });

  // Admin: Add Game or App
  app.post('/api/admin/games', requireAdmin, (req, res) => {
    const storeChannel: StoreChannel = req.body?.storeChannel === 'apps' ? 'apps' : 'games';
    const title = String(req.body?.title || '').trim();
    const subtitle =
      String(req.body?.subtitle || '').trim() ||
      (storeChannel === 'apps' ? 'Android & Windows Application' : 'Digital PC & Mobile Edition');
    const developer = String(req.body?.developer || 'SAMCORP Interactive').trim();
    const rawCategory = String(req.body?.category || '');
    const category = ((ALL_CATALOG_CATEGORIES as readonly string[]).includes(rawCategory)
      ? rawCategory
      : storeChannel === 'apps'
        ? 'Productivity'
        : 'Action') as CatalogCategory;
    const shortDescription = String(req.body?.shortDescription || '').trim();
    const fullDescription = String(req.body?.fullDescription || shortDescription).trim();
    const windowsFullPrice = Math.max(0, Math.round(Number(req.body?.windowsFullPrice ?? 200)));
    const rawCover = String(req.body?.coverImage || '').trim();
    const coverImage = isSafeMediaUrl(rawCover) ? rawCover : `svg:${title}`;
    const rawVideo = String(req.body?.videoUrl || '').trim();
    const videoUrl = rawVideo && isSafeMediaUrl(rawVideo) ? rawVideo : null;

    if (title.length < 2 || shortDescription.length < 10) {
      res.status(400).json({ error: 'Title and description are required.' });
      return;
    }

    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') +
      '-' +
      crypto.randomBytes(2).toString('hex');

    const now = new Date().toISOString();
    const isApp = storeChannel === 'apps';
    const newGame: GameProduct = {
      id: slug,
      slug,
      storeChannel,
      title,
      subtitle,
      developer,
      publisher: 'SAMCORP Publishing',
      category,
      releaseDate: isApp ? 'TBA' : now.slice(0, 10),
      featured: false,
      isLatest: !isApp,
      isDemoData: false,
      shortDescription,
      fullDescription,
      coverImage,
      heroImage: coverImage,
      screenshots: coverImage.startsWith('svg:') ? [] : [coverImage],
      videoUrl,
      features: Array.isArray(req.body?.features)
        ? req.body.features.map((f: unknown) => String(f).trim()).filter(Boolean)
        : isApp
          ? [
              'Target formats: Windows .zip archive & Android .apk package',
              'Server-verified checkout and private signed build delivery',
            ]
          : ['Windows Lite Free Demo support', 'Windows Full Edition verified licensing'],
      systemRequirements: {
        windows: {
          os: 'Windows 10 / 11 (64-bit)',
          processor: isApp ? '64-bit x86_64 CPU' : 'Intel Core i5 / AMD Ryzen 5',
          memory: isApp ? '8 GB RAM' : '16 GB RAM',
          graphics: isApp ? 'Integrated or Dedicated GPU' : 'NVIDIA RTX 2060 / AMD RX 6600',
          storage: isApp ? '500 MB available space' : '12 GB SSD',
        },
        android: {
          os: isApp ? 'Android 12 or later' : 'Android 13 or later',
          processor: isApp ? '64-bit ARMv8 processor' : 'Snapdragon 8 Gen 2',
          memory: isApp ? '4 GB RAM' : '8 GB RAM',
          storage: isApp ? '250 MB available space' : '4 GB',
        },
      },
      editions: [
        {
          id: 'windows-lite',
          label: 'Windows Lite',
          platform: 'Windows',
          tier: 'Lite',
          priceKsh: 0,
          version: isApp ? 'Coming Soon' : '1.0.0-demo',
          releaseDate: isApp ? 'TBA' : now.slice(0, 10),
          releaseNotes: isApp
            ? 'No published Windows Lite build yet.'
            : 'Free Windows Lite demo edition.',
          availability: isApp ? 'coming-soon' : 'available',
          fileSizeLabel: 'TBA',
          fileSizeBytes: null,
          fileName: null,
          storageProvider: 'none',
          r2ObjectKey: null,
          hasUploadedBuild: false,
          isDemoBuild: true,
          checksumSha256: null,
          updatedAt: now,
        },
        {
          id: 'windows-full',
          label: 'Windows Full',
          platform: 'Windows',
          tier: 'Full',
          priceKsh: windowsFullPrice,
          version: isApp ? 'Coming Soon' : '1.0.0',
          releaseDate: isApp ? 'TBA' : now.slice(0, 10),
          releaseNotes: isApp
            ? 'No published Windows Full build yet.'
            : 'Full Windows release edition.',
          availability: isApp ? 'coming-soon' : 'available',
          fileSizeLabel: 'TBA',
          fileSizeBytes: null,
          fileName: null,
          storageProvider: 'none',
          r2ObjectKey: null,
          hasUploadedBuild: false,
          isDemoBuild: true,
          checksumSha256: null,
          updatedAt: now,
        },
        {
          id: 'android-lite',
          label: 'Android Lite',
          platform: 'Android',
          tier: 'Lite',
          priceKsh: 0,
          version: 'Coming Soon',
          releaseDate: 'TBA',
          releaseNotes: isApp ? 'No published Android Lite build yet.' : 'Android Lite demo coming soon.',
          availability: 'coming-soon',
          fileSizeLabel: 'TBA',
          fileSizeBytes: null,
          fileName: null,
          storageProvider: 'none',
          r2ObjectKey: null,
          hasUploadedBuild: false,
          isDemoBuild: true,
          checksumSha256: null,
          updatedAt: now,
        },
        {
          id: 'android-full',
          label: 'Android Full',
          platform: 'Android',
          tier: 'Full',
          priceKsh: Math.max(0, Math.round(windowsFullPrice * 0.75)),
          version: 'Coming Soon',
          releaseDate: 'TBA',
          releaseNotes: isApp ? 'No published Android Full build yet.' : 'Android Full release coming soon.',
          availability: 'coming-soon',
          fileSizeLabel: 'TBA',
          fileSizeBytes: null,
          fileName: null,
          storageProvider: 'none',
          r2ObjectKey: null,
          hasUploadedBuild: false,
          isDemoBuild: true,
          checksumSha256: null,
          updatedAt: now,
        },
      ],
      updateHistory: [
        {
          id: `upd-${crypto.randomBytes(3).toString('hex')}`,
          version: isApp ? '0.1.0' : '1.0.0',
          date: now.slice(0, 10),
          summary: 'Initial SAMCORP Store listing',
          changes: [
            isApp
              ? 'Added to SAMCORP APP STORE catalog.'
              : 'Added to SAMCORP GAME STORE catalog.',
          ],
        },
      ],
    };

    const db = readDb();
    db.games.push(newGame);
    writeDb(db);
    res.status(201).json({ game: newGame });
  });

  // Admin: Edit Game/App Details, Store Channel, Prices, Screenshots, Video, Version Updates
  app.patch('/api/admin/games/:id', requireAdmin, (req, res) => {
    const db = readDb();
    const game = db.games.find((g) => g.id === req.params.id);
    if (!game) {
      res.status(404).json({ error: 'Catalog item not found.' });
      return;
    }

    if (req.body?.storeChannel === 'games' || req.body?.storeChannel === 'apps') {
      game.storeChannel = req.body.storeChannel;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      game.title = req.body.title.trim();
    }
    if (typeof req.body?.subtitle === 'string' && req.body.subtitle.trim()) {
      game.subtitle = req.body.subtitle.trim();
    }
    if (typeof req.body?.developer === 'string' && req.body.developer.trim()) {
      game.developer = req.body.developer.trim();
    }
    if (typeof req.body?.shortDescription === 'string' && req.body.shortDescription.trim()) {
      game.shortDescription = req.body.shortDescription.trim();
    }
    if (typeof req.body?.fullDescription === 'string' && req.body.fullDescription.trim()) {
      game.fullDescription = req.body.fullDescription.trim();
    }
    if (
      typeof req.body?.category === 'string' &&
      (ALL_CATALOG_CATEGORIES as readonly string[]).includes(req.body.category)
    ) {
      game.category = req.body.category as CatalogCategory;
    }
    if (typeof req.body?.coverImage === 'string') {
      const trimmedCover = req.body.coverImage.trim();
      if (!trimmedCover) {
        game.coverImage = `svg:${game.title}`;
        game.heroImage = game.coverImage;
      } else if (isSafeMediaUrl(trimmedCover)) {
        game.coverImage = trimmedCover;
        game.heroImage = trimmedCover;
      }
    }
    if (typeof req.body?.videoUrl === 'string') {
      const trimmed = req.body.videoUrl.trim();
      if (!trimmed) {
        game.videoUrl = null;
      } else if (isSafeMediaUrl(trimmed)) {
        game.videoUrl = trimmed;
      }
    }
    if (Array.isArray(req.body?.screenshots)) {
      game.screenshots = req.body.screenshots
        .map((s: unknown) => String(s).trim())
        .filter((s: string) => isSafeMediaUrl(s));
    }
    if (Array.isArray(req.body?.features)) {
      game.features = req.body.features
        .map((f: unknown) => String(f).trim())
        .filter(Boolean);
    }
    if (Array.isArray(req.body?.editions)) {
      for (const patch of req.body.editions as Array<{
        id?: string;
        priceKsh?: number;
        version?: string;
        releaseDate?: string;
        releaseNotes?: string;
        availability?: 'available' | 'coming-soon';
        fileSizeLabel?: string;
      }>) {
        const target = game.editions.find((e) => e.id === patch.id);
        if (!target) continue;
        if (typeof patch.priceKsh === 'number' && patch.priceKsh >= 0) {
          target.priceKsh = Math.round(patch.priceKsh);
        }
        if (typeof patch.version === 'string' && patch.version.trim()) {
          target.version = patch.version.trim();
        }
        if (typeof patch.releaseDate === 'string') {
          target.releaseDate = patch.releaseDate.trim() || 'TBA';
        }
        if (typeof patch.releaseNotes === 'string') {
          target.releaseNotes = patch.releaseNotes.trim();
        }
        if (patch.availability === 'available' || patch.availability === 'coming-soon') {
          target.availability = patch.availability;
        }
        if (typeof patch.fileSizeLabel === 'string' && patch.fileSizeLabel.trim()) {
          target.fileSizeLabel = patch.fileSizeLabel.trim();
        }
        target.updatedAt = new Date().toISOString();
      }
    }

    if (req.body?.newUpdateNote && typeof req.body.newUpdateNote === 'object') {
      const note = req.body.newUpdateNote as {
        version?: string;
        summary?: string;
        changes?: string[];
      };
      if (note.version?.trim() && note.summary?.trim()) {
        game.updateHistory.unshift({
          id: `upd-${crypto.randomBytes(3).toString('hex')}`,
          version: note.version.trim(),
          date: new Date().toISOString().slice(0, 10),
          summary: note.summary.trim(),
          changes: Array.isArray(note.changes)
            ? note.changes.map((c) => String(c).trim()).filter(Boolean)
            : [],
        });
      }
    }

    writeDb(db);
    res.json({ game });
  });

  // Admin: Upload Item Image (Cover or Gallery Screenshot)
  app.post(
    '/api/admin/games/:id/images',
    requireAdmin,
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '11mb' }),
    async (req, res) => {
      const db = readDb();
      const game = db.games.find((g) => g.id === req.params.id);
      if (!game) {
        res.status(404).json({ error: 'Catalog item not found.' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Select a non-empty PNG, JPEG, WebP, or AVIF image file.' });
        return;
      }
      if (req.body.length > 10 * 1024 * 1024) {
        res.status(413).json({ error: 'Item image exceeds the 10 MB upload limit.' });
        return;
      }

      const detected = detectSafeImageType(req.body);
      if (!detected) {
        res
          .status(400)
          .json({ error: 'Unsupported image format. Only PNG, JPEG, WebP, and AVIF images are allowed.' });
        return;
      }

      const safeGameId = game.id.replace(/[^a-zA-Z0-9._-]/g, '_') || 'item';
      const roleHeader = decodeHeaderParam(req.headers['x-image-role']).toLowerCase();
      const role: 'cover' | 'screenshot' = roleHeader === 'cover' ? 'cover' : 'screenshot';
      const fileName = `${role}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${detected.ext}`;
      const objectKey = `media/${safeGameId}/${fileName}`;

      if (getR2ConfigStatus().connected) {
        try {
          await uploadBuildToR2(objectKey, req.body, detected.contentType);
        } catch (err) {
          res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to store image in Cloudflare R2.',
          });
          return;
        }
      } else {
        const localPath = resolveMediaFilePath(safeGameId, fileName);
        if (!localPath) {
          res.status(400).json({ error: 'Invalid media target path.' });
          return;
        }
        fs.mkdirSync(path.dirname(localPath), { recursive: true });
        fs.writeFileSync(localPath, req.body);
      }

      const imageUrl = `/api/media/${encodeURIComponent(safeGameId)}/${encodeURIComponent(fileName)}`;
      const previousCover = game.coverImage;
      if (role === 'cover') {
        game.coverImage = imageUrl;
        game.heroImage = imageUrl;
        writeDb(db);
        if (previousCover && previousCover !== imageUrl) {
          await deleteManagedMediaObjectIfUnused(db.games, previousCover);
        }
      } else {
        if (!game.screenshots.includes(imageUrl)) {
          game.screenshots.push(imageUrl);
        }
        writeDb(db);
      }

      res.status(201).json({ imageUrl, role, game });
    }
  );

  // Admin: Remove Item Image (Cover or Gallery Screenshot)
  app.delete('/api/admin/games/:id/images', requireAdmin, async (req, res) => {
    const db = readDb();
    const game = db.games.find((g) => g.id === req.params.id);
    if (!game) {
      res.status(404).json({ error: 'Catalog item not found.' });
      return;
    }

    const target = req.body?.target === 'cover' ? 'cover' : 'screenshot';
    let removedUrl: string | null = null;

    if (target === 'cover') {
      removedUrl = game.coverImage;
      game.coverImage = `svg:${game.title}`;
      game.heroImage = game.coverImage;
    } else {
      const imageUrl = String(req.body?.imageUrl || '').trim();
      if (!imageUrl) {
        res.status(400).json({ error: 'imageUrl is required to remove a screenshot.' });
        return;
      }
      const nextScreenshots = game.screenshots.filter((s) => s !== imageUrl);
      if (nextScreenshots.length === game.screenshots.length) {
        res.status(404).json({ error: 'Screenshot not found on this catalog item.' });
        return;
      }
      game.screenshots = nextScreenshots;
      removedUrl = imageUrl;
    }

    writeDb(db);
    if (removedUrl) {
      await deleteManagedMediaObjectIfUnused(db.games, removedUrl);
    }
    res.json({ game, removedUrl });
  });

  // Admin: Delete Game
  app.delete('/api/admin/games/:id', requireAdmin, (req, res) => {
    const db = readDb();
    const index = db.games.findIndex((g) => g.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Game not found.' });
      return;
    }
    const [removed] = db.games.splice(index, 1);
    writeDb(db);
    res.json({ deletedId: removed.id });
  });

  // Admin: Verify live Cloudflare R2 bucket connectivity
  app.get('/api/admin/r2/verify', requireAdmin, async (_req, res) => {
    const result = await checkR2BucketConnectivity();
    if (!result.connected || !result.reachable) {
      res.status(503).json(result);
      return;
    }
    res.json(result);
  });

  // Admin: Run full Cloudflare R2 round-trip self-test (Connect -> Upload -> Retrieve -> Delete)
  app.post('/api/admin/r2/self-test', requireAdmin, async (_req, res) => {
    try {
      const report = await runR2RoundTripTest();
      res.status(report.allPassed ? 200 : 502).json(report);
    } catch (err) {
      res.status(502).json({
        timestamp: new Date().toISOString(),
        bucketName: getR2ConfigStatus().bucketName,
        allPassed: false,
        steps: {
          connect: {
            ok: false,
            error: err instanceof Error ? err.message : 'Unexpected R2 self-test failure.',
          },
          upload: { ok: false },
          retrieve: { ok: false },
          delete: { ok: false },
        },
      });
    }
  });

  // Admin: Single-request Private Build Upload to Cloudflare R2 (builds <= 10 MB)
  app.post(
    '/api/admin/games/:id/editions/:editionId/upload',
    requireAdmin,
    express.raw({ type: 'application/octet-stream', limit: '20mb' }),
    async (req, res) => {
      const storageStatus = getR2ConfigStatus();
      if (!storageStatus.connected) {
        res.status(503).json({
          error: `Cloudflare R2 private storage is not connected. Configure ${storageStatus.missingVars.join(', ')} on the server before uploading game builds.`,
          storageStatus,
        });
        return;
      }

      const db = readDb();
      const game = db.games.find((g) => g.id === req.params.id);
      const edition = game?.editions.find((e) => e.id === req.params.editionId);
      if (!game || !edition) {
        res.status(404).json({ error: 'Game or edition not found.' });
        return;
      }

      const rawFileName = decodeHeaderParam(req.headers['x-file-name']);
      const versionHeader = decodeHeaderParam(req.headers['x-build-version']);
      const releaseDateHeader = decodeHeaderParam(req.headers['x-release-date']);
      const releaseNotesHeader = decodeHeaderParam(req.headers['x-release-notes']);
      const availabilityHeader = decodeHeaderParam(req.headers['x-availability']);
      const priceHeader = decodeHeaderParam(req.headers['x-price-ksh']);

      if (!rawFileName) {
        res.status(400).json({ error: 'Build filename header (x-file-name) is required.' });
        return;
      }

      const validated = validatePlatformBuildFile(edition.platform, rawFileName);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Uploaded build file is empty or invalid binary stream.' });
        return;
      }

      const previousR2Key =
        edition.storageProvider === 'cloudflare-r2' ? edition.r2ObjectKey : null;
      const r2ObjectKey = `builds/${game.id}/${edition.id}/${Date.now()}_${validated.cleanBase}`;

      try {
        await uploadBuildToR2(r2ObjectKey, buffer, validated.contentType);
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to store private build binary in Cloudflare R2.',
          storageStatus,
        });
        return;
      }

      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const latestDb = readDb();
      const latestGame = latestDb.games.find((g) => g.id === req.params.id);
      const latestEdition = latestGame?.editions.find((e) => e.id === req.params.editionId);
      if (!latestGame || !latestEdition) {
        deleteBuildFromR2(r2ObjectKey).catch(() => {});
        res.status(404).json({ error: 'Game or edition no longer exists.' });
        return;
      }

      const currentPreviousR2Key =
        latestEdition.storageProvider === 'cloudflare-r2' ? latestEdition.r2ObjectKey : previousR2Key;

      applyUploadedBuildToEdition({
        game: latestGame,
        edition: latestEdition,
        cleanBase: validated.cleanBase,
        sizeBytes: buffer.length,
        r2ObjectKey,
        checksumSha256: sha256,
        versionInput: versionHeader,
        releaseDateInput: releaseDateHeader,
        releaseNotesInput: releaseNotesHeader,
        availabilityInput: availabilityHeader,
        priceInput: priceHeader,
      });

      writeDb(latestDb);

      if (currentPreviousR2Key && currentPreviousR2Key !== r2ObjectKey) {
        deleteBuildFromR2(currentPreviousR2Key).catch(() => {});
      }

      res.json({ edition: latestEdition, storageStatus });
    }
  );

  // Admin: Initiate Multipart R2 Build Upload (for Windows ZIP & Android APK files > 10 MB)
  app.post('/api/admin/games/:id/editions/:editionId/upload/init', requireAdmin, async (req, res) => {
    const storageStatus = getR2ConfigStatus();
    if (!storageStatus.connected) {
      res.status(503).json({
        error: `Cloudflare R2 private storage is not connected. Configure ${storageStatus.missingVars.join(', ')} on the server before uploading game builds.`,
        storageStatus,
      });
      return;
    }

    const db = readDb();
    const game = db.games.find((g) => g.id === req.params.id);
    const edition = game?.editions.find((e) => e.id === req.params.editionId);
    if (!game || !edition) {
      res.status(404).json({ error: 'Game or edition not found.' });
      return;
    }

    const rawFileName = String(req.body?.fileName || '').trim();
    const fileSizeBytes = Number(req.body?.fileSizeBytes || 0);
    if (!rawFileName || !Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
      res.status(400).json({ error: 'Valid fileName and fileSizeBytes are required.' });
      return;
    }

    const validated = validatePlatformBuildFile(edition.platform, rawFileName);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const r2ObjectKey = `builds/${game.id}/${edition.id}/${Date.now()}_${validated.cleanBase}`;
    try {
      const { uploadId } = await initiateR2MultipartUpload(r2ObjectKey, validated.contentType);
      res.json({
        uploadId,
        r2ObjectKey,
        cleanFileName: validated.cleanBase,
        partSizeBytes: 10 * 1024 * 1024,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to initiate multipart build upload on Cloudflare R2.',
        storageStatus,
      });
    }
  });

  // Admin: Upload Single 10 MB Chunk of Multipart Build to Cloudflare R2
  app.put(
    '/api/admin/games/:id/editions/:editionId/upload/part',
    requireAdmin,
    express.raw({ type: 'application/octet-stream', limit: '20mb' }),
    async (req, res) => {
      const storageStatus = getR2ConfigStatus();
      if (!storageStatus.connected) {
        res.status(503).json({
          error: `Cloudflare R2 private storage is not connected (${storageStatus.missingVars.join(', ')}).`,
          storageStatus,
        });
        return;
      }

      const gameId = String(req.params.id || '');
      const editionId = String(req.params.editionId || '');
      const db = readDb();
      const game = db.games.find((g) => g.id === gameId);
      const edition = game?.editions.find((e) => e.id === editionId);
      if (!game || !edition) {
        res.status(404).json({ error: 'Game or edition not found.' });
        return;
      }

      const uploadId = decodeHeaderParam(req.headers['x-upload-id']) || String(req.query.uploadId || '').trim();
      const objectKey = decodeHeaderParam(req.headers['x-object-key']) || String(req.query.objectKey || '').trim();
      const partNumber = Number(req.headers['x-part-number'] || req.query.partNumber || 0);

      if (!uploadId || !Number.isInteger(partNumber) || partNumber < 1) {
        res.status(400).json({ error: 'Valid uploadId and partNumber are required.' });
        return;
      }
      if (!isValidEditionR2Key(objectKey, game.id, edition.id)) {
        res.status(400).json({ error: 'Invalid R2 object key scope for this game edition.' });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length === 0) {
        res.status(400).json({ error: 'Upload chunk is empty.' });
        return;
      }

      try {
        const part = await uploadR2MultipartPart(objectKey, uploadId, partNumber, buffer);
        res.json(part);
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : `Failed uploading part ${partNumber} to Cloudflare R2.`,
        });
      }
    }
  );

  // Admin: Complete Multipart R2 Build Upload & Persist Metadata
  app.post('/api/admin/games/:id/editions/:editionId/upload/complete', requireAdmin, async (req, res) => {
    const storageStatus = getR2ConfigStatus();
    if (!storageStatus.connected) {
      res.status(503).json({
        error: `Cloudflare R2 private storage is not connected (${storageStatus.missingVars.join(', ')}).`,
        storageStatus,
      });
      return;
    }

    const db = readDb();
    const game = db.games.find((g) => g.id === req.params.id);
    const edition = game?.editions.find((e) => e.id === req.params.editionId);
    if (!game || !edition) {
      res.status(404).json({ error: 'Game or edition not found.' });
      return;
    }

    const uploadId = String(req.body?.uploadId || '').trim();
    const objectKey = String(req.body?.r2ObjectKey || '').trim();
    const rawFileName = String(req.body?.fileName || '').trim();
    const fileSizeBytes = Number(req.body?.fileSizeBytes || 0);
    const parts = Array.isArray(req.body?.parts)
      ? (req.body.parts as Array<{ partNumber?: unknown; etag?: unknown }>)
          .map((p) => ({
            partNumber: Number(p.partNumber),
            etag: String(p.etag || '').trim(),
          }))
          .filter((p): p is R2MultipartPart => Number.isInteger(p.partNumber) && p.partNumber >= 1 && Boolean(p.etag))
      : [];

    if (!uploadId || parts.length === 0 || !Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
      res.status(400).json({ error: 'uploadId, fileSizeBytes, and uploaded parts are required.' });
      return;
    }
    if (!isValidEditionR2Key(objectKey, game.id, edition.id)) {
      res.status(400).json({ error: 'Invalid R2 object key scope for this game edition.' });
      return;
    }

    const validated = validatePlatformBuildFile(edition.platform, rawFileName);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const previousR2Key =
      edition.storageProvider === 'cloudflare-r2' ? edition.r2ObjectKey : null;

    try {
      await completeR2MultipartUpload(objectKey, uploadId, parts);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to finalize multipart build in Cloudflare R2.',
        storageStatus,
      });
      return;
    }

    const sha256 =
      typeof req.body?.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(req.body.sha256.trim())
        ? req.body.sha256.trim().toLowerCase()
        : null;

    const latestDb = readDb();
    const latestGame = latestDb.games.find((g) => g.id === req.params.id);
    const latestEdition = latestGame?.editions.find((e) => e.id === req.params.editionId);
    if (!latestGame || !latestEdition) {
      deleteBuildFromR2(objectKey).catch(() => {});
      res.status(404).json({ error: 'Game or edition no longer exists.' });
      return;
    }

    const currentPreviousR2Key =
      latestEdition.storageProvider === 'cloudflare-r2' ? latestEdition.r2ObjectKey : previousR2Key;

    applyUploadedBuildToEdition({
      game: latestGame,
      edition: latestEdition,
      cleanBase: validated.cleanBase,
      sizeBytes: fileSizeBytes,
      r2ObjectKey: objectKey,
      checksumSha256: sha256,
      versionInput: String(req.body?.version || '').trim(),
      releaseDateInput: String(req.body?.releaseDate || '').trim(),
      releaseNotesInput: String(req.body?.releaseNotes || '').trim(),
      availabilityInput: String(req.body?.availability || '').trim(),
      priceInput: req.body?.priceKsh,
    });

    writeDb(latestDb);

    if (currentPreviousR2Key && currentPreviousR2Key !== objectKey) {
      deleteBuildFromR2(currentPreviousR2Key).catch(() => {});
    }

    res.json({ edition: latestEdition, storageStatus });
  });

  // Admin: Abort Multipart R2 Build Upload
  app.post('/api/admin/games/:id/editions/:editionId/upload/abort', requireAdmin, async (req, res) => {
    const gameId = String(req.params.id || '');
    const editionId = String(req.params.editionId || '');
    const uploadId = String(req.body?.uploadId || '').trim();
    const objectKey = String(req.body?.r2ObjectKey || '').trim();

    if (!uploadId || !isValidEditionR2Key(objectKey, gameId, editionId)) {
      res.status(400).json({ error: 'Valid uploadId and r2ObjectKey are required.' });
      return;
    }

    await abortR2MultipartUpload(objectKey, uploadId).catch(() => {});
    res.json({ aborted: true });
  });

  // Admin: Delete Build from Cloudflare R2 and Clear Database Build Record
  app.delete('/api/admin/games/:id/editions/:editionId/build', requireAdmin, async (req, res) => {
    const storageStatus = getR2ConfigStatus();
    const db = readDb();
    const game = db.games.find((g) => g.id === req.params.id);
    const edition = game?.editions.find((e) => e.id === req.params.editionId);
    if (!game || !edition) {
      res.status(404).json({ error: 'Game or edition not found.' });
      return;
    }

    if (edition.storageProvider === 'cloudflare-r2' && edition.r2ObjectKey) {
      if (!storageStatus.connected) {
        res.status(503).json({
          error: `Cloudflare R2 private storage is disconnected (missing: ${storageStatus.missingVars.join(', ')}). Cannot delete remote R2 object safely.`,
          storageStatus,
        });
        return;
      }
      try {
        await deleteBuildFromR2(edition.r2ObjectKey);
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to delete build object from Cloudflare R2.',
          storageStatus,
        });
        return;
      }
    } else if (edition.fileName) {
      const localPath = resolvePrivateBuildPath(edition.fileName);
      if (localPath && fs.existsSync(localPath)) {
        fs.unlinkSync(localPath);
      }
    }

    edition.fileName = null;
    edition.fileSizeBytes = null;
    edition.fileSizeLabel = 'TBA';
    edition.storageProvider = 'none';
    edition.r2ObjectKey = null;
    edition.hasUploadedBuild = false;
    edition.isDemoBuild = true;
    edition.checksumSha256 = null;
    edition.updatedAt = new Date().toISOString();

    writeDb(db);
    res.json({ edition, storageStatus });
  });

  // Admin: Publish Announcement
  app.post('/api/admin/announcements', requireAdmin, (req, res) => {
    const title = String(req.body?.title || '').trim();
    const body = String(req.body?.body || '').trim();
    const category = (['Release', 'Platform', 'Update', 'Security'].includes(req.body?.category)
      ? req.body.category
      : 'Release') as Announcement['category'];
    const pinned = Boolean(req.body?.pinned);

    if (title.length < 3 || body.length < 10) {
      res.status(400).json({ error: 'Announcement title and message body are required.' });
      return;
    }

    const db = readDb();
    const announcement: Announcement = {
      id: `ann-${crypto.randomBytes(4).toString('hex')}`,
      title,
      category,
      publishedAt: new Date().toISOString().slice(0, 10),
      body,
      pinned,
    };
    db.announcements.unshift(announcement);
    writeDb(db);
    res.status(201).json({ announcement });
  });

  // Admin: Delete Announcement
  app.delete('/api/admin/announcements/:id', requireAdmin, (req, res) => {
    const db = readDb();
    const idx = db.announcements.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    db.announcements.splice(idx, 1);
    writeDb(db);
    res.json({ deletedId: req.params.id });
  });

  // Admin: Update Support Ticket Status
  app.patch('/api/admin/support/:id', requireAdmin, (req, res) => {
    const status = req.body?.status;
    if (!['open', 'in-review', 'resolved'].includes(status)) {
      res.status(400).json({ error: 'Invalid ticket status.' });
      return;
    }
    const db = readDb();
    const ticket = db.supportTickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    ticket.status = status;
    writeDb(db);
    res.json({ ticket });
  });

  // Ensure unmatched /api/* routes and Express errors under /api never fall through to SPA HTML
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.path}`,
    });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
    const message =
      err instanceof SyntaxError && status === 400
        ? 'Invalid JSON request payload.'
        : err instanceof Error && err.message
          ? err.message
          : 'Internal API server error.';
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const viteReady = import('vite')
      .then(({ createServer: createViteServer }) =>
        createViteServer({
          server: { middlewareMode: true },
          appType: 'spa',
        })
      )
      .catch((err) => {
        console.error('Failed to initialize Vite dev middleware:', err);
        process.exit(1);
      });
    app.use((req, res, next) => {
      viteReady
        .then((vite) => {
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SAMCORP GAME STORE server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SAMCORP GAME STORE server:', err);
  process.exit(1);
});
