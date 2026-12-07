/**
 * SAMCORP GAME STORE — Cloudflare Workers Edge API & Static Asset Router
 *
 * Deployment architecture:
 * - Cloudflare Workers Static Assets (`env.ASSETS`) serves ./dist with SPA fallback
 * - All /api/* routes are handled here on the Edge Worker
 * - Cloudflare D1 (`env.DB`) stores catalog, editions, users, orders, wishlist, library, downloads, announcements, and support tickets
 * - Cloudflare R2 (`env.BUILDS_BUCKET` binding or S3 API secrets) stores private game builds
 * - Graceful read-only demonstration catalog fallback if D1 is not yet bound
 */

import { SEED_ANNOUNCEMENTS, SEED_APPS, SEED_GAMES } from '../server/seedData.ts';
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
} from '../server/payments.ts';
import type {
  AdminCustomerSummary,
  Announcement,
  CatalogCategory,
  DownloadLog,
  EditionAvailability,
  EditionKey,
  GameEdition,
  GameProduct,
  LibraryItem,
  OrderRecord,
  OrderStatus,
  PaymentChannel,
  PaymentProcessor,
  StoreChannel,
  SupportTicket,
  WishlistItem,
} from '../src/types.ts';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatement;
}

interface R2ObjectBody {
  key: string;
  size: number;
  etag?: string;
  httpEtag?: string;
  httpMetadata?: { contentType?: string };
  body: ReadableStream;
  text(): Promise<string>;
}

interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

interface R2MultipartUpload {
  uploadId: string;
  key: string;
  uploadPart(partNumber: number, value: ArrayBuffer | Uint8Array | ReadableStream): Promise<R2UploadedPart>;
  abort(): Promise<void>;
  complete(uploadedParts: R2UploadedPart[]): Promise<R2ObjectBody>;
}

interface R2BucketBinding {
  head(key: string): Promise<{ key: string; size: number; etag?: string } | null>;
  get(key: string): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string | ReadableStream,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<{ key: string; size: number; etag?: string } | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: { limit?: number; prefix?: string }): Promise<{
    objects: Array<{ key: string; size: number }>;
    truncated: boolean;
  }>;
  createMultipartUpload?(
    key: string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<R2MultipartUpload>;
  resumeMultipartUpload?(key: string, uploadId: string): R2MultipartUpload;
}

interface AssetsFetcher {
  fetch(request: Request | string): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsFetcher;
  DB?: D1DatabaseBinding;
  BUILDS_BUCKET?: R2BucketBinding;
  PAYSTACK_SECRET_KEY?: string;
  PAYSTACK_MPESA_ENABLED?: string;
  PAYSTACK_CARD_ENABLED?: string;
  PAYSTACK_GOOGLE_PAY_ENABLED?: string;
  PAYSTACK_APPLE_PAY_ENABLED?: string;
  PAYPAL_CLIENT_ID?: string;
  PAYPAL_CLIENT_SECRET?: string;
  PAYPAL_MODE?: string;
  PAYPAL_WEBHOOK_ID?: string;
  PAYPAL_KES_PER_USD?: string;
  SESSION_SECRET?: string;
  ADMIN_PASSCODE?: string;
  APP_URL?: string;
  APP_NAME?: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_WORKER_NAME?: string;
  SUPPORT_EMAIL?: string;
}

interface SessionClaims {
  sub: string;
  role: 'customer' | 'admin';
  email?: string;
  exp: number;
}

interface DownloadClaims {
  gameId: string;
  editionId: EditionKey;
  userId: string | null;
  version: string;
  exp: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// Fallback isolate secret if SESSION_SECRET is unset (prevents crashes during initial setup)
let fallbackIsolateSecret: string | null = null;
function getSessionSecret(env: WorkerEnv): string {
  const configured = env.SESSION_SECRET?.trim();
  if (configured) return configured;
  if (!fallbackIsolateSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    fallbackIsolateSecret = bytesToHex(bytes);
  }
  return fallbackIsolateSecret;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeBase64UrlJson(value: unknown): string {
  return bytesToBase64Url(textEncoder.encode(JSON.stringify(value)));
}

function decodeBase64UrlJson<T>(input: string): T | null {
  try {
    return JSON.parse(textDecoder.decode(base64UrlToBytes(input))) as T;
  } catch {
    return null;
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

async function sha256Bytes(data: Uint8Array | string): Promise<Uint8Array> {
  const input = typeof data === 'string' ? textEncoder.encode(data) : data;
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return new Uint8Array(digest);
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  return bytesToHex(await sha256Bytes(data));
}

async function hmacSha256Bytes(keyData: Uint8Array | string, payload: string): Promise<Uint8Array> {
  const rawKey = typeof keyData === 'string' ? textEncoder.encode(keyData) : keyData;
  const keyCopy = new Uint8Array(rawKey.byteLength);
  keyCopy.set(rawKey);
  const key = await crypto.subtle.importKey(
    'raw',
    keyCopy.buffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return new Uint8Array(sig);
}

async function hmacSha256Hex(keyData: Uint8Array | string, payload: string): Promise<string> {
  return bytesToHex(await hmacSha256Bytes(keyData, payload));
}

async function hmacSha512Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt.buffer,
      iterations: 100_000,
    },
    baseKey,
    256
  );
  return `pbkdf2$${saltHex}$${bytesToHex(new Uint8Array(derived))}`;
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  const salt = hexToBytes(saltHex);
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  const baseKey = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltCopy.buffer,
      iterations: 100_000,
    },
    baseKey,
    256
  );
  return timingSafeEqualStr(bytesToHex(new Uint8Array(derived)), hashHex);
}

async function verifyEnvPasscode(candidate: string, configured: string): Promise<boolean> {
  const a = await sha256Hex(candidate);
  const b = await sha256Hex(configured);
  return timingSafeEqualStr(a, b);
}

async function signAuthToken(
  env: WorkerEnv,
  claims: Omit<SessionClaims, 'exp'>,
  ttlSeconds = 60 * 60 * 24 * 7
): Promise<string> {
  const payload: SessionClaims = {
    ...claims,
    exp: Date.now() + ttlSeconds * 1000,
  };
  const encoded = encodeBase64UrlJson(payload);
  const sig = bytesToBase64Url(await hmacSha256Bytes(getSessionSecret(env), encoded));
  return `${encoded}.${sig}`;
}

async function verifyAuthToken(env: WorkerEnv, token: string): Promise<SessionClaims | null> {
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = bytesToBase64Url(await hmacSha256Bytes(getSessionSecret(env), encoded));
  if (!timingSafeEqualStr(sig, expected)) return null;
  const parsed = decodeBase64UrlJson<SessionClaims>(encoded);
  if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
  return parsed;
}

async function signDownloadToken(
  env: WorkerEnv,
  claims: Omit<DownloadClaims, 'exp'>,
  ttlSeconds = 300
): Promise<string> {
  const payload: DownloadClaims = {
    ...claims,
    exp: Date.now() + ttlSeconds * 1000,
  };
  const encoded = encodeBase64UrlJson(payload);
  const sig = bytesToBase64Url(await hmacSha256Bytes(getSessionSecret(env), encoded));
  return `${encoded}.${sig}`;
}

async function verifyDownloadToken(env: WorkerEnv, token: string): Promise<DownloadClaims | null> {
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = bytesToBase64Url(await hmacSha256Bytes(getSessionSecret(env), encoded));
  if (!timingSafeEqualStr(sig, expected)) return null;
  const parsed = decodeBase64UrlJson<DownloadClaims>(encoded);
  if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
  return parsed;
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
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
  bytes: Uint8Array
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
  env: WorkerEnv,
  db: D1DatabaseBinding,
  mediaUrl: string
): Promise<void> {
  const parsed = parseManagedMediaUrl(mediaUrl);
  if (!parsed) return;
  const allGames = await loadGamesFromD1(db);
  const stillReferenced = allGames.some(
    (g) => g.coverImage === mediaUrl || g.heroImage === mediaUrl || g.screenshots.includes(mediaUrl)
  );
  if (stillReferenced) return;

  if (env.BUILDS_BUCKET) {
    await env.BUILDS_BUCKET.delete(parsed.objectKey).catch(() => {});
    return;
  }
  const s3 = getS3R2Credentials(env);
  if (s3.creds) {
    await s3Request({ creds: s3.creds, method: 'DELETE', key: parsed.objectKey }).catch(() => {});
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
      fileName: null,
      r2ObjectKey: null,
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

function decodeHeaderParam(value: string | null): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

function validatePlatformBuildFile(
  platform: 'Windows' | 'Android',
  rawFileName: string
): { ok: true; cleanBase: string; contentType: string } | { ok: false; error: string } {
  const base = rawFileName.split(/[\\/]/).pop() || '';
  const cleanBase = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleanBase || cleanBase === '.' || cleanBase === '..') {
    return { ok: false, error: 'Invalid build filename.' };
  }
  const dotIdx = cleanBase.lastIndexOf('.');
  const ext = dotIdx >= 0 ? cleanBase.slice(dotIdx).toLowerCase() : '';
  if (platform === 'Windows' && ext !== '.zip') {
    return { ok: false, error: 'Windows builds must be packaged as a .zip archive.' };
  }
  if (platform === 'Android' && ext !== '.apk') {
    return { ok: false, error: 'Android builds must be packaged as an .apk file.' };
  }
  return {
    ok: true,
    cleanBase,
    contentType:
      platform === 'Windows' ? 'application/zip' : 'application/vnd.android.package-archive',
  };
}

function isValidEditionR2Key(objectKey: string, gameId: string, editionId: string): boolean {
  const prefix = `builds/${gameId}/${editionId}/`;
  return (
    objectKey.startsWith(prefix) &&
    objectKey.length > prefix.length &&
    !objectKey.includes('..') &&
    /^[a-zA-Z0-9._/-]+$/.test(objectKey)
  );
}

// ---------- D1 Database Bootstrap & Mapping ----------

let d1Bootstrapped = false;

const D1_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    phone_number TEXT,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    store_channel TEXT NOT NULL DEFAULT 'games',
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    developer TEXT NOT NULL,
    publisher TEXT NOT NULL,
    category TEXT NOT NULL,
    release_date TEXT NOT NULL,
    featured INTEGER NOT NULL DEFAULT 0,
    is_latest INTEGER NOT NULL DEFAULT 0,
    is_demo_data INTEGER NOT NULL DEFAULT 1,
    short_description TEXT NOT NULL,
    full_description TEXT NOT NULL,
    cover_image TEXT NOT NULL,
    hero_image TEXT NOT NULL,
    screenshots_json TEXT NOT NULL,
    video_url TEXT,
    features_json TEXT NOT NULL,
    system_requirements_json TEXT NOT NULL,
    update_history_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS game_editions (
    id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    label TEXT NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('Windows', 'Android')),
    tier TEXT NOT NULL CHECK (tier IN ('Lite', 'Full')),
    price_ksh INTEGER NOT NULL DEFAULT 0,
    version TEXT NOT NULL,
    release_date TEXT NOT NULL,
    release_notes TEXT NOT NULL DEFAULT '',
    availability TEXT NOT NULL CHECK (availability IN ('available', 'coming-soon')),
    file_size_label TEXT NOT NULL,
    file_size_bytes INTEGER,
    private_file_key TEXT,
    storage_provider TEXT NOT NULL DEFAULT 'none',
    r2_object_key TEXT,
    has_uploaded_build INTEGER NOT NULL DEFAULT 0,
    is_demo_build INTEGER NOT NULL DEFAULT 1,
    checksum_sha256 TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (game_id, id),
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    game_id TEXT NOT NULL,
    game_title TEXT NOT NULL,
    edition_id TEXT NOT NULL,
    edition_label TEXT NOT NULL,
    amount_ksh INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'KES',
    channel TEXT NOT NULL CHECK (channel IN ('mpesa', 'card', 'paypal', 'google_pay', 'apple_pay')),
    processor TEXT NOT NULL DEFAULT 'paystack',
    processor_order_id TEXT UNIQUE,
    processor_transaction_id TEXT UNIQUE,
    settlement_currency TEXT NOT NULL DEFAULT 'KES',
    settlement_amount TEXT,
    authorization_url TEXT,
    idempotency_key TEXT UNIQUE,
    mpesa_phone TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'unconfigured')),
    paystack_status_text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    paid_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS library_entitlements (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    edition_id TEXT NOT NULL,
    order_id TEXT,
    granted_at TEXT NOT NULL,
    installed_version TEXT NOT NULL,
    UNIQUE (user_id, game_id, edition_id)
  )`,
  `CREATE TABLE IF NOT EXISTS wishlist (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    added_at TEXT NOT NULL,
    UNIQUE (user_id, game_id)
  )`,
  `CREATE TABLE IF NOT EXISTS download_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    customer_email TEXT,
    game_id TEXT NOT NULL,
    game_title TEXT NOT NULL,
    edition_id TEXT NOT NULL,
    edition_label TEXT NOT NULL,
    platform TEXT NOT NULL,
    version TEXT NOT NULL,
    is_demo INTEGER NOT NULL,
    downloaded_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    published_at TEXT NOT NULL,
    body TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    subject TEXT NOT NULL,
    game_title TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'in-review', 'resolved')),
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_config (
    id TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    claimed_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS store_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

async function upsertGameInD1(db: D1DatabaseBinding, game: GameProduct): Promise<void> {
  const storeChannel: StoreChannel = game.storeChannel === 'apps' ? 'apps' : 'games';
  await db
    .prepare(
      `INSERT INTO games (
        id, slug, store_channel, title, subtitle, developer, publisher, category, release_date,
        featured, is_latest, is_demo_data, short_description, full_description,
        cover_image, hero_image, screenshots_json, video_url, features_json,
        system_requirements_json, update_history_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        store_channel = excluded.store_channel,
        title = excluded.title,
        subtitle = excluded.subtitle,
        developer = excluded.developer,
        category = excluded.category,
        featured = excluded.featured,
        is_latest = excluded.is_latest,
        is_demo_data = excluded.is_demo_data,
        short_description = excluded.short_description,
        full_description = excluded.full_description,
        cover_image = excluded.cover_image,
        hero_image = excluded.hero_image,
        screenshots_json = excluded.screenshots_json,
        video_url = excluded.video_url,
        features_json = excluded.features_json,
        system_requirements_json = excluded.system_requirements_json,
        update_history_json = excluded.update_history_json`
    )
    .bind(
      game.id,
      game.slug,
      storeChannel,
      game.title,
      game.subtitle,
      game.developer,
      game.publisher,
      game.category,
      game.releaseDate,
      game.featured ? 1 : 0,
      game.isLatest ? 1 : 0,
      game.isDemoData ? 1 : 0,
      game.shortDescription,
      game.fullDescription,
      game.coverImage,
      game.heroImage,
      JSON.stringify(game.screenshots),
      game.videoUrl,
      JSON.stringify(game.features),
      JSON.stringify(game.systemRequirements),
      JSON.stringify(game.updateHistory)
    )
    .run();

  for (const ed of game.editions) {
    await db
      .prepare(
        `INSERT INTO game_editions (
          id, game_id, label, platform, tier, price_ksh, version, release_date,
          release_notes, availability, file_size_label, file_size_bytes,
          private_file_key, storage_provider, r2_object_key, has_uploaded_build,
          is_demo_build, checksum_sha256, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(game_id, id) DO UPDATE SET
          label = excluded.label,
          platform = excluded.platform,
          tier = excluded.tier,
          price_ksh = excluded.price_ksh,
          version = excluded.version,
          release_date = excluded.release_date,
          release_notes = excluded.release_notes,
          availability = excluded.availability,
          file_size_label = excluded.file_size_label,
          file_size_bytes = excluded.file_size_bytes,
          private_file_key = excluded.private_file_key,
          storage_provider = excluded.storage_provider,
          r2_object_key = excluded.r2_object_key,
          has_uploaded_build = excluded.has_uploaded_build,
          is_demo_build = excluded.is_demo_build,
          checksum_sha256 = excluded.checksum_sha256,
          updated_at = excluded.updated_at`
      )
      .bind(
        ed.id,
        game.id,
        ed.label,
        ed.platform,
        ed.tier,
        ed.priceKsh,
        ed.version,
        ed.releaseDate,
        ed.releaseNotes,
        ed.availability,
        ed.fileSizeLabel,
        ed.fileSizeBytes,
        ed.fileName,
        ed.storageProvider,
        ed.r2ObjectKey,
        ed.hasUploadedBuild ? 1 : 0,
        ed.isDemoBuild ? 1 : 0,
        ed.checksumSha256,
        ed.updatedAt
      )
      .run();
  }
}

async function migrateOrdersTableIfNeeded(db: D1DatabaseBinding): Promise<void> {
  const existing = await db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'")
    .first<{ sql: string | null }>();
  const ddl = existing?.sql || '';
  if (
    ddl &&
    ddl.includes("'paypal'") &&
    ddl.includes('processor_transaction_id') &&
    ddl.includes('idempotency_key')
  ) {
    return;
  }
  if (!ddl) return;

  await db.prepare('DROP TABLE IF EXISTS orders_v2').run();
  await db
    .prepare(
      `CREATE TABLE orders_v2 (
        id TEXT PRIMARY KEY,
        reference TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        game_id TEXT NOT NULL,
        game_title TEXT NOT NULL,
        edition_id TEXT NOT NULL,
        edition_label TEXT NOT NULL,
        amount_ksh INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'KES',
        channel TEXT NOT NULL CHECK (channel IN ('mpesa', 'card', 'paypal', 'google_pay', 'apple_pay')),
        processor TEXT NOT NULL DEFAULT 'paystack',
        processor_order_id TEXT UNIQUE,
        processor_transaction_id TEXT UNIQUE,
        settlement_currency TEXT NOT NULL DEFAULT 'KES',
        settlement_amount TEXT,
        authorization_url TEXT,
        idempotency_key TEXT UNIQUE,
        mpesa_phone TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'unconfigured')),
        paystack_status_text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        paid_at TEXT
      )`
    )
    .run();

  await db
    .prepare(
      `INSERT INTO orders_v2 (
        id, reference, user_id, customer_email, customer_name, game_id, game_title,
        edition_id, edition_label, amount_ksh, currency, channel, processor,
        settlement_currency, settlement_amount, mpesa_phone, status, paystack_status_text,
        created_at, paid_at
      )
      SELECT
        id, reference, user_id, customer_email, customer_name, game_id, game_title,
        edition_id, edition_label, amount_ksh, currency, channel, 'paystack',
        'KES', CAST(amount_ksh AS TEXT), mpesa_phone, status, paystack_status_text,
        created_at, paid_at
      FROM orders`
    )
    .run();

  await db.prepare('DROP TABLE orders').run();
  await db.prepare('ALTER TABLE orders_v2 RENAME TO orders').run();
}

async function ensureGamesStoreChannelColumn(db: D1DatabaseBinding): Promise<void> {
  const { results } = await db.prepare('PRAGMA table_info(games)').all<{ name: string }>();
  const hasColumn = results.some((col) => col.name === 'store_channel');
  if (!hasColumn) {
    await db
      .prepare("ALTER TABLE games ADD COLUMN store_channel TEXT NOT NULL DEFAULT 'games'")
      .run();
  }
}

async function ensureD1Ready(db: D1DatabaseBinding): Promise<void> {
  if (d1Bootstrapped) return;
  for (const stmt of D1_SCHEMA_STATEMENTS) {
    await db.prepare(stmt).run();
  }
  await ensureGamesStoreChannelColumn(db);
  await migrateOrdersTableIfNeeded(db);
  await db
    .prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_processor_order_id ON orders(processor_order_id)')
    .run();
  await db
    .prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_processor_tx_id ON orders(processor_transaction_id)')
    .run();
  await db
    .prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key ON orders(idempotency_key)')
    .run();
  const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM games').first<{ cnt: number }>();
  if (!countRow || Number(countRow.cnt) === 0) {
    for (const game of SEED_GAMES) {
      await upsertGameInD1(db, game);
    }
  }
  const appsMeta = await db
    .prepare("SELECT value FROM store_meta WHERE key = 'apps_seeded_v1'")
    .first<{ value: string }>();
  if (!appsMeta) {
    const existingAppCount = await db
      .prepare("SELECT COUNT(*) AS cnt FROM games WHERE store_channel = 'apps'")
      .first<{ cnt: number }>();
    if (!existingAppCount || Number(existingAppCount.cnt) === 0) {
      for (const appSlot of SEED_APPS) {
        await upsertGameInD1(db, appSlot);
      }
    }
    await db
      .prepare("INSERT OR REPLACE INTO store_meta (key, value) VALUES ('apps_seeded_v1', '1')")
      .run();
  }
  const annCountRow = await db.prepare('SELECT COUNT(*) AS cnt FROM announcements').first<{ cnt: number }>();
  if (!annCountRow || Number(annCountRow.cnt) === 0) {
    for (const ann of SEED_ANNOUNCEMENTS) {
      await db
        .prepare(
          'INSERT OR IGNORE INTO announcements (id, title, category, published_at, body, pinned) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(ann.id, ann.title, ann.category, ann.publishedAt, ann.body, ann.pinned ? 1 : 0)
        .run();
    }
  }
  d1Bootstrapped = true;
}

interface GameRow {
  id: string;
  slug: string;
  store_channel?: string;
  title: string;
  subtitle: string;
  developer: string;
  publisher: string;
  category: string;
  release_date: string;
  featured: number;
  is_latest: number;
  is_demo_data: number;
  short_description: string;
  full_description: string;
  cover_image: string;
  hero_image: string;
  screenshots_json: string;
  video_url: string | null;
  features_json: string;
  system_requirements_json: string;
  update_history_json: string;
}

interface EditionRow {
  id: string;
  game_id: string;
  label: string;
  platform: 'Windows' | 'Android';
  tier: 'Lite' | 'Full';
  price_ksh: number;
  version: string;
  release_date: string;
  release_notes: string;
  availability: EditionAvailability;
  file_size_label: string;
  file_size_bytes: number | null;
  private_file_key: string | null;
  storage_provider: 'cloudflare-r2' | 'none';
  r2_object_key: string | null;
  has_uploaded_build: number;
  is_demo_build: number;
  checksum_sha256: string | null;
  updated_at: string;
}

const EDITION_ORDER: Record<string, number> = {
  'windows-lite': 0,
  'windows-full': 1,
  'android-lite': 2,
  'android-full': 3,
};

function mapEditionRow(row: EditionRow): GameEdition {
  return {
    id: row.id as EditionKey,
    label: row.label,
    platform: row.platform,
    tier: row.tier,
    priceKsh: Number(row.price_ksh || 0),
    version: row.version,
    releaseDate: row.release_date,
    releaseNotes: row.release_notes || '',
    availability: row.availability,
    fileSizeLabel: row.file_size_label,
    fileSizeBytes: row.file_size_bytes !== null ? Number(row.file_size_bytes) : null,
    fileName: row.private_file_key || null,
    storageProvider: row.storage_provider === 'cloudflare-r2' ? 'cloudflare-r2' : 'none',
    r2ObjectKey: row.r2_object_key || null,
    hasUploadedBuild: Boolean(row.has_uploaded_build),
    isDemoBuild: Boolean(row.is_demo_build),
    checksumSha256: row.checksum_sha256 || null,
    updatedAt: row.updated_at,
  };
}

function mapGameRow(row: GameRow, editions: GameEdition[]): GameProduct {
  const safeParse = <T>(raw: string, fallback: T): T => {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  return {
    id: row.id,
    slug: row.slug,
    storeChannel: row.store_channel === 'apps' ? 'apps' : 'games',
    title: row.title,
    subtitle: row.subtitle,
    developer: row.developer,
    publisher: row.publisher,
    category: row.category as CatalogCategory,
    releaseDate: row.release_date,
    featured: Boolean(row.featured),
    isLatest: Boolean(row.is_latest),
    isDemoData: Boolean(row.is_demo_data),
    shortDescription: row.short_description,
    fullDescription: row.full_description,
    coverImage: row.cover_image,
    heroImage: row.hero_image,
    screenshots: safeParse<string[]>(row.screenshots_json, []),
    videoUrl: row.video_url || null,
    features: safeParse<string[]>(row.features_json, []),
    systemRequirements: safeParse(row.system_requirements_json, {
      windows: { os: '', processor: '', memory: '', graphics: '', storage: '' },
      android: { os: '', processor: '', memory: '', storage: '' },
    }),
    editions: [...editions].sort((a, b) => (EDITION_ORDER[a.id] ?? 99) - (EDITION_ORDER[b.id] ?? 99)),
    updateHistory: safeParse(row.update_history_json, []),
  };
}

async function loadGamesFromD1(db: D1DatabaseBinding): Promise<GameProduct[]> {
  await ensureD1Ready(db);
  const { results: gameRows } = await db
    .prepare('SELECT * FROM games ORDER BY featured DESC, rowid ASC')
    .all<GameRow>();
  const { results: edRows } = await db.prepare('SELECT * FROM game_editions').all<EditionRow>();

  const byGame = new Map<string, GameEdition[]>();
  for (const edRow of edRows) {
    const list = byGame.get(edRow.game_id) || [];
    list.push(mapEditionRow(edRow));
    byGame.set(edRow.game_id, list);
  }
  return gameRows.map((g) => mapGameRow(g, byGame.get(g.id) || []));
}

async function loadSingleGameFromD1(db: D1DatabaseBinding, gameId: string): Promise<GameProduct | null> {
  await ensureD1Ready(db);
  const row = await db.prepare('SELECT * FROM games WHERE id = ?').bind(gameId).first<GameRow>();
  if (!row) return null;
  const { results: edRows } = await db
    .prepare('SELECT * FROM game_editions WHERE game_id = ?')
    .bind(gameId)
    .all<EditionRow>();
  return mapGameRow(row, edRows.map(mapEditionRow));
}

// ---------- Cloudflare R2 Adapter (Native Binding + S3 SigV4 Fallback) ----------

interface S3R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

function getS3R2Credentials(env: WorkerEnv): {
  creds: S3R2Credentials | null;
  missingVars: string[];
  bucketName: string | null;
} {
  const vars = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ] as const;
  const values: Record<string, string> = {};
  const missingVars: string[] = [];
  for (const key of vars) {
    const val = String(env[key] || '').trim();
    if (!val) missingVars.push(key);
    values[key] = val;
  }
  if (missingVars.length > 0) {
    return { creds: null, missingVars, bucketName: values.R2_BUCKET_NAME || null };
  }
  return {
    creds: {
      accountId: values.R2_ACCOUNT_ID,
      accessKeyId: values.R2_ACCESS_KEY_ID,
      secretAccessKey: values.R2_SECRET_ACCESS_KEY,
      bucketName: values.R2_BUCKET_NAME,
    },
    missingVars: [],
    bucketName: values.R2_BUCKET_NAME,
  };
}

function getEdgeR2Status(env: WorkerEnv): {
  provider: 'cloudflare-r2';
  connected: boolean;
  bucketName: string | null;
  missingVars: string[];
} {
  if (env.BUILDS_BUCKET) {
    return {
      provider: 'cloudflare-r2',
      connected: true,
      bucketName: env.R2_BUCKET_NAME?.trim() || 'samcorp-game-files',
      missingVars: [],
    };
  }
  const s3 = getS3R2Credentials(env);
  return {
    provider: 'cloudflare-r2',
    connected: Boolean(s3.creds),
    bucketName: s3.bucketName,
    missingVars: s3.missingVars,
  };
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

async function signS3Headers(params: {
  creds: S3R2Credentials;
  method: string;
  canonicalUri: string;
  queryEntries?: Array<[string, string]>;
  headers?: Record<string, string>;
  payload: Uint8Array | string;
}): Promise<{ url: string; headers: Record<string, string> }> {
  const { creds, method, canonicalUri, queryEntries = [], payload } = params;
  const host = `${creds.accountId}.r2.cloudflarestorage.com`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const payloadHash = await sha256Hex(payload);

  const rawHeaders: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.headers) {
    for (const [k, v] of Object.entries(params.headers)) {
      rawHeaders[k.toLowerCase()] = v.trim();
    }
  }

  const sortedQuery = [...queryEntries]
    .map(([k, v]): [string, string] => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = sortedQuery.map(([k, v]) => `${k}=${v}`).join('&');

  const sortedHeaderKeys = Object.keys(rawHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${rawHeaders[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256Bytes(`AWS4${creds.secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256Bytes(kDate, region);
  const kService = await hmacSha256Bytes(kRegion, service);
  const kSigning = await hmacSha256Bytes(kService, 'aws4_request');
  const signature = await hmacSha256Hex(kSigning, stringToSign);

  const finalHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.headers) {
    for (const [k, v] of Object.entries(params.headers)) {
      if (k.toLowerCase() !== 'host') finalHeaders[k] = v;
    }
  }

  const url = `https://${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
  return { url, headers: finalHeaders };
}

async function createS3PresignedGetUrl(
  creds: S3R2Credentials,
  key: string,
  downloadFilename: string,
  expiresSeconds = 300,
  responseContentType?: string
): Promise<string> {
  const host = `${creds.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeRfc3986(creds.bucketName)}/${encodeS3Path(key)}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;

  const queryEntries: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${creds.accessKeyId}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
    ['response-content-disposition', `attachment; filename="${downloadFilename.replace(/"/g, '')}"`],
  ];
  if (responseContentType) {
    queryEntries.push(['response-content-type', responseContentType]);
  }

  const sortedQuery = queryEntries
    .map(([k, v]): [string, string] => [encodeRfc3986(k), encodeRfc3986(v)])
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = sortedQuery.map(([k, v]) => `${k}=${v}`).join('&');

  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256Bytes(`AWS4${creds.secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256Bytes(kDate, 'auto');
  const kService = await hmacSha256Bytes(kRegion, 's3');
  const kSigning = await hmacSha256Bytes(kService, 'aws4_request');
  const signature = await hmacSha256Hex(kSigning, stringToSign);

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

function formatS3Error(op: string, status: number, bodyText: string): string {
  const code = bodyText.match(/<Code>([^<]+)<\/Code>/)?.[1] || '';
  const msg = bodyText.match(/<Message>([^<]+)<\/Message>/)?.[1] || '';
  return `${op} failed (HTTP ${status}${code ? ` ${code}` : ''}): ${msg || bodyText.slice(0, 180) || 'R2 rejected request'}`;
}

async function s3Request(params: {
  creds: S3R2Credentials;
  method: string;
  key?: string;
  queryEntries?: Array<[string, string]>;
  headers?: Record<string, string>;
  payload?: Uint8Array | string;
}): Promise<Response> {
  const canonicalUri = params.key
    ? `/${encodeRfc3986(params.creds.bucketName)}/${encodeS3Path(params.key)}`
    : `/${encodeRfc3986(params.creds.bucketName)}`;
  const payload = params.payload ?? new Uint8Array(0);
  const signed = await signS3Headers({
    creds: params.creds,
    method: params.method,
    canonicalUri,
    queryEntries: params.queryEntries,
    headers: params.headers,
    payload,
  });
  let body: BodyInit | undefined;
  if (params.method !== 'GET' && params.method !== 'HEAD') {
    if (typeof payload === 'string') {
      body = payload;
    } else {
      const copy = new Uint8Array(payload.byteLength);
      copy.set(payload);
      body = copy.buffer;
    }
  }
  return fetch(signed.url, {
    method: params.method,
    headers: signed.headers,
    body,
  });
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function validateS3CredentialsFormat(env: WorkerEnv) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secret = (env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (env.R2_BUCKET_NAME || '').trim();
  return {
    accountIdLength: accountId.length,
    accountIdValidHex32: /^[a-f0-9]{32}$/i.test(accountId),
    accountIdHasUrlOrDomain: /https?:|cloudflarestorage\.com|\//i.test(accountId),
    accessKeyIdLength: accessKeyId.length,
    accessKeyIdValidHex32: /^[a-f0-9]{32}$/i.test(accessKeyId),
    accessKeyIdMatchesAccountId: Boolean(accountId && accessKeyId && accountId === accessKeyId),
    secretAccessKeyLength: secret.length,
    secretAccessKeyValidHex64: /^[a-f0-9]{64}$/i.test(secret),
    secretMatchesAccessKeyId: Boolean(secret && accessKeyId && secret === accessKeyId),
    secretMatchesAccountId: Boolean(secret && accountId && secret === accountId),
    bucketNameValid: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName),
    endpointHostPattern: accountId ? `${accountId}.r2.cloudflarestorage.com` : undefined,
    hasSurroundingQuotesOrSpaces: [
      env.R2_ACCOUNT_ID,
      env.R2_ACCESS_KEY_ID,
      env.R2_SECRET_ACCESS_KEY,
      env.R2_BUCKET_NAME,
    ].some((v) => typeof v === 'string' && v !== v.trim()),
  };
}

// ---------- Helpers for Auth & Route Responses ----------

function jsonError(message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return Response.json({ error: message, ...extra }, { status });
}

function requireD1Response(): Response {
  return jsonError(
    'Cloudflare D1 database binding ("DB") is not configured on this Worker yet. Run `npx wrangler d1 create samcorp-game-store-db`, bind DB in wrangler.toml, and redeploy.',
    503
  );
}

async function authenticateCustomer(request: Request, env: WorkerEnv): Promise<SessionClaims | null> {
  const token = extractBearerToken(request);
  if (!token) return null;
  const claims = await verifyAuthToken(env, token);
  if (!claims || claims.role !== 'customer') return null;
  return claims;
}

async function authenticateAdmin(request: Request, env: WorkerEnv): Promise<SessionClaims | null> {
  const token = extractBearerToken(request);
  if (!token) return null;
  const claims = await verifyAuthToken(env, token);
  if (!claims || claims.role !== 'admin') return null;
  return claims;
}

function normalizeEditionBuild(
  game: GameProduct,
  edition: GameEdition,
  params: {
    cleanBase: string;
    sizeBytes: number;
    r2ObjectKey: string;
    checksumSha256: string | null;
    versionInput: string;
    releaseDateInput: string;
    releaseNotesInput: string;
    availabilityInput: string;
    priceInput: string | number | undefined;
  }
): void {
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
  if (params.releaseNotesInput) edition.releaseNotes = params.releaseNotesInput;
  edition.availability = params.availabilityInput === 'coming-soon' ? 'coming-soon' : 'available';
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

function buildDemoManifestResponse(game: GameProduct, edition: GameEdition): Response {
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
    'No real executable binary has been uploaded to private Cloudflare R2 storage for this edition yet.',
    'Upload an actual Windows (.zip) or Android (.apk) build in the SAMCORP Admin Console',
    'to serve real binary files through this same private signed endpoint.',
    '',
  ].join('\n');

  return new Response(manifestBody, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="${manifestName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

// ---------- Main Cloudflare Worker Handler ----------

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const rawPathname = url.pathname;
    const method = request.method.toUpperCase();

    // Serve static frontend assets for any non-API route
    if (rawPathname !== '/api' && !rawPathname.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return new Response(
        'SAMCORP GAME STORE: Cloudflare [assets] binding (ASSETS) is not attached. Deploy with wrangler.toml [assets] directory = "./dist".',
        { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
      );
    }

    const pathname =
      rawPathname.length > 5 && rawPathname.endsWith('/')
        ? rawPathname.slice(0, -1)
        : rawPathname;

    try {
      // 1. Health Check
      if (pathname === '/api/health' && method === 'GET') {
        const paystackSecret = env.PAYSTACK_SECRET_KEY?.trim() || '';
        const paystackConfigured = Boolean(paystackSecret);
        const paystackMode = getPaystackKeyMode(paystackSecret);
        const paypalCfg = getPayPalConfig(env);
        const r2Status = getEdgeR2Status(env);
        const supportEmail = env.SUPPORT_EMAIL?.trim() || null;
        return Response.json({
          ok: true,
          store: 'SAMCORP GAME STORE',
          company: 'SAMCORP Interactive',
          merchantCountry: 'KE',
          supportEmail,
          runtime: 'cloudflare-worker',
          paystackConfigured,
          paystackMode,
          paypalConfigured: paypalCfg.mode !== 'unconfigured',
          paypalMode: paypalCfg.mode,
          r2Configured: r2Status.connected,
          databaseBound: Boolean(env.DB),
          r2Bound: Boolean(env.BUILDS_BUCKET),
          mode: paystackConfigured ? `paystack-${paystackMode}` : 'demonstration-unconfigured',
        });
      }

      // 1b. Live server-verified payment capabilities (merchant approvals, currencies, fees, missing env vars)
      if (pathname === '/api/payments/capabilities' && method === 'GET') {
        const capabilities = await inspectPaymentCapabilities(
          env,
          request.headers.get('host') || url.host
        );
        return Response.json(capabilities);
      }

      // 2. Public Catalog
      if (pathname === '/api/catalog' && method === 'GET') {
        if (!env.DB) {
          return Response.json({
            games: [...SEED_GAMES, ...SEED_APPS].map(sanitizeGameForPublic),
          });
        }
        const games = await loadGamesFromD1(env.DB);
        return Response.json({ games: games.map(sanitizeGameForPublic) });
      }

      // 2b. Public Uploaded Item Artwork & Screenshots (strictly scoped to media/* images)
      const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)\/([^/]+)$/);
      if (mediaMatch && method === 'GET') {
        const gameId = decodeURIComponent(mediaMatch[1]);
        const fileName = decodeURIComponent(mediaMatch[2]);
        const parsed = parseManagedMediaUrl(`/api/media/${gameId}/${fileName}`);
        if (!parsed) return jsonError('Media asset not found.', 404);

        if (env.BUILDS_BUCKET) {
          const obj = await env.BUILDS_BUCKET.get(parsed.objectKey);
          if (!obj) return jsonError('Media asset not found.', 404);
          return new Response(obj.body, {
            headers: {
              'Content-Type': parsed.contentType,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'public, max-age=31536000, immutable',
            },
          });
        }

        const s3 = getS3R2Credentials(env);
        if (s3.creds) {
          const objRes = await s3Request({ creds: s3.creds, method: 'GET', key: parsed.objectKey });
          if (objRes.ok) {
            return new Response(objRes.body, {
              headers: {
                'Content-Type': parsed.contentType,
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'public, max-age=31536000, immutable',
              },
            });
          }
        }

        return jsonError('Media asset not found.', 404);
      }

      // 3. Public Announcements
      if (pathname === '/api/announcements' && method === 'GET') {
        if (!env.DB) {
          const sorted = [...SEED_ANNOUNCEMENTS].sort((a, b) =>
            a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.publishedAt.localeCompare(a.publishedAt)
          );
          return Response.json({ announcements: sorted });
        }
        await ensureD1Ready(env.DB);
        const { results } = await env.DB.prepare(
          'SELECT id, title, category, published_at, body, pinned FROM announcements ORDER BY pinned DESC, published_at DESC'
        ).all<{
          id: string;
          title: string;
          category: Announcement['category'];
          published_at: string;
          body: string;
          pinned: number;
        }>();
        return Response.json({
          announcements: results.map((r) => ({
            id: r.id,
            title: r.title,
            category: r.category,
            publishedAt: r.published_at,
            body: r.body,
            pinned: Boolean(r.pinned),
          })),
        });
      }

      // 4. Customer Auth: Register
      if (pathname === '/api/auth/register' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const fullName = String(body.fullName || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const phoneNumber = String(body.phoneNumber || '').trim();

        if (fullName.length < 2 || fullName.length > 80) {
          return jsonError('Please enter your full name (2–80 characters).', 400);
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return jsonError('Please enter a valid email address.', 400);
        }
        if (password.length < 8) {
          return jsonError('Password must be at least 8 characters long.', 400);
        }

        const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?')
          .bind(email)
          .first<{ id: string }>();
        if (existing) {
          return jsonError('An account with this email already exists.', 409);
        }

        const id = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const passwordHash = await hashPassword(password);
        await env.DB.prepare(
          'INSERT INTO users (id, full_name, email, phone_number, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
          .bind(id, fullName, email, phoneNumber || null, passwordHash, createdAt)
          .run();

        const token = await signAuthToken(env, { sub: id, role: 'customer', email });
        return Response.json(
          {
            token,
            user: {
              id,
              fullName,
              email,
              phoneNumber: phoneNumber || undefined,
              createdAt,
            },
          },
          { status: 201 }
        );
      }

      // 5. Customer Auth: Login
      if (pathname === '/api/auth/login' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        const row = await env.DB.prepare(
          'SELECT id, full_name, email, phone_number, password_hash, created_at FROM users WHERE email = ?'
        )
          .bind(email)
          .first<{
            id: string;
            full_name: string;
            email: string;
            phone_number: string | null;
            password_hash: string;
            created_at: string;
          }>();

        if (!row || !(await verifyPassword(password, row.password_hash))) {
          return jsonError('Invalid email or password.', 401);
        }

        const token = await signAuthToken(env, { sub: row.id, role: 'customer', email: row.email });
        return Response.json({
          token,
          user: {
            id: row.id,
            fullName: row.full_name,
            email: row.email,
            phoneNumber: row.phone_number || undefined,
            createdAt: row.created_at,
          },
        });
      }

      // 6. Customer Auth: Current Session
      if (pathname === '/api/auth/me' && method === 'GET') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const row = await env.DB.prepare(
          'SELECT id, full_name, email, phone_number, created_at FROM users WHERE id = ?'
        )
          .bind(auth.sub)
          .first<{
            id: string;
            full_name: string;
            email: string;
            phone_number: string | null;
            created_at: string;
          }>();
        if (!row) return jsonError('Account not found.', 401);

        return Response.json({
          user: {
            id: row.id,
            fullName: row.full_name,
            email: row.email,
            phoneNumber: row.phone_number || undefined,
            createdAt: row.created_at,
          },
        });
      }

      // 7. Customer Portal
      if (pathname === '/api/customer/portal' && method === 'GET') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const user = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?')
          .bind(auth.sub)
          .first<{ id: string; email: string }>();
        if (!user) return jsonError('Customer not found.', 404);

        const { results: libRows } = await env.DB.prepare(
          'SELECT id, user_id, game_id, edition_id, order_id, granted_at, installed_version FROM library_entitlements WHERE user_id = ?'
        )
          .bind(user.id)
          .all<{
            id: string;
            user_id: string;
            game_id: string;
            edition_id: EditionKey;
            order_id: string | null;
            granted_at: string;
            installed_version: string;
          }>();

        const { results: wishRows } = await env.DB.prepare(
          'SELECT id, user_id, game_id, added_at FROM wishlist WHERE user_id = ? ORDER BY added_at DESC'
        )
          .bind(user.id)
          .all<{ id: string; user_id: string; game_id: string; added_at: string }>();

        const { results: orderRows } = await env.DB.prepare(
          'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC'
        )
          .bind(user.id)
          .all<Record<string, unknown>>();

        const { results: dlRows } = await env.DB.prepare(
          'SELECT * FROM download_logs WHERE user_id = ? ORDER BY downloaded_at DESC'
        )
          .bind(user.id)
          .all<Record<string, unknown>>();

        const { results: ticketRows } = await env.DB.prepare(
          'SELECT * FROM support_tickets WHERE user_id = ? OR email = ? ORDER BY created_at DESC'
        )
          .bind(user.id, user.email)
          .all<Record<string, unknown>>();

        return Response.json({
          library: libRows.map(
            (r): LibraryItem => ({
              id: r.id,
              userId: r.user_id,
              gameId: r.game_id,
              editionId: r.edition_id,
              orderId: r.order_id,
              grantedAt: r.granted_at,
              installedVersion: r.installed_version,
            })
          ),
          wishlist: wishRows.map(
            (r): WishlistItem => ({
              id: r.id,
              userId: r.user_id,
              gameId: r.game_id,
              addedAt: r.added_at,
            })
          ),
          orders: orderRows.map(mapOrderRow),
          downloads: dlRows.map(mapDownloadRow),
          supportTickets: ticketRows.map(mapTicketRow),
        });
      }

      // 8. Customer Wishlist Toggle & Delete
      if (pathname === '/api/customer/wishlist/toggle' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const gameId = String(body.gameId || '').trim();
        if (!gameId) return jsonError('gameId is required.', 400);

        const game = await env.DB.prepare('SELECT id FROM games WHERE id = ?')
          .bind(gameId)
          .first<{ id: string }>();
        if (!game) return jsonError('Game not found.', 404);

        const existing = await env.DB.prepare(
          'SELECT id FROM wishlist WHERE user_id = ? AND game_id = ?'
        )
          .bind(auth.sub, gameId)
          .first<{ id: string }>();

        let wishlisted = false;
        if (existing) {
          await env.DB.prepare('DELETE FROM wishlist WHERE id = ?').bind(existing.id).run();
        } else {
          await env.DB.prepare(
            'INSERT INTO wishlist (id, user_id, game_id, added_at) VALUES (?, ?, ?, ?)'
          )
            .bind(crypto.randomUUID(), auth.sub, gameId, new Date().toISOString())
            .run();
          wishlisted = true;
        }

        const { results: wishRows } = await env.DB.prepare(
          'SELECT id, user_id, game_id, added_at FROM wishlist WHERE user_id = ? ORDER BY added_at DESC'
        )
          .bind(auth.sub)
          .all<{ id: string; user_id: string; game_id: string; added_at: string }>();

        return Response.json({
          wishlisted,
          wishlist: wishRows.map((r) => ({
            id: r.id,
            userId: r.user_id,
            gameId: r.game_id,
            addedAt: r.added_at,
          })),
        });
      }

      const wishlistMatch = pathname.match(/^\/api\/customer\/wishlist\/([^/]+)$/);
      if (wishlistMatch && method === 'DELETE') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const gameId = decodeURIComponent(wishlistMatch[1]);
        await env.DB.prepare('DELETE FROM wishlist WHERE user_id = ? AND game_id = ?')
          .bind(auth.sub, gameId)
          .run();

        const { results: wishRows } = await env.DB.prepare(
          'SELECT id, user_id, game_id, added_at FROM wishlist WHERE user_id = ? ORDER BY added_at DESC'
        )
          .bind(auth.sub)
          .all<{ id: string; user_id: string; game_id: string; added_at: string }>();

        return Response.json({
          wishlist: wishRows.map((r) => ({
            id: r.id,
            userId: r.user_id,
            gameId: r.game_id,
            addedAt: r.added_at,
          })),
        });
      }

      // 9. Customer Library Version Sync
      if (pathname === '/api/customer/library/sync-version' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const gameId = String(body.gameId || '');
        const editionId = String(body.editionId || '');

        const edition = await env.DB.prepare(
          'SELECT version FROM game_editions WHERE game_id = ? AND id = ?'
        )
          .bind(gameId, editionId)
          .first<{ version: string }>();
        const item = await env.DB.prepare(
          'SELECT id, user_id, game_id, edition_id, order_id, granted_at FROM library_entitlements WHERE user_id = ? AND game_id = ? AND edition_id = ?'
        )
          .bind(auth.sub, gameId, editionId)
          .first<{
            id: string;
            user_id: string;
            game_id: string;
            edition_id: EditionKey;
            order_id: string | null;
            granted_at: string;
          }>();
        if (!item || !edition) return jsonError('Library entry not found.', 404);

        await env.DB.prepare('UPDATE library_entitlements SET installed_version = ? WHERE id = ?')
          .bind(edition.version, item.id)
          .run();

        return Response.json({
          item: {
            id: item.id,
            userId: item.user_id,
            gameId: item.game_id,
            editionId: item.edition_id,
            orderId: item.order_id,
            grantedAt: item.granted_at,
            installedVersion: edition.version,
          },
        });
      }

      // 10. Customer Support Ticket Submission
      if (pathname === '/api/support/tickets' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const name = String(body.name || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const subject = String(body.subject || '').trim();
        const gameTitle = String(body.gameTitle || 'General Store Support').trim();
        const message = String(body.message || '').trim();

        if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return jsonError('Valid name and email are required.', 400);
        }
        if (subject.length < 3 || message.length < 10) {
          return jsonError('Please provide a clear subject and detailed message.', 400);
        }

        const ticket: SupportTicket = {
          id: crypto.randomUUID(),
          userId: auth?.sub || null,
          name,
          email,
          subject,
          gameTitle,
          message,
          status: 'open',
          createdAt: new Date().toISOString(),
        };

        await env.DB.prepare(
          'INSERT INTO support_tickets (id, user_id, name, email, subject, game_title, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            ticket.id,
            ticket.userId,
            ticket.name,
            ticket.email,
            ticket.subject,
            ticket.gameTitle,
            ticket.message,
            ticket.status,
            ticket.createdAt
          )
          .run();

        return Response.json({ ticket }, { status: 201 });
      }

      // 11. Paystack Payment Initialization (M-Pesa, Cards, Google Pay, Apple Pay)
      if (pathname === '/api/payments/paystack/initialize' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const gameId = String(body.gameId || '');
        const editionId = String(body.editionId || '') as EditionKey;
        const rawChannel = String(body.channel || 'card').trim();
        if (!isPaystackChannel(rawChannel)) {
          return jsonError('Unsupported Paystack payment channel.', 400);
        }
        const channel = rawChannel;
        const rawPhone = String(body.mpesaPhone || '').trim();
        const idempotencyKey =
          (request.headers.get('idempotency-key') || String(body.idempotencyKey || ''))
            .trim()
            .slice(0, 128) || undefined;

        const user = await env.DB.prepare('SELECT id, full_name, email FROM users WHERE id = ?')
          .bind(auth.sub)
          .first<{ id: string; full_name: string; email: string }>();
        const game = await loadSingleGameFromD1(env.DB, gameId);
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!user || !game || !edition) {
          return jsonError('Game edition or customer account not found.', 404);
        }
        if (edition.availability !== 'available') {
          return jsonError(`${edition.label} is marked Coming Soon and is not yet available.`, 400);
        }
        if (edition.priceKsh <= 0) {
          return jsonError('Free editions do not require payment. Download directly.', 400);
        }

        const owned = await env.DB.prepare(
          'SELECT id FROM library_entitlements WHERE user_id = ? AND game_id = ? AND edition_id = ?'
        )
          .bind(user.id, game.id, edition.id)
          .first<{ id: string }>();
        const paidOrderRow = await env.DB.prepare(
          "SELECT id, paid_at FROM orders WHERE user_id = ? AND game_id = ? AND edition_id = ? AND status = 'paid' LIMIT 1"
        )
          .bind(user.id, game.id, edition.id)
          .first<{ id: string; paid_at: string | null }>();
        if (owned || paidOrderRow) {
          if (paidOrderRow && !owned) {
            await env.DB.prepare(
              'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
            )
              .bind(
                crypto.randomUUID(),
                user.id,
                game.id,
                edition.id,
                paidOrderRow.id,
                paidOrderRow.paid_at || new Date().toISOString(),
                edition.version || '1.0.0'
              )
              .run();
          }
          return jsonError('You already own this edition in your Library.', 409);
        }

        if (channel === 'mpesa' && !/^(?:\+?254|0)[17]\d{8}$/.test(rawPhone.replace(/\s+/g, ''))) {
          return jsonError(
            'Enter a valid mobile money phone number in international format.',
            400
          );
        }

        if (idempotencyKey) {
          const byKeyRow = await env.DB.prepare(
            "SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ? AND status = 'pending' AND authorization_url IS NOT NULL LIMIT 1"
          )
            .bind(user.id, idempotencyKey)
            .first<Record<string, unknown>>();
          if (byKeyRow) {
            const existingOrder = mapOrderRow(byKeyRow);
            return Response.json({
              configured: true,
              reused: true,
              authorizationUrl: existingOrder.authorizationUrl,
              reference: existingOrder.reference,
              order: existingOrder,
            });
          }
        }

        const cutoffIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
        const recentRow = await env.DB.prepare(
          "SELECT * FROM orders WHERE user_id = ? AND game_id = ? AND edition_id = ? AND channel = ? AND status = 'pending' AND authorization_url IS NOT NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 1"
        )
          .bind(user.id, game.id, edition.id, channel, cutoffIso)
          .first<Record<string, unknown>>();
        if (recentRow) {
          const recentOrder = mapOrderRow(recentRow);
          if (channel !== 'mpesa' || recentOrder.mpesaPhone === rawPhone) {
            return Response.json({
              configured: true,
              reused: true,
              authorizationUrl: recentOrder.authorizationUrl,
              reference: recentOrder.reference,
              order: recentOrder,
            });
          }
        }

        const randBytes = new Uint8Array(4);
        crypto.getRandomValues(randBytes);
        const reference = `SC-${Date.now()}-${bytesToHex(randBytes).toUpperCase()}`;
        const secretKey = env.PAYSTACK_SECRET_KEY?.trim();

        if (!secretKey) {
          const order: OrderRecord = {
            id: crypto.randomUUID(),
            reference,
            userId: user.id,
            customerEmail: user.email,
            customerName: user.full_name,
            gameId: game.id,
            gameTitle: game.title,
            editionId: edition.id,
            editionLabel: edition.label,
            amountKsh: edition.priceKsh,
            currency: 'KES',
            channel,
            processor: 'paystack',
            settlementCurrency: 'KES',
            settlementAmount: String(edition.priceKsh),
            idempotencyKey,
            mpesaPhone: channel === 'mpesa' ? rawPhone : undefined,
            status: 'unconfigured',
            paystackStatusText:
              'Awaiting server PAYSTACK_SECRET_KEY configuration (simulated payments disabled)',
            createdAt: new Date().toISOString(),
            paidAt: null,
          };
          await insertOrderInD1(env.DB, order);
          return Response.json(
            {
              configured: false,
              order,
              error:
                'Payment gateway is in demonstration mode: PAYSTACK_SECRET_KEY is not configured on the Worker. Paid downloads cannot be unlocked until real Paystack verification succeeds.',
            },
            { status: 503 }
          );
        }

        const capabilities = await inspectPaymentCapabilities(
          env,
          request.headers.get('host') || url.host
        );
        const methodCap = capabilities.methods.find((m) => m.id === channel);
        if (!methodCap || !methodCap.enabled) {
          return Response.json(
            {
              configured: capabilities.paystackConfigured,
              error:
                methodCap?.reason ||
                `${channel} is not enabled or approved on the Paystack merchant account yet.`,
            },
            { status: 403 }
          );
        }

        const appUrl = (env.APP_URL || url.origin).replace(/\/$/, '');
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
                customerName: user.full_name,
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
            data?: { authorization_url?: string };
          };
          if (!paystackRes.ok || !paystackData.status || !paystackData.data?.authorization_url) {
            return Response.json(
              {
                configured: true,
                error: paystackData.message || 'Paystack rejected transaction initialization.',
              },
              { status: 502 }
            );
          }

          const order: OrderRecord = {
            id: crypto.randomUUID(),
            reference,
            userId: user.id,
            customerEmail: user.email,
            customerName: user.full_name,
            gameId: game.id,
            gameTitle: game.title,
            editionId: edition.id,
            editionLabel: edition.label,
            amountKsh: edition.priceKsh,
            currency: 'KES',
            channel,
            processor: 'paystack',
            settlementCurrency: 'KES',
            settlementAmount: String(edition.priceKsh),
            authorizationUrl: paystackData.data.authorization_url,
            idempotencyKey,
            mpesaPhone: channel === 'mpesa' ? rawPhone : undefined,
            status: 'pending',
            paystackStatusText: `Initialized via Paystack (${capabilities.paystackMode} mode) — awaiting confirmation`,
            createdAt: new Date().toISOString(),
            paidAt: null,
          };
          await insertOrderInD1(env.DB, order);

          return Response.json({
            configured: true,
            authorizationUrl: paystackData.data.authorization_url,
            reference,
            order,
          });
        } catch {
          return Response.json(
            {
              configured: true,
              error: 'Network error communicating with Paystack verification API.',
            },
            { status: 502 }
          );
        }
      }

      // 12. Paystack Verify Transaction
      const verifyMatch = pathname.match(/^\/api\/payments\/paystack\/verify\/([^/]+)$/);
      if (verifyMatch && method === 'GET') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const reference = decodeURIComponent(verifyMatch[1]).trim();
        const row = await env.DB.prepare('SELECT * FROM orders WHERE reference = ? AND user_id = ?')
          .bind(reference, auth.sub)
          .first<Record<string, unknown>>();
        if (!row) return jsonError('Order reference not found for your account.', 404);

        const order = mapOrderRow(row);
        if (order.status === 'paid') {
          return Response.json({ verified: true, order });
        }

        const secretKey = env.PAYSTACK_SECRET_KEY?.trim();
        if (!secretKey) {
          return Response.json(
            { verified: false, error: 'PAYSTACK_SECRET_KEY is not configured on the Worker.' },
            { status: 503 }
          );
        }

        try {
          const verifyRes = await fetch(
            `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
            { headers: { Authorization: `Bearer ${secretKey}`, Accept: 'application/json' } }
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
            return Response.json(
              {
                verified: false,
                error: payload.message || 'Could not verify transaction with Paystack.',
              },
              { status: 502 }
            );
          }

          const txId = payload.data.id !== undefined ? String(payload.data.id) : undefined;
          if (txId) {
            const dupTx = await env.DB.prepare(
              'SELECT id FROM orders WHERE processor_transaction_id = ? AND id != ?'
            )
              .bind(txId, order.id)
              .first<{ id: string }>();
            if (dupTx) {
              return Response.json(
                { verified: false, error: 'Duplicate Paystack transaction ID rejected.' },
                { status: 409 }
              );
            }
          }

          const confirmed =
            payload.data.status === 'success' &&
            payload.data.currency === 'KES' &&
            (!payload.data.reference || payload.data.reference === order.reference) &&
            Number(payload.data.amount || 0) >= order.amountKsh * 100;

          if (!confirmed) {
            order.status = payload.data.status === 'failed' ? 'failed' : 'pending';
            order.paystackStatusText = `Paystack status: ${payload.data.status || 'pending'} (${payload.data.gateway_response || 'unverified'})`;
            await env.DB.prepare('UPDATE orders SET status = ?, paystack_status_text = ? WHERE id = ?')
              .bind(order.status, order.paystackStatusText, order.id)
              .run();
            return Response.json(
              {
                verified: false,
                order,
                error: `Payment not confirmed (${payload.data.status || 'pending'}). Paid downloads remain locked.`,
              },
              { status: 402 }
            );
          }

          const now = new Date().toISOString();
          order.status = 'paid';
          order.processor = 'paystack';
          if (txId) order.processorTransactionId = txId;
          order.paystackStatusText = `Verified on server via Paystack API (${payload.data.channel || order.channel})`;
          order.paidAt = now;
          await env.DB.prepare(
            "UPDATE orders SET status = 'paid', processor = 'paystack', processor_transaction_id = ?, paystack_status_text = ?, paid_at = ? WHERE id = ?"
          )
            .bind(txId || null, order.paystackStatusText, now, order.id)
            .run();

          const edition = await env.DB.prepare(
            'SELECT version FROM game_editions WHERE game_id = ? AND id = ?'
          )
            .bind(order.gameId, order.editionId)
            .first<{ version: string }>();

          await env.DB.prepare(
            'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
            .bind(
              crypto.randomUUID(),
              auth.sub,
              order.gameId,
              order.editionId,
              order.id,
              now,
              edition?.version || '1.0.0'
            )
            .run();

          return Response.json({ verified: true, order });
        } catch {
          return Response.json(
            { verified: false, error: 'Paystack verification request failed.' },
            { status: 502 }
          );
        }
      }

      // 13. Paystack Webhook Verification (HMAC-SHA512)
      if (pathname === '/api/payments/paystack/webhook' && method === 'POST') {
        const secretKey = env.PAYSTACK_SECRET_KEY?.trim();
        if (!secretKey) {
          return jsonError('PAYSTACK_SECRET_KEY is not configured on Worker.', 503);
        }
        const rawBody = await request.text();
        const signature = request.headers.get('x-paystack-signature') || '';
        const computed = await hmacSha512Hex(secretKey, rawBody);
        if (!signature || !timingSafeEqualStr(computed, signature.toLowerCase())) {
          return jsonError('Invalid Paystack webhook signature.', 401);
        }

        const event = JSON.parse(rawBody) as {
          event?: string;
          data?: {
            id?: number | string;
            reference?: string;
            status?: string;
            amount?: number;
            currency?: string;
          };
        };

        if (event.event === 'charge.success' && event.data?.reference && env.DB) {
          await ensureD1Ready(env.DB);
          const order = await env.DB.prepare(
            'SELECT id, user_id, game_id, edition_id, amount_ksh, status FROM orders WHERE reference = ?'
          )
            .bind(event.data.reference)
            .first<{
              id: string;
              user_id: string;
              game_id: string;
              edition_id: string;
              amount_ksh: number;
              status: string;
            }>();

          const txId = event.data.id !== undefined ? String(event.data.id) : undefined;
          const dupTx =
            txId && order
              ? await env.DB.prepare(
                  'SELECT id FROM orders WHERE processor_transaction_id = ? AND id != ?'
                )
                  .bind(txId, order.id)
                  .first<{ id: string }>()
              : null;

          if (
            order &&
            !dupTx &&
            order.status !== 'paid' &&
            event.data.currency === 'KES' &&
            Number(event.data.amount ?? 0) >= order.amount_ksh * 100
          ) {
            const now = new Date().toISOString();
            await env.DB.prepare(
              "UPDATE orders SET status = 'paid', processor = 'paystack', processor_transaction_id = ?, paystack_status_text = 'Verified via signed Paystack webhook', paid_at = ? WHERE id = ?"
            )
              .bind(txId || null, now, order.id)
              .run();

            const ed = await env.DB.prepare(
              'SELECT version FROM game_editions WHERE game_id = ? AND id = ?'
            )
              .bind(order.game_id, order.edition_id)
              .first<{ version: string }>();

            await env.DB.prepare(
              'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
            )
              .bind(
                crypto.randomUUID(),
                order.user_id,
                order.game_id,
                order.edition_id,
                order.id,
                now,
                ed?.version || 'latest'
              )
              .run();
          }
        }
        return Response.json({ received: true });
      }

      // 13b. Official PayPal Orders v2 Initialization (converts KES -> USD server-side)
      if (pathname === '/api/payments/paypal/initialize' && method === 'POST') {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const gameId = String(body.gameId || '');
        const editionId = String(body.editionId || '') as EditionKey;
        const idempotencyKey =
          (request.headers.get('idempotency-key') || String(body.idempotencyKey || ''))
            .trim()
            .slice(0, 128) || undefined;

        const user = await env.DB.prepare('SELECT id, full_name, email FROM users WHERE id = ?')
          .bind(auth.sub)
          .first<{ id: string; full_name: string; email: string }>();
        const game = await loadSingleGameFromD1(env.DB, gameId);
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!user || !game || !edition) {
          return jsonError('Game edition or customer account not found.', 404);
        }
        if (edition.availability !== 'available') {
          return jsonError(`${edition.label} is marked Coming Soon and is not yet available.`, 400);
        }
        if (edition.priceKsh <= 0) {
          return jsonError('Free editions do not require payment. Download directly.', 400);
        }

        const owned = await env.DB.prepare(
          'SELECT id FROM library_entitlements WHERE user_id = ? AND game_id = ? AND edition_id = ?'
        )
          .bind(user.id, game.id, edition.id)
          .first<{ id: string }>();
        const paidOrderRow = await env.DB.prepare(
          "SELECT id, paid_at FROM orders WHERE user_id = ? AND game_id = ? AND edition_id = ? AND status = 'paid' LIMIT 1"
        )
          .bind(user.id, game.id, edition.id)
          .first<{ id: string; paid_at: string | null }>();
        if (owned || paidOrderRow) {
          if (paidOrderRow && !owned) {
            await env.DB.prepare(
              'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
            )
              .bind(
                crypto.randomUUID(),
                user.id,
                game.id,
                edition.id,
                paidOrderRow.id,
                paidOrderRow.paid_at || new Date().toISOString(),
                edition.version || '1.0.0'
              )
              .run();
          }
          return jsonError('You already own this edition in your Library.', 409);
        }

        if (idempotencyKey) {
          const byKeyRow = await env.DB.prepare(
            "SELECT * FROM orders WHERE user_id = ? AND idempotency_key = ? AND channel = 'paypal' AND status = 'pending' AND authorization_url IS NOT NULL AND processor_order_id IS NOT NULL LIMIT 1"
          )
            .bind(user.id, idempotencyKey)
            .first<Record<string, unknown>>();
          if (byKeyRow) {
            const byKey = mapOrderRow(byKeyRow);
            return Response.json({
              configured: true,
              reused: true,
              reference: byKey.reference,
              paypalOrderId: byKey.processorOrderId,
              approvalUrl: byKey.authorizationUrl,
              settlementCurrency: byKey.settlementCurrency || 'USD',
              settlementAmount: byKey.settlementAmount,
              order: byKey,
            });
          }
        }

        const cutoffIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
        const recentRow = await env.DB.prepare(
          "SELECT * FROM orders WHERE user_id = ? AND game_id = ? AND edition_id = ? AND channel = 'paypal' AND status = 'pending' AND authorization_url IS NOT NULL AND processor_order_id IS NOT NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 1"
        )
          .bind(user.id, game.id, edition.id, cutoffIso)
          .first<Record<string, unknown>>();
        if (recentRow) {
          const recentOrder = mapOrderRow(recentRow);
          return Response.json({
            configured: true,
            reused: true,
            reference: recentOrder.reference,
            paypalOrderId: recentOrder.processorOrderId,
            approvalUrl: recentOrder.authorizationUrl,
            settlementCurrency: recentOrder.settlementCurrency || 'USD',
            settlementAmount: recentOrder.settlementAmount,
            order: recentOrder,
          });
        }

        const tokenRes = await getPayPalAccessToken(env);
        if (!tokenRes.ok) {
          return Response.json({ configured: false, error: tokenRes.error }, { status: tokenRes.status });
        }

        const randBytes = new Uint8Array(4);
        crypto.getRandomValues(randBytes);
        const reference = `SC-PP-${Date.now()}-${bytesToHex(randBytes).toUpperCase()}`;
        const amountUsd = convertKshToUsdString(edition.priceKsh, tokenRes.kesPerUsd);
        const appUrl = (env.APP_URL || url.origin).replace(/\/$/, '');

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
          return Response.json({ configured: true, error: created.error }, { status: 502 });
        }

        const order: OrderRecord = {
          id: crypto.randomUUID(),
          reference,
          userId: user.id,
          customerEmail: user.email,
          customerName: user.full_name,
          gameId: game.id,
          gameTitle: game.title,
          editionId: edition.id,
          editionLabel: edition.label,
          amountKsh: edition.priceKsh,
          currency: 'KES',
          channel: 'paypal',
          processor: 'paypal',
          processorOrderId: created.paypalOrderId,
          settlementCurrency: 'USD',
          settlementAmount: amountUsd,
          authorizationUrl: created.approvalUrl,
          idempotencyKey,
          status: 'pending',
          paystackStatusText: `Initialized via PayPal (${tokenRes.mode}) — $${amountUsd} USD awaiting buyer approval`,
          createdAt: new Date().toISOString(),
          paidAt: null,
        };
        await insertOrderInD1(env.DB, order);

        return Response.json({
          configured: true,
          reference,
          paypalOrderId: created.paypalOrderId,
          approvalUrl: created.approvalUrl,
          settlementCurrency: 'USD',
          settlementAmount: amountUsd,
          order,
        });
      }

      // 13c. Official PayPal Capture & Server-side Verification
      const paypalVerifyMatch = pathname.match(/^\/api\/payments\/paypal\/verify\/([^/]+)$/);
      if (
        (pathname === '/api/payments/paypal/capture' && method === 'POST') ||
        (paypalVerifyMatch && method === 'GET')
      ) {
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const auth = await authenticateCustomer(request, env);
        if (!auth) return jsonError('Authentication required.', 401);

        let reference = '';
        if (paypalVerifyMatch) {
          reference = decodeURIComponent(paypalVerifyMatch[1]).trim();
        } else {
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          reference = String(body.reference || body.paypalOrderId || '').trim();
        }
        if (!reference) {
          return Response.json(
            { verified: false, error: 'PayPal order reference is required.' },
            { status: 400 }
          );
        }

        const row = await env.DB.prepare(
          "SELECT * FROM orders WHERE user_id = ? AND channel = 'paypal' AND (reference = ? OR processor_order_id = ?) LIMIT 1"
        )
          .bind(auth.sub, reference, reference)
          .first<Record<string, unknown>>();
        if (!row) {
          return Response.json(
            { verified: false, error: 'PayPal order reference not found for your account.' },
            { status: 404 }
          );
        }

        const order = mapOrderRow(row);
        if (order.status === 'paid') {
          return Response.json({ verified: true, order });
        }
        if (!order.processorOrderId) {
          return Response.json(
            { verified: false, error: 'Order has no PayPal order ID.' },
            { status: 400 }
          );
        }

        const tokenRes = await getPayPalAccessToken(env);
        if (!tokenRes.ok) {
          return Response.json(
            { verified: false, error: tokenRes.error },
            { status: tokenRes.status }
          );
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
          await env.DB.prepare('UPDATE orders SET status = ?, paystack_status_text = ? WHERE id = ?')
            .bind(order.status, order.paystackStatusText, order.id)
            .run();
          return Response.json(
            {
              verified: false,
              order,
              error:
                result.failureReason ||
                'PayPal payment has not been completed yet. Downloads remain locked.',
            },
            { status: 402 }
          );
        }

        if (result.captureId) {
          const dupCapture = await env.DB.prepare(
            'SELECT id FROM orders WHERE processor_transaction_id = ? AND id != ?'
          )
            .bind(result.captureId, order.id)
            .first<{ id: string }>();
          if (dupCapture) {
            return Response.json(
              { verified: false, error: 'Duplicate PayPal capture ID rejected.' },
              { status: 409 }
            );
          }
        }

        const now = new Date().toISOString();
        order.status = 'paid';
        order.processor = 'paypal';
        if (result.captureId) order.processorTransactionId = result.captureId;
        order.paystackStatusText = `Verified & captured via PayPal API ($${result.value || expectedUsd} ${result.currency || 'USD'})`;
        order.paidAt = now;
        await env.DB.prepare(
          "UPDATE orders SET status = 'paid', processor = 'paypal', processor_transaction_id = ?, paystack_status_text = ?, paid_at = ? WHERE id = ?"
        )
          .bind(result.captureId || null, order.paystackStatusText, now, order.id)
          .run();

        const edition = await env.DB.prepare(
          'SELECT version FROM game_editions WHERE game_id = ? AND id = ?'
        )
          .bind(order.gameId, order.editionId)
          .first<{ version: string }>();

        await env.DB.prepare(
          'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            crypto.randomUUID(),
            auth.sub,
            order.gameId,
            order.editionId,
            order.id,
            now,
            edition?.version || '1.0.0'
          )
          .run();

        return Response.json({ verified: true, order });
      }

      // 13d. PayPal Signed Webhook Verification
      if (pathname === '/api/payments/paypal/webhook' && method === 'POST') {
        const event = (await request.json().catch(() => null)) as {
          event_type?: string;
          resource?: {
            id?: string;
            status?: string;
            custom_id?: string;
            amount?: { currency_code?: string; value?: string };
            supplementary_data?: { related_ids?: { order_id?: string } };
          };
        } | null;

        if (!event) {
          return jsonError('Invalid PayPal webhook JSON payload.', 400);
        }

        const sigRes = await verifyPayPalWebhookSignature({
          env,
          headers: {
            authAlgo: request.headers.get('paypal-auth-algo') || '',
            certUrl: request.headers.get('paypal-cert-url') || '',
            transmissionId: request.headers.get('paypal-transmission-id') || '',
            transmissionSig: request.headers.get('paypal-transmission-sig') || '',
            transmissionTime: request.headers.get('paypal-transmission-time') || '',
          },
          webhookEvent: event,
        });

        if (!sigRes.ok) {
          return jsonError(sigRes.error || 'Invalid PayPal webhook signature.', 401);
        }

        if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED' && event.resource && env.DB) {
          await ensureD1Ready(env.DB);
          const capture = event.resource;
          const captureId = String(capture.id || '').trim();
          const paypalOrderId = String(capture.supplementary_data?.related_ids?.order_id || '').trim();
          const reference = String(capture.custom_id || '').trim();

          let row: Record<string, unknown> | null = null;
          if (reference) {
            row = await env.DB.prepare(
              "SELECT * FROM orders WHERE channel = 'paypal' AND reference = ? LIMIT 1"
            )
              .bind(reference)
              .first<Record<string, unknown>>();
          }
          if (!row && paypalOrderId) {
            row = await env.DB.prepare(
              "SELECT * FROM orders WHERE channel = 'paypal' AND processor_order_id = ? LIMIT 1"
            )
              .bind(paypalOrderId)
              .first<Record<string, unknown>>();
          }

          if (row) {
            const order = mapOrderRow(row);
            const dupCapture = captureId
              ? await env.DB.prepare(
                  'SELECT id FROM orders WHERE processor_transaction_id = ? AND id != ?'
                )
                  .bind(captureId, order.id)
                  .first<{ id: string }>()
              : null;

            if (
              !dupCapture &&
              order.status !== 'paid' &&
              capture.status === 'COMPLETED' &&
              capture.amount?.currency_code === 'USD' &&
              Math.round(Number(capture.amount?.value || 0) * 100) >=
                Math.round(Number(order.settlementAmount || '0') * 100)
            ) {
              const now = new Date().toISOString();
              await env.DB.prepare(
                "UPDATE orders SET status = 'paid', processor = 'paypal', processor_transaction_id = ?, paystack_status_text = 'Verified via PayPal webhook API', paid_at = ? WHERE id = ?"
              )
                .bind(captureId || null, now, order.id)
                .run();

              const ed = await env.DB.prepare(
                'SELECT version FROM game_editions WHERE game_id = ? AND id = ?'
              )
                .bind(order.gameId, order.editionId)
                .first<{ version: string }>();

              await env.DB.prepare(
                'INSERT OR IGNORE INTO library_entitlements (id, user_id, game_id, edition_id, order_id, granted_at, installed_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
              )
                .bind(
                  crypto.randomUUID(),
                  order.userId,
                  order.gameId,
                  order.editionId,
                  order.id,
                  now,
                  ed?.version || 'latest'
                )
                .run();
            }
          }
        }

        return Response.json({ received: true });
      }

      // 14. Request Temporary Signed Download Link
      if (pathname === '/api/downloads/request-token' && method === 'POST') {
        const auth = await authenticateCustomer(request, env);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const gameId = String(body.gameId || '');
        const editionId = String(body.editionId || '') as EditionKey;

        const game = env.DB
          ? await loadSingleGameFromD1(env.DB, gameId)
          : [...SEED_GAMES, ...SEED_APPS].find((g) => g.id === gameId) || null;
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!game || !edition) return jsonError('Game edition not found.', 404);

        if (edition.availability !== 'available') {
          return jsonError(
            `${edition.label} is currently marked Coming Soon and has no active download build.`,
            403
          );
        }

        const userId = auth?.sub || null;
        if (edition.priceKsh > 0) {
          if (!env.DB) return requireD1Response();
          if (!userId) {
            return jsonError(
              'Sign in and complete Paystack payment verification to download paid editions.',
              401
            );
          }
          const entitled = await env.DB.prepare(
            'SELECT id FROM library_entitlements WHERE user_id = ? AND game_id = ? AND edition_id = ?'
          )
            .bind(userId, game.id, edition.id)
            .first<{ id: string }>();
          const paidOrder = await env.DB.prepare(
            "SELECT id FROM orders WHERE user_id = ? AND game_id = ? AND edition_id = ? AND status = 'paid'"
          )
            .bind(userId, game.id, edition.id)
            .first<{ id: string }>();

          if (!entitled || !paidOrder) {
            return jsonError(
              'Paid edition locked. Verified Paystack payment confirmation is required before releasing download links.',
              403
            );
          }
        }

        if (env.DB) {
          await ensureD1Ready(env.DB);
          const user = userId
            ? await env.DB.prepare('SELECT email FROM users WHERE id = ?')
                .bind(userId)
                .first<{ email: string }>()
            : null;
          await env.DB.prepare(
            'INSERT INTO download_logs (id, user_id, customer_email, game_id, game_title, edition_id, edition_label, platform, version, is_demo, downloaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
            .bind(
              crypto.randomUUID(),
              userId,
              user?.email || null,
              game.id,
              game.title,
              edition.id,
              edition.label,
              edition.platform,
              edition.version,
              edition.priceKsh === 0 ? 1 : 0,
              new Date().toISOString()
            )
            .run();
        }

        const token = await signDownloadToken(env, {
          gameId: game.id,
          editionId: edition.id,
          userId,
          version: edition.version,
        });

        return Response.json({
          downloadUrl: `/api/downloads/file?token=${encodeURIComponent(token)}`,
          expiresInSeconds: 300,
          version: edition.version,
          hasUploadedBuild: edition.hasUploadedBuild,
          isDemoBuild: edition.isDemoBuild,
        });
      }

      // 15. Temporary Signed Download Endpoint
      if (pathname === '/api/downloads/file' && method === 'GET') {
        const token = url.searchParams.get('token') || '';
        const claims = await verifyDownloadToken(env, token);
        if (!claims) {
          return jsonError('Temporary download link is invalid or has expired.', 403);
        }

        const game = env.DB
          ? await loadSingleGameFromD1(env.DB, claims.gameId)
          : [...SEED_GAMES, ...SEED_APPS].find((g) => g.id === claims.gameId) || null;
        const edition = game?.editions.find((e) => e.id === claims.editionId);
        if (!game || !edition || edition.availability !== 'available') {
          return jsonError('Requested build is no longer available.', 404);
        }

        if (edition.priceKsh > 0) {
          if (!env.DB) return requireD1Response();
          if (!claims.userId) return jsonError('Verified purchaser session missing.', 403);
          const entitled = await env.DB.prepare(
            'SELECT id FROM library_entitlements WHERE user_id = ? AND game_id = ? AND edition_id = ?'
          )
            .bind(claims.userId, game.id, edition.id)
            .first<{ id: string }>();
          const paidOrder = await env.DB.prepare(
            "SELECT id FROM orders WHERE user_id = ? AND game_id = ? AND edition_id = ? AND status = 'paid'"
          )
            .bind(claims.userId, game.id, edition.id)
            .first<{ id: string }>();
          if (!entitled || !paidOrder) {
            return jsonError('Verified purchase entitlement missing.', 403);
          }
        }

        if (edition.hasUploadedBuild && edition.storageProvider === 'cloudflare-r2' && edition.r2ObjectKey) {
          const fileName =
            edition.fileName ||
            `${game.slug}-${edition.id}-v${edition.version}.${edition.platform === 'Windows' ? 'zip' : 'apk'}`;
          const contentType =
            edition.platform === 'Windows'
              ? 'application/zip'
              : 'application/vnd.android.package-archive';

          if (env.BUILDS_BUCKET) {
            const object = await env.BUILDS_BUCKET.get(edition.r2ObjectKey);
            if (!object) return jsonError('Build file not found in private R2 bucket.', 404);
            return new Response(object.body, {
              headers: {
                'Content-Type': object.httpMetadata?.contentType || contentType,
                'Content-Disposition': `attachment; filename="${fileName.replace(/"/g, '')}"`,
                'Cache-Control': 'private, no-store',
              },
            });
          }

          const s3 = getS3R2Credentials(env);
          if (!s3.creds) {
            return jsonError(
              `Cloudflare R2 private storage is disconnected (missing: ${s3.missingVars.join(', ')} or BUILDS_BUCKET binding).`,
              503
            );
          }
          const signedUrl = await createS3PresignedGetUrl(
            s3.creds,
            edition.r2ObjectKey,
            fileName,
            300,
            contentType
          );
          return Response.redirect(signedUrl, 302);
        }

        return buildDemoManifestResponse(game, edition);
      }

      // 16. Admin Auth Status, Claim, Login & Passcode Rotation
      if (pathname === '/api/admin/status' && method === 'GET') {
        const envConfigured = Boolean(env.ADMIN_PASSCODE?.trim());
        const cfApiToken = env.CLOUDFLARE_API_TOKEN?.trim() || '';
        const cfAccountRaw =
          env.CLOUDFLARE_ACCOUNT_ID?.trim() || env.R2_ACCOUNT_ID?.trim() || '';
        const cfApiReady = Boolean(cfApiToken && /^[a-f0-9]{32}$/i.test(cfAccountRaw));
        let claimed = false;
        if (env.DB) {
          await ensureD1Ready(env.DB);
          const row = await env.DB.prepare('SELECT id FROM admin_config LIMIT 1').first<{ id: string }>();
          claimed = Boolean(row);
        }
        const admin = await authenticateAdmin(request, env);
        const passcodeSource = cfApiReady
          ? 'cloudflare-secret-api'
          : envConfigured
            ? 'host-env'
            : claimed
              ? 'database'
              : 'unconfigured';
        const canRotatePasscode = cfApiReady || (!envConfigured && claimed);
        return Response.json({
          envPasscodeConfigured: envConfigured,
          claimed,
          authenticated: Boolean(admin),
          canRotatePasscode,
          passcodeSource,
        });
      }

      if (pathname === '/api/admin/claim' && method === 'POST') {
        if (env.ADMIN_PASSCODE?.trim()) {
          return jsonError('ADMIN_PASSCODE is already configured via Worker secrets.', 409);
        }
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);

        const existing = await env.DB.prepare('SELECT id FROM admin_config LIMIT 1').first<{
          id: string;
        }>();
        if (existing) {
          return jsonError(
            'Admin passcode has already been claimed on this store. Sign in instead.',
            409
          );
        }

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const passcode = String(body.passcode || '');
        if (passcode.length < 8) {
          return jsonError('Admin passcode must be at least 8 characters.', 400);
        }

        const passwordHash = await hashPassword(passcode);
        await env.DB.prepare('INSERT INTO admin_config (id, password_hash, claimed_at) VALUES (?, ?, ?)')
          .bind('primary', passwordHash, new Date().toISOString())
          .run();

        const token = await signAuthToken(env, { sub: 'admin', role: 'admin' });
        return Response.json({ token }, { status: 201 });
      }

      if (pathname === '/api/admin/login' && method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const passcode = String(body.passcode || '');
        const envPasscode = env.ADMIN_PASSCODE?.trim();

        if (envPasscode) {
          if (!(await verifyEnvPasscode(passcode, envPasscode))) {
            return jsonError('Invalid admin passcode.', 401);
          }
          const token = await signAuthToken(env, { sub: 'admin', role: 'admin' });
          return Response.json({ token });
        }

        if (!env.DB) {
          return jsonError(
            'No ADMIN_PASSCODE secret is set and D1 database ("DB") is not bound yet.',
            503
          );
        }
        await ensureD1Ready(env.DB);
        const row = await env.DB.prepare('SELECT password_hash FROM admin_config LIMIT 1').first<{
          password_hash: string;
        }>();
        if (!row) {
          return jsonError(
            'No admin passcode configured yet. Claim the first-run admin passcode.',
            409
          );
        }
        if (!(await verifyPassword(passcode, row.password_hash))) {
          return jsonError('Invalid admin passcode.', 401);
        }

        const token = await signAuthToken(env, { sub: 'admin', role: 'admin' });
        return Response.json({ token });
      }

      if (pathname === '/api/admin/passcode' && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const currentPasscode = String(body.currentPasscode || '');
        const newPasscode = String(body.newPasscode || '');

        if (!currentPasscode) {
          return jsonError('Current admin passcode is required.', 400);
        }
        if (newPasscode.length < 8 || newPasscode.length > 128) {
          return jsonError('New admin passcode must be between 8 and 128 characters.', 400);
        }
        if (/[\r\n\0]/.test(newPasscode)) {
          return jsonError(
            'Admin passcode cannot contain line breaks or control characters.',
            400
          );
        }
        if (currentPasscode === newPasscode) {
          return jsonError(
            'New admin passcode must be different from your current passcode.',
            400
          );
        }

        const envPasscode = env.ADMIN_PASSCODE?.trim();
        let d1ClaimedRow: { id: string; password_hash: string } | null = null;
        if (env.DB) {
          await ensureD1Ready(env.DB);
          d1ClaimedRow = await env.DB.prepare(
            'SELECT id, password_hash FROM admin_config LIMIT 1'
          ).first<{ id: string; password_hash: string }>();
        }

        if (envPasscode) {
          if (!(await verifyEnvPasscode(currentPasscode, envPasscode))) {
            return jsonError('Current admin passcode is incorrect.', 401);
          }
        } else if (d1ClaimedRow) {
          if (!(await verifyPassword(currentPasscode, d1ClaimedRow.password_hash))) {
            return jsonError('Current admin passcode is incorrect.', 401);
          }
        } else {
          return jsonError('No admin passcode is configured yet.', 409);
        }

        const cfApiToken = env.CLOUDFLARE_API_TOKEN?.trim() || '';
        const cfAccountRaw =
          env.CLOUDFLARE_ACCOUNT_ID?.trim() || env.R2_ACCOUNT_ID?.trim() || '';
        const cfAccountId = /^[a-f0-9]{32}$/i.test(cfAccountRaw) ? cfAccountRaw : '';
        const cfWorkerName = env.CLOUDFLARE_WORKER_NAME?.trim() || 'samcorp-game-store';

        if (cfApiToken && cfAccountId) {
          const cfRes = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
              cfAccountId
            )}/workers/scripts/${encodeURIComponent(cfWorkerName)}/secrets`,
            {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${cfApiToken}`,
                Accept: 'application/json',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                name: 'ADMIN_PASSCODE',
                text: newPasscode,
                type: 'secret_text',
              }),
            }
          );
          const cfRawText = await cfRes.text();
          let cfPayload: {
            success?: boolean;
            errors?: Array<{ message?: string }>;
          } = {};
          let cfNonJson = false;
          if (cfRawText.trim().length > 0) {
            try {
              cfPayload = JSON.parse(cfRawText) as typeof cfPayload;
            } catch {
              cfNonJson = true;
            }
          }
          if (!cfRes.ok || !cfPayload.success || cfNonJson) {
            const cfContentType = cfRes.headers.get('content-type') || 'unknown';
            return jsonError(
              `Cloudflare Worker secret update failed: ${
                cfPayload.errors?.[0]?.message ||
                (cfNonJson
                  ? `Cloudflare API returned non-JSON response (HTTP ${cfRes.status}, ${cfContentType})`
                  : `HTTP ${cfRes.status}`)
              }`,
              502
            );
          }

          if (env.DB && d1ClaimedRow) {
            await env.DB.prepare(
              'UPDATE admin_config SET password_hash = ?, claimed_at = ? WHERE id = ?'
            )
              .bind(await hashPassword(newPasscode), new Date().toISOString(), d1ClaimedRow.id)
              .run();
          }

          const token = await signAuthToken(env, { sub: 'admin', role: 'admin' });
          return Response.json({
            ok: true,
            token,
            storageTarget: 'cloudflare-worker-secret',
            persistent: true,
            requiresHostSecretSync: false,
            cloudflareSecretUpdated: true,
            message: `Cloudflare Worker secret ADMIN_PASSCODE rotated for "${cfWorkerName}". Use the new passcode on your next sign in.`,
          });
        }

        if (!envPasscode && env.DB) {
          const passwordHash = await hashPassword(newPasscode);
          const now = new Date().toISOString();
          await env.DB.prepare(
            'INSERT INTO admin_config (id, password_hash, claimed_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET password_hash = excluded.password_hash, claimed_at = excluded.claimed_at'
          )
            .bind('primary', passwordHash, now)
            .run();

          const token = await signAuthToken(env, { sub: 'admin', role: 'admin' });
          return Response.json({
            ok: true,
            token,
            storageTarget: 'd1-database',
            persistent: true,
            requiresHostSecretSync: false,
            cloudflareSecretUpdated: false,
            message: 'Admin passcode rotated securely in Cloudflare D1.',
          });
        }

        return jsonError(
          'ADMIN_PASSCODE is configured as a static Cloudflare Worker secret. To rotate it from this console, add CLOUDFLARE_API_TOKEN (Workers Scripts: Edit) and CLOUDFLARE_ACCOUNT_ID as Worker secrets — or run `npx wrangler secret put ADMIN_PASSCODE` / update it in Cloudflare Dashboard -> Settings -> Variables and Secrets.',
          501
        );
      }

      if (pathname === '/api/admin/cloudflare/verify' && method === 'GET') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);

        const apiToken = (env.CLOUDFLARE_API_TOKEN || '').trim();
        const cfAccountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
        const r2AccountId = (env.R2_ACCOUNT_ID || '').trim();
        const rawWorkerName = (env.CLOUDFLARE_WORKER_NAME || '').trim();
        const workerName = rawWorkerName || 'samcorp-game-store';
        const effectiveAccountId =
          cfAccountId || (/^[a-f0-9]{32}$/i.test(r2AccountId) ? r2AccountId : '');

        const missingVars: string[] = [];
        if (!apiToken) missingVars.push('CLOUDFLARE_API_TOKEN');
        if (!cfAccountId) missingVars.push('CLOUDFLARE_ACCOUNT_ID');
        if (!rawWorkerName) missingVars.push('CLOUDFLARE_WORKER_NAME');

        const report = {
          timestamp: new Date().toISOString(),
          allPassed: false,
          envVars: {
            apiTokenPresent: Boolean(apiToken),
            apiTokenLength: apiToken.length,
            accountIdPresent: Boolean(cfAccountId),
            accountIdValidHex32: /^[a-f0-9]{32}$/i.test(cfAccountId),
            accountIdMatchesR2AccountId: Boolean(cfAccountId && r2AccountId && cfAccountId === r2AccountId),
            workerNamePresent: Boolean(rawWorkerName),
            workerName,
            workerNameMatchesWranglerToml: workerName === 'samcorp-game-store',
            missingVars,
          },
          checks: {
            tokenVerify: { ok: false } as { ok: boolean; status?: number; tokenStatus?: string; error?: string },
            accountAccess: { ok: false } as { ok: boolean; status?: number; accountName?: string; error?: string },
            workerAccess: { ok: false } as { ok: boolean; status?: number; error?: string },
            workerSecretsRead: { ok: false } as { ok: boolean; status?: number; adminPasscodePresent?: boolean; error?: string },
          },
        };

        if (!apiToken) {
          report.checks.tokenVerify = {
            ok: false,
            error: 'CLOUDFLARE_API_TOKEN is missing from Worker secrets.',
          };
          return Response.json(report, { status: 502 });
        }

        const headers = {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        };
        let verifyRes = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
          headers,
        });
        let verifyJson = (await verifyRes.json().catch(() => ({}))) as {
          success?: boolean;
          result?: { status?: string };
          errors?: Array<{ message?: string }>;
        };
        if ((!verifyRes.ok || !verifyJson.success) && effectiveAccountId) {
          const accVerify = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(effectiveAccountId)}/tokens/verify`,
            { headers }
          );
          const accJson = (await accVerify.json().catch(() => ({}))) as typeof verifyJson;
          if (accVerify.ok && accJson.success) {
            verifyRes = accVerify;
            verifyJson = accJson;
          }
        }
        if (!verifyRes.ok || !verifyJson.success) {
          report.checks.tokenVerify = {
            ok: false,
            status: verifyRes.status,
            error: verifyJson.errors?.[0]?.message || `Token verification failed (HTTP ${verifyRes.status}).`,
          };
          return Response.json(report, { status: 502 });
        }
        report.checks.tokenVerify = {
          ok: true,
          status: verifyRes.status,
          tokenStatus: verifyJson.result?.status || 'active',
        };

        if (!effectiveAccountId || !/^[a-f0-9]{32}$/i.test(effectiveAccountId)) {
          report.checks.accountAccess = {
            ok: false,
            error: 'CLOUDFLARE_ACCOUNT_ID is missing or invalid.',
          };
          return Response.json(report, { status: 502 });
        }

        const accRes = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(effectiveAccountId)}`,
          { headers }
        );
        const accJson = (await accRes.json().catch(() => ({}))) as {
          success?: boolean;
          result?: { name?: string };
          errors?: Array<{ message?: string }>;
        };
        report.checks.accountAccess =
          accRes.ok && accJson.success
            ? { ok: true, status: accRes.status, accountName: accJson.result?.name }
            : {
                ok: false,
                status: accRes.status,
                error: accJson.errors?.[0]?.message || `Account lookup failed (HTTP ${accRes.status}).`,
              };

        const workerRes = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
            effectiveAccountId
          )}/workers/scripts/${encodeURIComponent(workerName)}`,
          { headers }
        );
        if (!workerRes.ok) {
          const workerErr = (await workerRes.json().catch(() => ({}))) as {
            errors?: Array<{ message?: string }>;
          };
          report.checks.workerAccess = {
            ok: false,
            status: workerRes.status,
            error:
              workerRes.status === 404
                ? `Worker "${workerName}" not found under this account (HTTP 404).`
                : workerErr.errors?.[0]?.message || `Worker lookup failed (HTTP ${workerRes.status}).`,
          };
        } else {
          report.checks.workerAccess = { ok: true, status: workerRes.status };
        }

        const secretsRes = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
            effectiveAccountId
          )}/workers/scripts/${encodeURIComponent(workerName)}/secrets`,
          { headers }
        );
        const secretsJson = (await secretsRes.json().catch(() => ({}))) as {
          success?: boolean;
          result?: Array<{ name?: string }>;
          errors?: Array<{ message?: string }>;
        };
        report.checks.workerSecretsRead =
          secretsRes.ok && secretsJson.success
            ? {
                ok: true,
                status: secretsRes.status,
                adminPasscodePresent: Array.isArray(secretsJson.result)
                  ? secretsJson.result.some((s) => s.name === 'ADMIN_PASSCODE')
                  : false,
              }
            : {
                ok: false,
                status: secretsRes.status,
                error:
                  secretsJson.errors?.[0]?.message ||
                  `Cannot access Worker secrets (HTTP ${secretsRes.status}). Ensure Workers Scripts: Edit permission.`,
              };

        report.allPassed =
          report.checks.tokenVerify.ok &&
          report.checks.workerAccess.ok &&
          report.checks.workerSecretsRead.ok;
        return Response.json(report, { status: report.allPassed ? 200 : 502 });
      }

      // 17. Admin Overview
      if (pathname === '/api/admin/overview' && method === 'GET') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();

        const games = await loadGamesFromD1(env.DB);
        const { results: annRows } = await env.DB.prepare(
          'SELECT id, title, category, published_at, body, pinned FROM announcements ORDER BY pinned DESC, published_at DESC'
        ).all<{
          id: string;
          title: string;
          category: Announcement['category'];
          published_at: string;
          body: string;
          pinned: number;
        }>();
        const { results: orderRows } = await env.DB.prepare(
          'SELECT * FROM orders ORDER BY created_at DESC'
        ).all<Record<string, unknown>>();
        const { results: dlRows } = await env.DB.prepare(
          'SELECT * FROM download_logs ORDER BY downloaded_at DESC LIMIT 100'
        ).all<Record<string, unknown>>();
        const { results: ticketRows } = await env.DB.prepare(
          'SELECT * FROM support_tickets ORDER BY created_at DESC'
        ).all<Record<string, unknown>>();
        const { results: userRows } = await env.DB.prepare(
          'SELECT id, full_name, email, phone_number, created_at FROM users ORDER BY created_at DESC'
        ).all<{
          id: string;
          full_name: string;
          email: string;
          phone_number: string | null;
          created_at: string;
        }>();
        const { results: libRows } = await env.DB.prepare(
          'SELECT user_id FROM library_entitlements'
        ).all<{ user_id: string }>();

        const orders = orderRows.map(mapOrderRow);
        const ownedCounts = new Map<string, number>();
        for (const l of libRows) {
          ownedCounts.set(l.user_id, (ownedCounts.get(l.user_id) || 0) + 1);
        }
        const spentByUser = new Map<string, number>();
        for (const o of orders) {
          if (o.status === 'paid') {
            spentByUser.set(o.userId, (spentByUser.get(o.userId) || 0) + o.amountKsh);
          }
        }

        const customers: AdminCustomerSummary[] = userRows.map((u) => ({
          id: u.id,
          fullName: u.full_name,
          email: u.email,
          phoneNumber: u.phone_number || undefined,
          createdAt: u.created_at,
          ownedCount: ownedCounts.get(u.id) || 0,
          totalSpentKsh: spentByUser.get(u.id) || 0,
        }));

        return Response.json({
          games,
          announcements: annRows.map((r) => ({
            id: r.id,
            title: r.title,
            category: r.category,
            publishedAt: r.published_at,
            body: r.body,
            pinned: Boolean(r.pinned),
          })),
          orders,
          customers,
          downloads: dlRows.map(mapDownloadRow),
          supportTickets: ticketRows.map(mapTicketRow),
          storageStatus: getEdgeR2Status(env),
        });
      }

      // 18. Admin: Add Game
      if (pathname === '/api/admin/games' && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const storeChannel: StoreChannel = body.storeChannel === 'apps' ? 'apps' : 'games';
        const title = String(body.title || '').trim();
        const subtitle =
          String(body.subtitle || '').trim() ||
          (storeChannel === 'apps' ? 'Android & Windows Application' : 'Digital PC & Mobile Edition');
        const developer = String(body.developer || 'SAMCORP Interactive').trim();
        const rawCategory = String(body.category || '');
        const category = ((ALL_CATALOG_CATEGORIES as readonly string[]).includes(rawCategory)
          ? rawCategory
          : storeChannel === 'apps'
            ? 'Productivity'
            : 'Action') as CatalogCategory;
        const shortDescription = String(body.shortDescription || '').trim();
        const fullDescription = String(body.fullDescription || shortDescription).trim();
        const windowsFullPrice = Math.max(0, Math.round(Number(body.windowsFullPrice ?? 200)));
        const rawCover = String(body.coverImage || '').trim();
        const coverImage = isSafeMediaUrl(rawCover) ? rawCover : `svg:${title}`;
        const rawVideo = String(body.videoUrl || '').trim();
        const videoUrl = rawVideo && isSafeMediaUrl(rawVideo) ? rawVideo : null;

        if (title.length < 2 || shortDescription.length < 10) {
          return jsonError('Title and description are required.', 400);
        }

        const rand = new Uint8Array(2);
        crypto.getRandomValues(rand);
        const slug =
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') +
          '-' +
          bytesToHex(rand);
        const now = new Date().toISOString();
        const updRand = new Uint8Array(3);
        crypto.getRandomValues(updRand);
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
          features: Array.isArray(body.features)
            ? body.features.map((f) => String(f).trim()).filter(Boolean)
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
              releaseNotes: isApp
                ? 'No published Android Lite build yet.'
                : 'Android Lite demo coming soon.',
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
              releaseNotes: isApp
                ? 'No published Android Full build yet.'
                : 'Android Full release coming soon.',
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
              id: `upd-${bytesToHex(updRand)}`,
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

        await upsertGameInD1(env.DB, newGame);
        return Response.json({ game: newGame }, { status: 201 });
      }

      // 19. Admin: Edit / Delete Game or App
      const adminGameMatch = pathname.match(/^\/api\/admin\/games\/([^/]+)$/);
      if (adminGameMatch && (method === 'PATCH' || method === 'DELETE')) {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const gameId = decodeURIComponent(adminGameMatch[1]);

        if (method === 'DELETE') {
          const existing = await env.DB.prepare('SELECT id FROM games WHERE id = ?')
            .bind(gameId)
            .first<{ id: string }>();
          if (!existing) return jsonError('Catalog item not found.', 404);
          await env.DB.prepare('DELETE FROM game_editions WHERE game_id = ?').bind(gameId).run();
          await env.DB.prepare('DELETE FROM games WHERE id = ?').bind(gameId).run();
          return Response.json({ deletedId: gameId });
        }

        const game = await loadSingleGameFromD1(env.DB, gameId);
        if (!game) return jsonError('Catalog item not found.', 404);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        if (body.storeChannel === 'games' || body.storeChannel === 'apps') {
          game.storeChannel = body.storeChannel;
        }
        if (typeof body.title === 'string' && body.title.trim()) game.title = body.title.trim();
        if (typeof body.subtitle === 'string' && body.subtitle.trim()) {
          game.subtitle = body.subtitle.trim();
        }
        if (typeof body.developer === 'string' && body.developer.trim()) {
          game.developer = body.developer.trim();
        }
        if (typeof body.shortDescription === 'string' && body.shortDescription.trim()) {
          game.shortDescription = body.shortDescription.trim();
        }
        if (typeof body.fullDescription === 'string' && body.fullDescription.trim()) {
          game.fullDescription = body.fullDescription.trim();
        }
        if (
          typeof body.category === 'string' &&
          (ALL_CATALOG_CATEGORIES as readonly string[]).includes(body.category)
        ) {
          game.category = body.category as CatalogCategory;
        }
        if (typeof body.coverImage === 'string') {
          const trimmedCover = body.coverImage.trim();
          if (!trimmedCover) {
            game.coverImage = `svg:${game.title}`;
            game.heroImage = game.coverImage;
          } else if (isSafeMediaUrl(trimmedCover)) {
            game.coverImage = trimmedCover;
            game.heroImage = trimmedCover;
          }
        }
        if (typeof body.videoUrl === 'string') {
          const trimmed = body.videoUrl.trim();
          if (!trimmed) game.videoUrl = null;
          else if (isSafeMediaUrl(trimmed)) game.videoUrl = trimmed;
        }
        if (Array.isArray(body.screenshots)) {
          game.screenshots = body.screenshots
            .map((s) => String(s).trim())
            .filter((s) => isSafeMediaUrl(s));
        }
        if (Array.isArray(body.features)) {
          game.features = body.features.map((f) => String(f).trim()).filter(Boolean);
        }
        if (Array.isArray(body.editions)) {
          for (const patch of body.editions as Array<Record<string, unknown>>) {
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
        if (body.newUpdateNote && typeof body.newUpdateNote === 'object') {
          const note = body.newUpdateNote as {
            version?: string;
            summary?: string;
            changes?: unknown[];
          };
          if (note.version?.trim() && note.summary?.trim()) {
            const r = new Uint8Array(3);
            crypto.getRandomValues(r);
            game.updateHistory.unshift({
              id: `upd-${bytesToHex(r)}`,
              version: note.version.trim(),
              date: new Date().toISOString().slice(0, 10),
              summary: note.summary.trim(),
              changes: Array.isArray(note.changes)
                ? note.changes.map((c) => String(c).trim()).filter(Boolean)
                : [],
            });
          }
        }

        await upsertGameInD1(env.DB, game);
        return Response.json({ game });
      }

      // 19b. Admin: Upload or Remove Item Images (Cover or Gallery Screenshot)
      const adminImagesMatch = pathname.match(/^\/api\/admin\/games\/([^/]+)\/images$/);
      if (adminImagesMatch && (method === 'POST' || method === 'DELETE')) {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);

        const gameId = decodeURIComponent(adminImagesMatch[1]);
        const game = await loadSingleGameFromD1(env.DB, gameId);
        if (!game) return jsonError('Catalog item not found.', 404);

        if (method === 'DELETE') {
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const target = body.target === 'cover' ? 'cover' : 'screenshot';
          let removedUrl: string | null = null;

          if (target === 'cover') {
            removedUrl = game.coverImage;
            game.coverImage = `svg:${game.title}`;
            game.heroImage = game.coverImage;
          } else {
            const imageUrl = String(body.imageUrl || '').trim();
            if (!imageUrl) {
              return jsonError('imageUrl is required to remove a screenshot.', 400);
            }
            const nextScreenshots = game.screenshots.filter((s) => s !== imageUrl);
            if (nextScreenshots.length === game.screenshots.length) {
              return jsonError('Screenshot not found on this catalog item.', 404);
            }
            game.screenshots = nextScreenshots;
            removedUrl = imageUrl;
          }

          await upsertGameInD1(env.DB, game);
          if (removedUrl) {
            await deleteManagedMediaObjectIfUnused(env, env.DB, removedUrl);
          }
          return Response.json({ game, removedUrl });
        }

        const rawBytes = new Uint8Array(await request.arrayBuffer());
        if (rawBytes.byteLength === 0) {
          return jsonError('Select a non-empty PNG, JPEG, WebP, or AVIF image file.', 400);
        }
        if (rawBytes.byteLength > 10 * 1024 * 1024) {
          return jsonError('Item image exceeds the 10 MB upload limit.', 413);
        }

        const detected = detectSafeImageType(rawBytes);
        if (!detected) {
          return jsonError(
            'Unsupported image format. Only PNG, JPEG, WebP, and AVIF images are allowed.',
            400
          );
        }

        const safeGameId = game.id.replace(/[^a-zA-Z0-9._-]/g, '_') || 'item';
        const roleHeader = decodeHeaderParam(request.headers.get('x-image-role')).toLowerCase();
        const role: 'cover' | 'screenshot' = roleHeader === 'cover' ? 'cover' : 'screenshot';
        const randBytes = new Uint8Array(4);
        crypto.getRandomValues(randBytes);
        const fileName = `${role}-${Date.now()}-${bytesToHex(randBytes)}.${detected.ext}`;
        const objectKey = `media/${safeGameId}/${fileName}`;

        if (env.BUILDS_BUCKET) {
          await env.BUILDS_BUCKET.put(objectKey, rawBytes, {
            httpMetadata: { contentType: detected.contentType },
          });
        } else {
          const s3 = getS3R2Credentials(env);
          if (!s3.creds) {
            return jsonError(
              'Cloudflare R2 storage is not configured for image uploads on this Worker.',
              503
            );
          }
          const putRes = await s3Request({
            creds: s3.creds,
            method: 'PUT',
            key: objectKey,
            headers: { 'Content-Type': detected.contentType },
            payload: rawBytes,
          });
          if (!putRes.ok) {
            const errText = await putRes.text().catch(() => '');
            return jsonError(formatS3Error('R2 image upload', putRes.status, errText), 502);
          }
        }

        const imageUrl = `/api/media/${encodeURIComponent(safeGameId)}/${encodeURIComponent(fileName)}`;
        const previousCover = game.coverImage;
        if (role === 'cover') {
          game.coverImage = imageUrl;
          game.heroImage = imageUrl;
          await upsertGameInD1(env.DB, game);
          if (previousCover && previousCover !== imageUrl) {
            await deleteManagedMediaObjectIfUnused(env, env.DB, previousCover);
          }
        } else {
          if (!game.screenshots.includes(imageUrl)) {
            game.screenshots.push(imageUrl);
          }
          await upsertGameInD1(env.DB, game);
        }

        return Response.json({ imageUrl, role, game }, { status: 201 });
      }

      // 20. Admin R2 Verification & Self-Test
      if (pathname === '/api/admin/r2/verify' && method === 'GET') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        const status = getEdgeR2Status(env);

        if (env.BUILDS_BUCKET) {
          try {
            await env.BUILDS_BUCKET.list({ limit: 1 });
            return Response.json({ connected: true, reachable: true, bucketName: status.bucketName });
          } catch (err) {
            return Response.json(
              {
                connected: true,
                reachable: false,
                bucketName: status.bucketName,
                error: err instanceof Error ? err.message : 'R2 bucket list failed.',
              },
              { status: 503 }
            );
          }
        }

        const s3 = getS3R2Credentials(env);
        if (!s3.creds) {
          return Response.json(
            {
              connected: false,
              reachable: false,
              bucketName: s3.bucketName,
              error: `Cloudflare R2 is not bound (BUILDS_BUCKET) and missing S3 vars: ${s3.missingVars.join(', ')}`,
            },
            { status: 503 }
          );
        }
        const res = await s3Request({
          creds: s3.creds,
          method: 'GET',
          queryEntries: [
            ['list-type', '2'],
            ['max-keys', '1'],
          ],
        });
        if (!res.ok) {
          const text = await res.text();
          return Response.json(
            {
              connected: true,
              reachable: false,
              bucketName: s3.bucketName,
              error: formatS3Error('R2 bucket check', res.status, text),
            },
            { status: 503 }
          );
        }
        return Response.json({ connected: true, reachable: true, bucketName: s3.bucketName });
      }

      if (pathname === '/api/admin/r2/self-test' && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);

        const status = getEdgeR2Status(env);
        const report = {
          timestamp: new Date().toISOString(),
          bucketName: status.bucketName,
          allPassed: false,
          diagnostics: env.BUILDS_BUCKET ? undefined : validateS3CredentialsFormat(env),
          steps: {
            connect: { ok: false } as { ok: boolean; error?: string },
            upload: { ok: false } as { ok: boolean; objectKey?: string; etag?: string | null; error?: string },
            retrieve: { ok: false } as { ok: boolean; status?: number; contentMatched?: boolean; error?: string },
            delete: { ok: false } as { ok: boolean; verifiedRemoved?: boolean; error?: string },
          },
        };

        const testKey = `_diagnostics/samcorp-r2-selftest-${Date.now()}.txt`;
        const payloadText = `SAMCORP R2 edge verification ${report.timestamp}`;

        if (env.BUILDS_BUCKET) {
          try {
            await env.BUILDS_BUCKET.list({ limit: 1 });
            report.steps.connect = { ok: true };
            const putObj = await env.BUILDS_BUCKET.put(testKey, payloadText, {
              httpMetadata: { contentType: 'text/plain; charset=utf-8' },
            });
            report.steps.upload = { ok: true, objectKey: testKey, etag: putObj?.etag || null };
            const got = await env.BUILDS_BUCKET.get(testKey);
            const text = got ? await got.text() : '';
            const matched = Boolean(got && text === payloadText);
            report.steps.retrieve = {
              ok: matched,
              status: got ? 200 : 404,
              contentMatched: matched,
              ...(matched ? {} : { error: 'Retrieved R2 object content did not match uploaded payload.' }),
            };
            await env.BUILDS_BUCKET.delete(testKey);
            const after = await env.BUILDS_BUCKET.head(testKey);
            report.steps.delete = {
              ok: after === null,
              verifiedRemoved: after === null,
              ...(after !== null ? { error: 'Test object still present after delete.' } : {}),
            };
            report.allPassed =
              report.steps.connect.ok &&
              report.steps.upload.ok &&
              report.steps.retrieve.ok &&
              report.steps.delete.ok;
          } catch (err) {
            report.steps.connect = {
              ok: false,
              error: err instanceof Error ? err.message : 'Native BUILDS_BUCKET self-test failed.',
            };
          }
          return Response.json(report, { status: report.allPassed ? 200 : 502 });
        }

        const s3 = getS3R2Credentials(env);
        if (!s3.creds) {
          report.steps.connect = {
            ok: false,
            error: `Cloudflare R2 not configured (no BUILDS_BUCKET binding and missing ${s3.missingVars.join(', ')}).`,
          };
          return Response.json(report, { status: 502 });
        }

        try {
          const listRes = await s3Request({
            creds: s3.creds,
            method: 'GET',
            queryEntries: [
              ['list-type', '2'],
              ['max-keys', '1'],
            ],
          });
          if (!listRes.ok) {
            report.steps.connect = {
              ok: false,
              error: formatS3Error('R2 ListObjectsV2', listRes.status, await listRes.text()),
            };
            return Response.json(report, { status: 502 });
          }
          report.steps.connect = { ok: true };

          const putRes = await s3Request({
            creds: s3.creds,
            method: 'PUT',
            key: testKey,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
            payload: payloadText,
          });
          if (!putRes.ok) {
            report.steps.upload = {
              ok: false,
              objectKey: testKey,
              error: formatS3Error('R2 PutObject', putRes.status, await putRes.text()),
            };
            return Response.json(report, { status: 502 });
          }
          report.steps.upload = {
            ok: true,
            objectKey: testKey,
            etag: putRes.headers.get('etag'),
          };

          const getRes = await s3Request({ creds: s3.creds, method: 'GET', key: testKey });
          const body = await getRes.text();
          const matched = getRes.ok && body === payloadText;
          report.steps.retrieve = {
            ok: matched,
            status: getRes.status,
            contentMatched: matched,
            ...(matched ? {} : { error: formatS3Error('R2 GetObject', getRes.status, body) }),
          };

          const delRes = await s3Request({ creds: s3.creds, method: 'DELETE', key: testKey });
          if (!delRes.ok) {
            report.steps.delete = {
              ok: false,
              verifiedRemoved: false,
              error: formatS3Error('R2 DeleteObject', delRes.status, await delRes.text()),
            };
            return Response.json(report, { status: 502 });
          }
          const headRes = await s3Request({ creds: s3.creds, method: 'HEAD', key: testKey });
          report.steps.delete = {
            ok: headRes.status === 404,
            verifiedRemoved: headRes.status === 404,
            ...(headRes.status !== 404 ? { error: `HEAD returned ${headRes.status} after delete.` } : {}),
          };
          report.allPassed =
            report.steps.connect.ok &&
            report.steps.upload.ok &&
            report.steps.retrieve.ok &&
            report.steps.delete.ok;
          return Response.json(report, { status: report.allPassed ? 200 : 502 });
        } catch (err) {
          report.steps.connect = {
            ok: false,
            error: err instanceof Error ? err.message : 'R2 connectivity failure.',
          };
          return Response.json(report, { status: 502 });
        }
      }

      // 21. Admin Build Uploads (Single <=10MB + Multipart Init/Part/Complete/Abort + Delete)
      const uploadSingleMatch = pathname.match(
        /^\/api\/admin\/games\/([^/]+)\/editions\/([^/]+)\/upload$/
      );
      if (uploadSingleMatch && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        const storageStatus = getEdgeR2Status(env);
        if (!storageStatus.connected) {
          return jsonError(
            `Cloudflare R2 private storage is not connected. Attach BUILDS_BUCKET or configure ${storageStatus.missingVars.join(', ')}.`,
            503,
            { storageStatus }
          );
        }

        const gameId = decodeURIComponent(uploadSingleMatch[1]);
        const editionId = decodeURIComponent(uploadSingleMatch[2]) as EditionKey;
        const game = await loadSingleGameFromD1(env.DB, gameId);
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!game || !edition) return jsonError('Game or edition not found.', 404);

        const rawFileName = decodeHeaderParam(request.headers.get('x-file-name'));
        if (!rawFileName) {
          return jsonError('Build filename header (x-file-name) is required.', 400);
        }
        const validated = validatePlatformBuildFile(edition.platform, rawFileName);
        if (!validated.ok) return jsonError(validated.error, 400);

        const buf = new Uint8Array(await request.arrayBuffer());
        if (buf.byteLength === 0) {
          return jsonError('Uploaded build file is empty or invalid binary stream.', 400);
        }

        const previousKey = edition.storageProvider === 'cloudflare-r2' ? edition.r2ObjectKey : null;
        const r2ObjectKey = `builds/${game.id}/${edition.id}/${Date.now()}_${validated.cleanBase}`;

        try {
          if (env.BUILDS_BUCKET) {
            const copy = new Uint8Array(buf.byteLength);
            copy.set(buf);
            await env.BUILDS_BUCKET.put(r2ObjectKey, copy.buffer, {
              httpMetadata: { contentType: validated.contentType },
            });
            const verified = await env.BUILDS_BUCKET.head(r2ObjectKey);
            if (!verified) throw new Error('R2 head verification failed after PutObject.');
          } else {
            const s3 = getS3R2Credentials(env);
            if (!s3.creds) throw new Error('R2 credentials missing.');
            const putRes = await s3Request({
              creds: s3.creds,
              method: 'PUT',
              key: r2ObjectKey,
              headers: { 'content-type': validated.contentType },
              payload: buf,
            });
            if (!putRes.ok) {
              throw new Error(formatS3Error('R2 PutObject', putRes.status, await putRes.text()));
            }
          }
        } catch (err) {
          return jsonError(
            err instanceof Error ? err.message : 'Failed to store build in Cloudflare R2.',
            502,
            { storageStatus }
          );
        }

        const sha256 = await sha256Hex(buf);
        const latestGame = await loadSingleGameFromD1(env.DB, gameId);
        const latestEdition = latestGame?.editions.find((e) => e.id === editionId);
        if (!latestGame || !latestEdition) {
          return jsonError('Game or edition no longer exists.', 404);
        }

        normalizeEditionBuild(latestGame, latestEdition, {
          cleanBase: validated.cleanBase,
          sizeBytes: buf.byteLength,
          r2ObjectKey,
          checksumSha256: sha256,
          versionInput: decodeHeaderParam(request.headers.get('x-build-version')),
          releaseDateInput: decodeHeaderParam(request.headers.get('x-release-date')),
          releaseNotesInput: decodeHeaderParam(request.headers.get('x-release-notes')),
          availabilityInput: decodeHeaderParam(request.headers.get('x-availability')),
          priceInput: decodeHeaderParam(request.headers.get('x-price-ksh')),
        });
        await upsertGameInD1(env.DB, latestGame);

        const prevToDelete =
          latestEdition.storageProvider === 'cloudflare-r2' && previousKey && previousKey !== r2ObjectKey
            ? previousKey
            : null;
        if (prevToDelete) {
          if (env.BUILDS_BUCKET) await env.BUILDS_BUCKET.delete(prevToDelete).catch(() => {});
          else {
            const s3 = getS3R2Credentials(env);
            if (s3.creds) {
              await s3Request({ creds: s3.creds, method: 'DELETE', key: prevToDelete }).catch(() => {});
            }
          }
        }

        return Response.json({ edition: latestEdition, storageStatus });
      }

      const uploadInitMatch = pathname.match(
        /^\/api\/admin\/games\/([^/]+)\/editions\/([^/]+)\/upload\/init$/
      );
      if (uploadInitMatch && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        const storageStatus = getEdgeR2Status(env);
        if (!storageStatus.connected) {
          return jsonError(
            `Cloudflare R2 private storage is not connected. Attach BUILDS_BUCKET or configure ${storageStatus.missingVars.join(', ')}.`,
            503,
            { storageStatus }
          );
        }

        const gameId = decodeURIComponent(uploadInitMatch[1]);
        const editionId = decodeURIComponent(uploadInitMatch[2]) as EditionKey;
        const game = await loadSingleGameFromD1(env.DB, gameId);
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!game || !edition) return jsonError('Game or edition not found.', 404);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const rawFileName = String(body.fileName || '').trim();
        const fileSizeBytes = Number(body.fileSizeBytes || 0);
        if (!rawFileName || !Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
          return jsonError('Valid fileName and fileSizeBytes are required.', 400);
        }
        const validated = validatePlatformBuildFile(edition.platform, rawFileName);
        if (!validated.ok) return jsonError(validated.error, 400);

        const r2ObjectKey = `builds/${game.id}/${edition.id}/${Date.now()}_${validated.cleanBase}`;
        try {
          if (env.BUILDS_BUCKET?.createMultipartUpload) {
            const mpu = await env.BUILDS_BUCKET.createMultipartUpload(r2ObjectKey, {
              httpMetadata: { contentType: validated.contentType },
            });
            return Response.json({
              uploadId: mpu.uploadId,
              r2ObjectKey,
              cleanFileName: validated.cleanBase,
              partSizeBytes: 10 * 1024 * 1024,
            });
          }
          const s3 = getS3R2Credentials(env);
          if (!s3.creds) throw new Error('R2 multipart binding or S3 credentials not available.');
          const res = await s3Request({
            creds: s3.creds,
            method: 'POST',
            key: r2ObjectKey,
            queryEntries: [['uploads', '']],
            headers: { 'content-type': validated.contentType },
          });
          const xml = await res.text();
          if (!res.ok) throw new Error(formatS3Error('R2 CreateMultipartUpload', res.status, xml));
          const uploadId = xml.match(/<UploadId>([^<]+)<\/UploadId>/)?.[1]?.trim();
          if (!uploadId) throw new Error('R2 did not return an UploadId.');
          return Response.json({
            uploadId,
            r2ObjectKey,
            cleanFileName: validated.cleanBase,
            partSizeBytes: 10 * 1024 * 1024,
          });
        } catch (err) {
          return jsonError(
            err instanceof Error ? err.message : 'Failed to initiate R2 multipart upload.',
            502,
            { storageStatus }
          );
        }
      }

      const uploadPartMatch = pathname.match(
        /^\/api\/admin\/games\/([^/]+)\/editions\/([^/]+)\/upload\/part$/
      );
      if (uploadPartMatch && method === 'PUT') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        const gameId = decodeURIComponent(uploadPartMatch[1]);
        const editionId = decodeURIComponent(uploadPartMatch[2]);

        const uploadId =
          decodeHeaderParam(request.headers.get('x-upload-id')) ||
          url.searchParams.get('uploadId') ||
          '';
        const objectKey =
          decodeHeaderParam(request.headers.get('x-object-key')) ||
          url.searchParams.get('objectKey') ||
          '';
        const partNumber = Number(
          request.headers.get('x-part-number') || url.searchParams.get('partNumber') || 0
        );

        if (!uploadId || !Number.isInteger(partNumber) || partNumber < 1) {
          return jsonError('Valid uploadId and partNumber are required.', 400);
        }
        if (!isValidEditionR2Key(objectKey, gameId, editionId)) {
          return jsonError('Invalid R2 object key scope for this game edition.', 400);
        }

        const buf = new Uint8Array(await request.arrayBuffer());
        if (buf.byteLength === 0) return jsonError('Upload chunk is empty.', 400);

        try {
          if (env.BUILDS_BUCKET?.resumeMultipartUpload) {
            const mpu = env.BUILDS_BUCKET.resumeMultipartUpload(objectKey, uploadId);
            const copy = new Uint8Array(buf.byteLength);
            copy.set(buf);
            const part = await mpu.uploadPart(partNumber, copy.buffer);
            return Response.json(part);
          }
          const s3 = getS3R2Credentials(env);
          if (!s3.creds) return jsonError('R2 credentials missing.', 503);
          const res = await s3Request({
            creds: s3.creds,
            method: 'PUT',
            key: objectKey,
            queryEntries: [
              ['partNumber', String(partNumber)],
              ['uploadId', uploadId],
            ],
            headers: { 'content-type': 'application/octet-stream' },
            payload: buf,
          });
          if (!res.ok) {
            throw new Error(
              formatS3Error(`R2 UploadPart ${partNumber}`, res.status, await res.text())
            );
          }
          const etag = res.headers.get('etag');
          if (!etag) throw new Error(`R2 did not return an ETag for part ${partNumber}.`);
          return Response.json({ partNumber, etag });
        } catch (err) {
          return jsonError(
            err instanceof Error ? err.message : `Failed uploading part ${partNumber} to R2.`,
            502
          );
        }
      }

      const uploadCompleteMatch = pathname.match(
        /^\/api\/admin\/games\/([^/]+)\/editions\/([^/]+)\/upload\/complete$/
      );
      if (uploadCompleteMatch && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        const storageStatus = getEdgeR2Status(env);

        const gameId = decodeURIComponent(uploadCompleteMatch[1]);
        const editionId = decodeURIComponent(uploadCompleteMatch[2]) as EditionKey;
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const uploadId = String(body.uploadId || '').trim();
        const objectKey = String(body.r2ObjectKey || '').trim();
        const rawFileName = String(body.fileName || '').trim();
        const fileSizeBytes = Number(body.fileSizeBytes || 0);
        const parts = Array.isArray(body.parts)
          ? body.parts
              .map((p: Record<string, unknown>) => ({
                partNumber: Number(p.partNumber),
                etag: String(p.etag || '').trim(),
              }))
              .filter(
                (p): p is R2UploadedPart =>
                  Number.isInteger(p.partNumber) && p.partNumber >= 1 && Boolean(p.etag)
              )
          : [];

        if (!uploadId || parts.length === 0 || !Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
          return jsonError('uploadId, fileSizeBytes, and uploaded parts are required.', 400);
        }
        if (!isValidEditionR2Key(objectKey, gameId, editionId)) {
          return jsonError('Invalid R2 object key scope for this game edition.', 400);
        }

        const game = await loadSingleGameFromD1(env.DB, gameId);
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!game || !edition) return jsonError('Game or edition not found.', 404);
        const validated = validatePlatformBuildFile(edition.platform, rawFileName);
        if (!validated.ok) return jsonError(validated.error, 400);

        const previousKey = edition.storageProvider === 'cloudflare-r2' ? edition.r2ObjectKey : null;
        try {
          const sortedParts = [...parts].sort((a, b) => a.partNumber - b.partNumber);
          if (env.BUILDS_BUCKET?.resumeMultipartUpload) {
            const mpu = env.BUILDS_BUCKET.resumeMultipartUpload(objectKey, uploadId);
            await mpu.complete(sortedParts);
          } else {
            const s3 = getS3R2Credentials(env);
            if (!s3.creds) throw new Error('R2 credentials missing.');
            const xmlBody = [
              '<CompleteMultipartUpload>',
              ...sortedParts.map(
                (p) =>
                  `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`
              ),
              '</CompleteMultipartUpload>',
            ].join('');
            const res = await s3Request({
              creds: s3.creds,
              method: 'POST',
              key: objectKey,
              queryEntries: [['uploadId', uploadId]],
              headers: { 'content-type': 'application/xml' },
              payload: xmlBody,
            });
            const xml = await res.text();
            if (!res.ok) throw new Error(formatS3Error('R2 CompleteMultipartUpload', res.status, xml));
          }
        } catch (err) {
          return jsonError(
            err instanceof Error ? err.message : 'Failed to finalize multipart upload in R2.',
            502,
            { storageStatus }
          );
        }

        const latestGame = await loadSingleGameFromD1(env.DB, gameId);
        const latestEdition = latestGame?.editions.find((e) => e.id === editionId);
        if (!latestGame || !latestEdition) return jsonError('Game or edition no longer exists.', 404);

        normalizeEditionBuild(latestGame, latestEdition, {
          cleanBase: validated.cleanBase,
          sizeBytes: fileSizeBytes,
          r2ObjectKey: objectKey,
          checksumSha256: null,
          versionInput: String(body.version || '').trim(),
          releaseDateInput: String(body.releaseDate || '').trim(),
          releaseNotesInput: String(body.releaseNotes || '').trim(),
          availabilityInput: String(body.availability || '').trim(),
          priceInput: body.priceKsh as string | number | undefined,
        });
        await upsertGameInD1(env.DB, latestGame);

        if (previousKey && previousKey !== objectKey) {
          if (env.BUILDS_BUCKET) await env.BUILDS_BUCKET.delete(previousKey).catch(() => {});
          else {
            const s3 = getS3R2Credentials(env);
            if (s3.creds) {
              await s3Request({ creds: s3.creds, method: 'DELETE', key: previousKey }).catch(() => {});
            }
          }
        }

        return Response.json({ edition: latestEdition, storageStatus });
      }

      const uploadAbortMatch = pathname.match(
        /^\/api\/admin\/games\/([^/]+)\/editions\/([^/]+)\/upload\/abort$/
      );
      if (uploadAbortMatch && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        const gameId = decodeURIComponent(uploadAbortMatch[1]);
        const editionId = decodeURIComponent(uploadAbortMatch[2]);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const uploadId = String(body.uploadId || '').trim();
        const objectKey = String(body.r2ObjectKey || '').trim();
        if (!uploadId || !isValidEditionR2Key(objectKey, gameId, editionId)) {
          return jsonError('Valid uploadId and r2ObjectKey are required.', 400);
        }
        if (env.BUILDS_BUCKET?.resumeMultipartUpload) {
          await env.BUILDS_BUCKET.resumeMultipartUpload(objectKey, uploadId).abort().catch(() => {});
        } else {
          const s3 = getS3R2Credentials(env);
          if (s3.creds) {
            await s3Request({
              creds: s3.creds,
              method: 'DELETE',
              key: objectKey,
              queryEntries: [['uploadId', uploadId]],
            }).catch(() => {});
          }
        }
        return Response.json({ aborted: true });
      }

      const deleteBuildMatch = pathname.match(
        /^\/api\/admin\/games\/([^/]+)\/editions\/([^/]+)\/build$/
      );
      if (deleteBuildMatch && method === 'DELETE') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();

        const storageStatus = getEdgeR2Status(env);
        const gameId = decodeURIComponent(deleteBuildMatch[1]);
        const editionId = decodeURIComponent(deleteBuildMatch[2]) as EditionKey;
        const game = await loadSingleGameFromD1(env.DB, gameId);
        const edition = game?.editions.find((e) => e.id === editionId);
        if (!game || !edition) return jsonError('Game or edition not found.', 404);

        if (edition.storageProvider === 'cloudflare-r2' && edition.r2ObjectKey) {
          if (!storageStatus.connected) {
            return jsonError(
              `Cloudflare R2 private storage is disconnected. Cannot delete remote R2 object safely.`,
              503,
              { storageStatus }
            );
          }
          if (env.BUILDS_BUCKET) {
            await env.BUILDS_BUCKET.delete(edition.r2ObjectKey);
          } else {
            const s3 = getS3R2Credentials(env);
            if (s3.creds) {
              const delRes = await s3Request({
                creds: s3.creds,
                method: 'DELETE',
                key: edition.r2ObjectKey,
              });
              if (!delRes.ok && delRes.status !== 404) {
                return jsonError(
                  formatS3Error('R2 DeleteObject', delRes.status, await delRes.text()),
                  502,
                  { storageStatus }
                );
              }
            }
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

        await upsertGameInD1(env.DB, game);
        return Response.json({ edition, storageStatus });
      }

      // 22. Admin Announcements & Support Tickets
      if (pathname === '/api/admin/announcements' && method === 'POST') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const title = String(body.title || '').trim();
        const msgBody = String(body.body || '').trim();
        const category = (['Release', 'Platform', 'Update', 'Security'].includes(
          String(body.category || '')
        )
          ? String(body.category)
          : 'Release') as Announcement['category'];
        const pinned = Boolean(body.pinned);
        if (title.length < 3 || msgBody.length < 10) {
          return jsonError('Announcement title and message body are required.', 400);
        }

        const r = new Uint8Array(4);
        crypto.getRandomValues(r);
        const announcement: Announcement = {
          id: `ann-${bytesToHex(r)}`,
          title,
          category,
          publishedAt: new Date().toISOString().slice(0, 10),
          body: msgBody,
          pinned,
        };
        await env.DB.prepare(
          'INSERT INTO announcements (id, title, category, published_at, body, pinned) VALUES (?, ?, ?, ?, ?, ?)'
        )
          .bind(
            announcement.id,
            announcement.title,
            announcement.category,
            announcement.publishedAt,
            announcement.body,
            announcement.pinned ? 1 : 0
          )
          .run();

        return Response.json({ announcement }, { status: 201 });
      }

      const annDeleteMatch = pathname.match(/^\/api\/admin\/announcements\/([^/]+)$/);
      if (annDeleteMatch && method === 'DELETE') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const id = decodeURIComponent(annDeleteMatch[1]);
        const existing = await env.DB.prepare('SELECT id FROM announcements WHERE id = ?')
          .bind(id)
          .first<{ id: string }>();
        if (!existing) return jsonError('Announcement not found.', 404);
        await env.DB.prepare('DELETE FROM announcements WHERE id = ?').bind(id).run();
        return Response.json({ deletedId: id });
      }

      const ticketMatch = pathname.match(/^\/api\/admin\/support\/([^/]+)$/);
      if (ticketMatch && method === 'PATCH') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return jsonError('Admin privileges required.', 403);
        if (!env.DB) return requireD1Response();
        await ensureD1Ready(env.DB);
        const id = decodeURIComponent(ticketMatch[1]);
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const status = String(body.status || '');
        if (!['open', 'in-review', 'resolved'].includes(status)) {
          return jsonError('Invalid ticket status.', 400);
        }
        const row = await env.DB.prepare('SELECT * FROM support_tickets WHERE id = ?')
          .bind(id)
          .first<Record<string, unknown>>();
        if (!row) return jsonError('Support ticket not found.', 404);
        await env.DB.prepare('UPDATE support_tickets SET status = ? WHERE id = ?')
          .bind(status, id)
          .run();
        const ticket = mapTicketRow({ ...row, status });
        return Response.json({ ticket });
      }

      return jsonError(`API endpoint not found: ${method} ${pathname}`, 404);
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : 'Internal Worker API error.', 500);
    }
  },
};

function mapOrderRow(row: Record<string, unknown>): OrderRecord {
  const rawChannel = String(row.channel || 'card');
  const channel: PaymentChannel = (
    ['mpesa', 'card', 'paypal', 'google_pay', 'apple_pay'].includes(rawChannel)
      ? rawChannel
      : 'card'
  ) as PaymentChannel;
  const rawProcessor = String(row.processor || (channel === 'paypal' ? 'paypal' : 'paystack'));
  const processor: PaymentProcessor = rawProcessor === 'paypal' ? 'paypal' : 'paystack';

  return {
    id: String(row.id),
    reference: String(row.reference),
    userId: String(row.user_id),
    customerEmail: String(row.customer_email),
    customerName: String(row.customer_name),
    gameId: String(row.game_id),
    gameTitle: String(row.game_title),
    editionId: String(row.edition_id) as EditionKey,
    editionLabel: String(row.edition_label),
    amountKsh: Number(row.amount_ksh || 0),
    currency: 'KES',
    channel,
    processor,
    processorOrderId: row.processor_order_id ? String(row.processor_order_id) : undefined,
    processorTransactionId: row.processor_transaction_id
      ? String(row.processor_transaction_id)
      : undefined,
    settlementCurrency: row.settlement_currency === 'USD' ? 'USD' : 'KES',
    settlementAmount: row.settlement_amount ? String(row.settlement_amount) : undefined,
    authorizationUrl: row.authorization_url ? String(row.authorization_url) : undefined,
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : undefined,
    mpesaPhone: row.mpesa_phone ? String(row.mpesa_phone) : undefined,
    status: String(row.status) as OrderStatus,
    paystackStatusText: String(row.paystack_status_text || ''),
    createdAt: String(row.created_at),
    paidAt: row.paid_at ? String(row.paid_at) : null,
  };
}

function mapDownloadRow(row: Record<string, unknown>): DownloadLog {
  return {
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : null,
    customerEmail: row.customer_email ? String(row.customer_email) : null,
    gameId: String(row.game_id),
    gameTitle: String(row.game_title),
    editionId: String(row.edition_id) as EditionKey,
    editionLabel: String(row.edition_label),
    platform: row.platform === 'Android' ? 'Android' : 'Windows',
    version: String(row.version),
    isDemo: Boolean(row.is_demo),
    downloadedAt: String(row.downloaded_at),
  };
}

function mapTicketRow(row: Record<string, unknown>): SupportTicket {
  return {
    id: String(row.id),
    userId: row.user_id ? String(row.user_id) : null,
    name: String(row.name),
    email: String(row.email),
    subject: String(row.subject),
    gameTitle: String(row.game_title),
    message: String(row.message),
    status: (['open', 'in-review', 'resolved'].includes(String(row.status))
      ? String(row.status)
      : 'open') as SupportTicket['status'],
    createdAt: String(row.created_at),
  };
}

async function insertOrderInD1(db: D1DatabaseBinding, order: OrderRecord): Promise<void> {
  await db
    .prepare(
      `INSERT INTO orders (
        id, reference, user_id, customer_email, customer_name, game_id, game_title,
        edition_id, edition_label, amount_ksh, currency, channel, processor,
        processor_order_id, processor_transaction_id, settlement_currency, settlement_amount,
        authorization_url, idempotency_key, mpesa_phone, status, paystack_status_text,
        created_at, paid_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      order.id,
      order.reference,
      order.userId,
      order.customerEmail,
      order.customerName,
      order.gameId,
      order.gameTitle,
      order.editionId,
      order.editionLabel,
      order.amountKsh,
      order.currency,
      order.channel,
      order.processor || (order.channel === 'paypal' ? 'paypal' : 'paystack'),
      order.processorOrderId || null,
      order.processorTransactionId || null,
      order.settlementCurrency || (order.channel === 'paypal' ? 'USD' : 'KES'),
      order.settlementAmount || null,
      order.authorizationUrl || null,
      order.idempotencyKey || null,
      order.mpesaPhone || null,
      order.status,
      order.paystackStatusText,
      order.createdAt,
      order.paidAt
    )
    .run();
}
