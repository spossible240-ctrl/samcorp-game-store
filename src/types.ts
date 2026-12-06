export type StoreChannel = 'games' | 'apps';

export type GameCategory = 'Racing' | 'Action' | 'Tactical' | 'Simulation';

export type AppCategory =
  | 'Productivity'
  | 'Utilities'
  | 'Developer Tools'
  | 'Media & Audio'
  | 'System Security';

export type CatalogCategory = GameCategory | AppCategory;

export type EditionKey =
  | 'windows-lite'
  | 'windows-full'
  | 'android-lite'
  | 'android-full';

export type EditionAvailability = 'available' | 'coming-soon';

export interface GameEdition {
  id: EditionKey;
  label: string;
  platform: 'Windows' | 'Android';
  tier: 'Lite' | 'Full';
  priceKsh: number; // 0 = FREE DEMO
  version: string;
  releaseDate: string;
  releaseNotes: string;
  availability: EditionAvailability;
  fileSizeLabel: string;
  fileSizeBytes: number | null;
  fileName: string | null; // Private storage filename (never exposed publicly)
  storageProvider: 'cloudflare-r2' | 'none';
  r2ObjectKey: string | null; // Private R2 object key (never exposed publicly)
  hasUploadedBuild: boolean;
  isDemoBuild: boolean;
  checksumSha256: string | null;
  updatedAt: string;
}

export interface GameUpdateNote {
  id: string;
  version: string;
  date: string;
  summary: string;
  changes: string[];
}

export interface GameProduct {
  id: string;
  slug: string;
  storeChannel?: StoreChannel;
  title: string;
  subtitle: string;
  developer: string;
  publisher: string;
  category: CatalogCategory;
  releaseDate: string;
  featured: boolean;
  isLatest: boolean;
  isDemoData: boolean;
  shortDescription: string;
  fullDescription: string;
  coverImage: string;
  heroImage: string;
  screenshots: string[];
  videoUrl: string | null;
  features: string[];
  systemRequirements: {
    windows: {
      os: string;
      processor: string;
      memory: string;
      graphics: string;
      storage: string;
    };
    android: {
      os: string;
      processor: string;
      memory: string;
      storage: string;
    };
  };
  editions: GameEdition[];
  updateHistory: GameUpdateNote[];
}

export interface Announcement {
  id: string;
  title: string;
  category: 'Release' | 'Platform' | 'Update' | 'Security';
  publishedAt: string;
  body: string;
  pinned: boolean;
}

export interface CustomerUser {
  id: string;
  fullName: string;
  email: string;
  phoneNumber?: string;
  createdAt: string;
}

export type PaymentChannel = 'mpesa' | 'card' | 'paypal' | 'google_pay' | 'apple_pay';

export type PaymentProcessor = 'paystack' | 'paypal';

export type OrderStatus = 'pending' | 'paid' | 'failed' | 'unconfigured';

export interface PaymentMethodCapability {
  id: PaymentChannel;
  label: string;
  subtitle: string;
  processor: PaymentProcessor;
  enabled: boolean;
  mode: 'test' | 'live' | 'unconfigured';
  requiresMerchantApproval: boolean;
  supportedCurrencies: string[];
  chargeCurrency: string;
  feeSummary: string;
  browserRequirement: 'any' | 'payment-request-https' | 'apple-pay';
  reason: string;
  missingEnvVars: string[];
}

export interface PaymentCapabilitiesResponse {
  merchantCountry: 'KE';
  storeCurrency: 'KES';
  paypalKesPerUsd: number;
  paystackConfigured: boolean;
  paystackMode: 'test' | 'live' | 'unconfigured';
  paypalConfigured: boolean;
  paypalMode: 'sandbox' | 'live' | 'unconfigured';
  methods: PaymentMethodCapability[];
  missingEnvVars: string[];
  applePayDomains: string[];
}

export interface OrderRecord {
  id: string;
  reference: string;
  userId: string;
  customerEmail: string;
  customerName: string;
  gameId: string;
  gameTitle: string;
  editionId: EditionKey;
  editionLabel: string;
  amountKsh: number;
  currency: 'KES';
  channel: PaymentChannel;
  processor?: PaymentProcessor;
  processorOrderId?: string;
  processorTransactionId?: string;
  settlementCurrency?: 'KES' | 'USD';
  settlementAmount?: string;
  authorizationUrl?: string;
  idempotencyKey?: string;
  mpesaPhone?: string;
  status: OrderStatus;
  paystackStatusText: string;
  createdAt: string;
  paidAt: string | null;
}

export interface LibraryItem {
  id: string;
  userId: string;
  gameId: string;
  editionId: EditionKey;
  orderId: string | null;
  grantedAt: string;
  installedVersion: string;
}

export interface WishlistItem {
  id: string;
  userId: string;
  gameId: string;
  addedAt: string;
}

export interface DownloadLog {
  id: string;
  userId: string | null;
  customerEmail: string | null;
  gameId: string;
  gameTitle: string;
  editionId: EditionKey;
  editionLabel: string;
  platform: 'Windows' | 'Android';
  version: string;
  isDemo: boolean;
  downloadedAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string | null;
  name: string;
  email: string;
  subject: string;
  gameTitle: string;
  message: string;
  status: 'open' | 'in-review' | 'resolved';
  createdAt: string;
}

export interface AdminCustomerSummary {
  id: string;
  fullName: string;
  email: string;
  phoneNumber?: string;
  createdAt: string;
  ownedCount: number;
  totalSpentKsh: number;
}
