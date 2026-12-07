import fs from 'node:fs';
import path from 'node:path';
import type {
  Announcement,
  CustomerUser,
  DownloadLog,
  GameProduct,
  LibraryItem,
  OrderRecord,
  SupportTicket,
  WishlistItem,
} from '../src/types.ts';
import { SEED_ANNOUNCEMENTS, SEED_APPS, SEED_GAMES } from './seedData.ts';

export interface StoredUser extends CustomerUser {
  passwordHash: string;
}

export interface AdminCredentialState {
  passwordHash: string;
  claimedAt: string;
}

export interface StoreDatabase {
  games: GameProduct[];
  announcements: Announcement[];
  users: StoredUser[];
  orders: OrderRecord[];
  library: LibraryItem[];
  wishlist: WishlistItem[];
  downloads: DownloadLog[];
  supportTickets: SupportTicket[];
  adminCredential: AdminCredentialState | null;
  appsSeeded?: boolean;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
export const PRIVATE_BUILDS_DIR = path.resolve(process.cwd(), 'private_storage', 'builds');
export const PUBLIC_MEDIA_DIR = path.resolve(DATA_DIR, 'media');

function ensureDirectories() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(PRIVATE_BUILDS_DIR)) {
    fs.mkdirSync(PRIVATE_BUILDS_DIR, { recursive: true });
  }
  if (!fs.existsSync(PUBLIC_MEDIA_DIR)) {
    fs.mkdirSync(PUBLIC_MEDIA_DIR, { recursive: true });
  }
}

function createInitialState(): StoreDatabase {
  return {
    games: structuredClone([...SEED_GAMES, ...SEED_APPS]),
    announcements: structuredClone(SEED_ANNOUNCEMENTS),
    users: [],
    orders: [],
    library: [],
    wishlist: [],
    downloads: [],
    supportTickets: [],
    adminCredential: null,
    appsSeeded: true,
  };
}

let cachedDb: StoreDatabase | null = null;

export function readDb(): StoreDatabase {
  if (cachedDb) {
    return cachedDb;
  }
  ensureDirectories();
  if (!fs.existsSync(STORE_FILE)) {
    const initial = createInitialState();
    writeDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreDatabase>;
    const rawGames =
      Array.isArray(parsed.games) && parsed.games.length > 0
        ? parsed.games
        : structuredClone(SEED_GAMES);
    const normalizedGames: GameProduct[] = rawGames.map((g) => ({
      ...g,
      storeChannel: g.storeChannel === 'apps' ? 'apps' : 'games',
      editions: g.editions.map((ed) => ({
        ...ed,
        releaseDate: ed.releaseDate ?? (ed.availability === 'coming-soon' ? 'TBA' : g.releaseDate),
        releaseNotes: ed.releaseNotes ?? '',
        fileSizeBytes: ed.fileSizeBytes ?? null,
        storageProvider: ed.storageProvider ?? 'none',
        r2ObjectKey: ed.r2ObjectKey ?? null,
      })),
    }));

    let migratedApps = false;
    if (!parsed.appsSeeded && !normalizedGames.some((g) => g.storeChannel === 'apps')) {
      const existingIds = new Set(normalizedGames.map((g) => g.id));
      for (const appSlot of SEED_APPS) {
        if (!existingIds.has(appSlot.id)) {
          normalizedGames.push(structuredClone(appSlot));
        }
      }
      migratedApps = true;
    }

    cachedDb = {
      games: normalizedGames,
      announcements: Array.isArray(parsed.announcements) ? parsed.announcements : structuredClone(SEED_ANNOUNCEMENTS),
      users: Array.isArray(parsed.users) ? parsed.users : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      library: Array.isArray(parsed.library) ? parsed.library : [],
      wishlist: Array.isArray(parsed.wishlist) ? parsed.wishlist : [],
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
      supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
      adminCredential: parsed.adminCredential ?? null,
      appsSeeded: parsed.appsSeeded ?? true,
    };
    if (migratedApps) {
      writeDb(cachedDb);
    }
    return cachedDb;
  } catch {
    const initial = createInitialState();
    writeDb(initial);
    return initial;
  }
}

export function writeDb(db: StoreDatabase): void {
  ensureDirectories();
  cachedDb = db;
  const tmpFile = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

export function resolvePrivateBuildPath(safeFileName: string): string | null {
  ensureDirectories();
  const baseName = path.basename(safeFileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!baseName) return null;
  const resolved = path.resolve(PRIVATE_BUILDS_DIR, baseName);
  if (!resolved.startsWith(PRIVATE_BUILDS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveMediaFilePath(gameId: string, fileName: string): string | null {
  ensureDirectories();
  if (!/^[a-zA-Z0-9._-]+$/.test(gameId) || !/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    return null;
  }
  const gameDir = path.resolve(PUBLIC_MEDIA_DIR, gameId);
  if (!gameDir.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
    return null;
  }
  const resolved = path.resolve(gameDir, fileName);
  if (!resolved.startsWith(gameDir + path.sep)) {
    return null;
  }
  return resolved;
}
