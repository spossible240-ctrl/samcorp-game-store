import type {
  AdminCustomerSummary,
  Announcement,
  CustomerUser,
  DownloadLog,
  EditionKey,
  GameProduct,
  LibraryItem,
  OrderRecord,
  PaymentCapabilitiesResponse,
  PaymentChannel,
  StoreChannel,
  SupportTicket,
  WishlistItem,
} from '../types';

export interface PortalData {
  library: LibraryItem[];
  wishlist: WishlistItem[];
  orders: OrderRecord[];
  downloads: DownloadLog[];
  supportTickets: SupportTicket[];
}

export interface AdminStatus {
  envPasscodeConfigured: boolean;
  claimed: boolean;
  authenticated: boolean;
  canRotatePasscode?: boolean;
  passcodeSource?:
    | 'cloudflare-secret-api'
    | 'dotenv'
    | 'host-env'
    | 'database'
    | 'unconfigured';
}

export interface ChangeAdminPasscodeResult {
  ok: boolean;
  token: string;
  storageTarget:
    | 'cloudflare-worker-secret'
    | 'dotenv'
    | 'memory-only'
    | 'database'
    | 'd1-database';
  persistent: boolean;
  requiresHostSecretSync: boolean;
  cloudflareSecretUpdated?: boolean;
  message: string;
}

export interface CloudflareManagementReport {
  timestamp: string;
  allPassed: boolean;
  envVars: {
    apiTokenPresent: boolean;
    apiTokenLength: number;
    accountIdPresent: boolean;
    accountIdValidHex32: boolean;
    accountIdMatchesR2AccountId: boolean;
    workerNamePresent: boolean;
    workerName: string;
    workerNameMatchesWranglerToml: boolean;
    missingVars: string[];
  };
  checks: {
    tokenVerify: { ok: boolean; status?: number; tokenStatus?: string; error?: string };
    accountAccess: { ok: boolean; status?: number; accountName?: string; error?: string };
    workerAccess: { ok: boolean; status?: number; error?: string };
    workerSecretsRead: {
      ok: boolean;
      status?: number;
      adminPasscodePresent?: boolean;
      error?: string;
    };
  };
}

export interface R2ConfigStatus {
  provider: 'cloudflare-r2';
  connected: boolean;
  bucketName: string | null;
  missingVars: string[];
}

export interface AdminOverview {
  games: GameProduct[];
  announcements: Announcement[];
  orders: OrderRecord[];
  customers: AdminCustomerSummary[];
  downloads: DownloadLog[];
  supportTickets: SupportTicket[];
  storageStatus: R2ConfigStatus;
}

export interface HealthStatus {
  ok: boolean;
  store: string;
  company?: string;
  merchantCountry?: string;
  supportEmail?: string | null;
  paystackConfigured: boolean;
  paystackMode?: 'test' | 'live' | 'unconfigured';
  paypalConfigured?: boolean;
  paypalMode?: 'sandbox' | 'live' | 'unconfigured';
  r2Configured?: boolean;
  mode: string;
}

export function formatOrderMethodLabel(
  order: Pick<OrderRecord, 'channel' | 'mpesaPhone' | 'settlementCurrency' | 'settlementAmount'>
): string {
  switch (order.channel) {
    case 'mpesa':
      return order.mpesaPhone ? `Mobile Money (${order.mpesaPhone})` : 'Mobile Money';
    case 'card':
      return 'Visa / Mastercard';
    case 'paypal':
      return order.settlementCurrency === 'USD' && order.settlementAmount
        ? `PayPal ($${order.settlementAmount} USD)`
        : 'PayPal Checkout';
    case 'google_pay':
      return 'Google Pay';
    case 'apple_pay':
      return 'Apple Pay';
  }
}

export interface R2VerifyResult {
  connected: boolean;
  reachable: boolean;
  bucketName: string | null;
  error?: string;
}

export interface R2CredentialDiagnostics {
  accountIdLength: number;
  accountIdValidHex32: boolean;
  accountIdHasUrlOrDomain: boolean;
  accessKeyIdLength: number;
  accessKeyIdValidHex32: boolean;
  accessKeyIdMatchesAccountId?: boolean;
  secretAccessKeyLength: number;
  secretAccessKeyValidHex64: boolean;
  secretMatchesAccessKeyId?: boolean;
  secretMatchesAccountId?: boolean;
  bucketNameValid?: boolean;
  endpointHostPattern?: string;
  hasSurroundingQuotesOrSpaces: boolean;
}

export interface R2RoundTripReport {
  timestamp: string;
  bucketName: string | null;
  allPassed: boolean;
  diagnostics?: R2CredentialDiagnostics;
  steps: {
    connect: { ok: boolean; error?: string };
    upload: { ok: boolean; objectKey?: string; etag?: string | null; error?: string };
    retrieve: { ok: boolean; status?: number; contentMatched?: boolean; error?: string };
    delete: { ok: boolean; verifiedRemoved?: boolean; error?: string };
  };
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  let parseFailed = false;

  if (rawText.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      } else {
        parseFailed = true;
      }
    } catch {
      parseFailed = true;
    }
  } else if (res.ok && res.status !== 204) {
    parseFailed = true;
  }

  if (parseFailed) {
    const looksLikeHtml =
      contentType.toLowerCase().includes('text/html') ||
      /<(?:!doctype|html|head|body)\b/i.test(rawText.slice(0, 512));

    let diagnosticMessage: string;
    if (res.redirected) {
      let targetPath = res.url;
      try {
        targetPath = new URL(res.url).pathname;
      } catch {
        // Keep raw URL fallback
      }
      diagnosticMessage = `API request ${path} was redirected (HTTP ${res.status} -> ${targetPath}) and returned ${contentType || 'non-JSON'} instead of JSON. Ensure your hosting proxy or Worker routes /api/* directly to the backend.`;
    } else if (looksLikeHtml) {
      diagnosticMessage = `API endpoint ${path} returned HTML (HTTP ${res.status}, ${contentType || 'text/html'}) instead of JSON. The static SPA fallback served index.html rather than the backend API or Cloudflare Worker (ensure wrangler >= 4.20.0 with run_worker_first = ["/api/*"] is deployed).`;
    } else if (rawText.trim().length === 0) {
      diagnosticMessage = `Server returned an empty response for ${path} (HTTP ${res.status}) instead of JSON.`;
    } else {
      diagnosticMessage = `Server returned an unexpected non-JSON response for ${path} (HTTP ${res.status}, Content-Type: ${contentType || 'unknown'}).`;
    }

    const err = new Error(diagnosticMessage) as Error & {
      status?: number;
      contentType?: string;
      redirected?: boolean;
    };
    err.status = res.status;
    err.contentType = contentType;
    err.redirected = res.redirected;
    throw err;
  }

  if (!res.ok) {
    const errMsg =
      typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number; payload?: unknown };
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export const api = {
  getHealth: () => apiRequest<HealthStatus>('/api/health'),

  getPaymentCapabilities: () =>
    apiRequest<PaymentCapabilitiesResponse>('/api/payments/capabilities'),

  getCatalog: () => apiRequest<{ games: GameProduct[] }>('/api/catalog'),

  getAnnouncements: () => apiRequest<{ announcements: Announcement[] }>('/api/announcements'),

  register: (payload: {
    fullName: string;
    email: string;
    password: string;
    phoneNumber?: string;
  }) =>
    apiRequest<{ token: string; user: CustomerUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    apiRequest<{ token: string; user: CustomerUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPortal: (token: string) => apiRequest<PortalData>('/api/customer/portal', {}, token),

  toggleWishlist: (token: string, gameId: string) =>
    apiRequest<{ wishlisted: boolean; wishlist: WishlistItem[] }>(
      '/api/customer/wishlist/toggle',
      {
        method: 'POST',
        body: JSON.stringify({ gameId }),
      },
      token
    ),

  removeFromWishlist: (token: string, gameId: string) =>
    apiRequest<{ wishlist: WishlistItem[] }>(
      `/api/customer/wishlist/${encodeURIComponent(gameId)}`,
      {
        method: 'DELETE',
      },
      token
    ),

  syncLibraryVersion: (token: string, gameId: string, editionId: EditionKey) =>
    apiRequest<{ item: LibraryItem }>(
      '/api/customer/library/sync-version',
      {
        method: 'POST',
        body: JSON.stringify({ gameId, editionId }),
      },
      token
    ),

  submitSupportTicket: (
    payload: {
      name: string;
      email: string;
      subject: string;
      gameTitle: string;
      message: string;
    },
    token?: string | null
  ) =>
    apiRequest<{ ticket: SupportTicket }>(
      '/api/support/tickets',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    ),

  initializePaystack: (
    token: string,
    payload: {
      gameId: string;
      editionId: EditionKey;
      channel: Exclude<PaymentChannel, 'paypal'>;
      mpesaPhone?: string;
      idempotencyKey?: string;
    }
  ) =>
    apiRequest<{
      configured: boolean;
      reused?: boolean;
      authorizationUrl?: string;
      reference: string;
      order: OrderRecord;
    }>(
      '/api/payments/paystack/initialize',
      {
        method: 'POST',
        headers: payload.idempotencyKey
          ? { 'Idempotency-Key': payload.idempotencyKey }
          : undefined,
        body: JSON.stringify(payload),
      },
      token
    ),

  verifyPaystack: (token: string, reference: string) =>
    apiRequest<{ verified: boolean; order: OrderRecord }>(
      `/api/payments/paystack/verify/${encodeURIComponent(reference)}`,
      {},
      token
    ),

  initializePayPal: (
    token: string,
    payload: {
      gameId: string;
      editionId: EditionKey;
      idempotencyKey?: string;
    }
  ) =>
    apiRequest<{
      configured: boolean;
      reused?: boolean;
      reference: string;
      paypalOrderId: string;
      approvalUrl: string;
      settlementCurrency: 'USD';
      settlementAmount: string;
      order: OrderRecord;
    }>(
      '/api/payments/paypal/initialize',
      {
        method: 'POST',
        headers: payload.idempotencyKey
          ? { 'Idempotency-Key': payload.idempotencyKey }
          : undefined,
        body: JSON.stringify(payload),
      },
      token
    ),

  capturePayPal: (token: string, reference: string) =>
    apiRequest<{ verified: boolean; order: OrderRecord }>(
      '/api/payments/paypal/capture',
      {
        method: 'POST',
        body: JSON.stringify({ reference }),
      },
      token
    ),

  verifyPayPal: (token: string, reference: string) =>
    apiRequest<{ verified: boolean; order: OrderRecord }>(
      `/api/payments/paypal/verify/${encodeURIComponent(reference)}`,
      {},
      token
    ),

  requestDownloadToken: (
    payload: { gameId: string; editionId: EditionKey },
    token?: string | null
  ) =>
    apiRequest<{
      downloadUrl: string;
      expiresInSeconds: number;
      version: string;
      hasUploadedBuild: boolean;
      isDemoBuild: boolean;
    }>(
      '/api/downloads/request-token',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    ),

  getAdminStatus: (adminToken?: string | null) =>
    apiRequest<AdminStatus>('/api/admin/status', {}, adminToken),

  claimAdmin: (passcode: string) =>
    apiRequest<{ token: string }>('/api/admin/claim', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  loginAdmin: (passcode: string) =>
    apiRequest<{ token: string }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  changeAdminPasscode: (
    adminToken: string,
    payload: { currentPasscode: string; newPasscode: string }
  ) =>
    apiRequest<ChangeAdminPasscodeResult>(
      '/api/admin/passcode',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      adminToken
    ),

  verifyCloudflareManagement: (adminToken: string) =>
    apiRequest<CloudflareManagementReport>('/api/admin/cloudflare/verify', {}, adminToken),

  getAdminOverview: (adminToken: string) =>
    apiRequest<AdminOverview>('/api/admin/overview', {}, adminToken),

  createGame: (
    adminToken: string,
    payload: {
      storeChannel?: StoreChannel;
      title: string;
      subtitle: string;
      developer: string;
      category: string;
      shortDescription: string;
      fullDescription: string;
      windowsFullPrice: number;
      coverImage?: string;
      videoUrl?: string;
      features?: string[];
    }
  ) =>
    apiRequest<{ game: GameProduct }>(
      '/api/admin/games',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      adminToken
    ),

  updateGame: (adminToken: string, gameId: string, payload: Record<string, unknown>) =>
    apiRequest<{ game: GameProduct }>(
      `/api/admin/games/${encodeURIComponent(gameId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
      adminToken
    ),

  deleteGame: (adminToken: string, gameId: string) =>
    apiRequest<{ deletedId: string }>(
      `/api/admin/games/${encodeURIComponent(gameId)}`,
      {
        method: 'DELETE',
      },
      adminToken
    ),

  uploadItemImage: (
    adminToken: string,
    gameId: string,
    file: File,
    role: 'cover' | 'screenshot'
  ) =>
    apiRequest<{ imageUrl: string; role: 'cover' | 'screenshot'; game: GameProduct }>(
      `/api/admin/games/${encodeURIComponent(gameId)}/images`,
      {
        method: 'POST',
        headers: {
          'Content-Type': file.type && file.type.startsWith('image/') ? file.type : 'application/octet-stream',
          'x-image-role': role,
        },
        body: file,
      },
      adminToken
    ),

  deleteItemImage: (
    adminToken: string,
    gameId: string,
    target: 'cover' | 'screenshot',
    imageUrl?: string
  ) =>
    apiRequest<{ game: GameProduct; removedUrl: string | null }>(
      `/api/admin/games/${encodeURIComponent(gameId)}/images`,
      {
        method: 'DELETE',
        body: JSON.stringify({ target, imageUrl }),
      },
      adminToken
    ),

  verifyR2Connection: (adminToken: string) =>
    apiRequest<R2VerifyResult>('/api/admin/r2/verify', {}, adminToken),

  runR2SelfTest: (adminToken: string) =>
    apiRequest<R2RoundTripReport>(
      '/api/admin/r2/self-test',
      { method: 'POST' },
      adminToken
    ),

  uploadEditionBuild: async (
    adminToken: string,
    gameId: string,
    editionId: EditionKey,
    params: {
      file: File;
      version: string;
      releaseDate: string;
      releaseNotes: string;
      availability: 'available' | 'coming-soon';
      priceKsh: number;
      signal?: AbortSignal;
      onProgress?: (percent: number, loadedBytes: number, totalBytes: number) => void;
    }
  ): Promise<{ edition: unknown; storageStatus?: R2ConfigStatus }> => {
    const basePath = `/api/admin/games/${encodeURIComponent(gameId)}/editions/${encodeURIComponent(editionId)}`;
    const SINGLE_UPLOAD_THRESHOLD = 10 * 1024 * 1024; // 10 MB

    if (params.signal?.aborted) {
      throw new Error('Build upload cancelled.');
    }

    if (params.file.size <= SINGLE_UPLOAD_THRESHOLD) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const totalBytes = params.file.size;
        const onAbortSignal = () => {
          xhr.abort();
        };

        if (params.signal) {
          params.signal.addEventListener('abort', onAbortSignal, { once: true });
        }

        const cleanupSignal = () => {
          if (params.signal) {
            params.signal.removeEventListener('abort', onAbortSignal);
          }
        };

        xhr.open('POST', `${basePath}/upload`, true);
        xhr.setRequestHeader('Authorization', `Bearer ${adminToken}`);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.setRequestHeader('x-file-name', encodeURIComponent(params.file.name));
        xhr.setRequestHeader('x-build-version', encodeURIComponent(params.version));
        xhr.setRequestHeader('x-release-date', encodeURIComponent(params.releaseDate));
        xhr.setRequestHeader('x-release-notes', encodeURIComponent(params.releaseNotes));
        xhr.setRequestHeader('x-availability', encodeURIComponent(params.availability));
        xhr.setRequestHeader('x-price-ksh', String(Math.max(0, Math.round(params.priceKsh))));

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0 && params.onProgress) {
            const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
            params.onProgress(pct, Math.min(totalBytes, event.loaded), totalBytes);
          }
        };

        xhr.onload = () => {
          cleanupSignal();
          let data: { error?: string; edition?: unknown; storageStatus?: R2ConfigStatus } = {};
          try {
            data = JSON.parse(xhr.responseText || '{}');
          } catch {
            data = {};
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            if (params.onProgress) params.onProgress(100, totalBytes, totalBytes);
            resolve({ edition: data.edition, storageStatus: data.storageStatus });
          } else {
            const errMsg =
              typeof data.error === 'string'
                ? data.error
                : `Build upload failed (${xhr.status})`;
            const err = new Error(errMsg) as Error & { status?: number; payload?: unknown };
            err.status = xhr.status;
            err.payload = data;
            reject(err);
          }
        };

        xhr.onerror = () => {
          cleanupSignal();
          reject(new Error('Network error while uploading build file to server.'));
        };
        xhr.onabort = () => {
          cleanupSignal();
          reject(new Error('Build upload cancelled.'));
        };
        xhr.send(params.file);
      });
    }

    // Multipart chunked upload (10 MB parts) for large Windows ZIP / Android APK builds
    const init = await apiRequest<{
      uploadId: string;
      r2ObjectKey: string;
      cleanFileName: string;
      partSizeBytes: number;
    }>(
      `${basePath}/upload/init`,
      {
        method: 'POST',
        body: JSON.stringify({
          fileName: params.file.name,
          fileSizeBytes: params.file.size,
        }),
      },
      adminToken
    );

    const partSize = init.partSizeBytes || 10 * 1024 * 1024;
    const totalBytes = params.file.size;
    const parts: Array<{ partNumber: number; etag: string }> = [];

    try {
      let offset = 0;
      let partNumber = 1;

      while (offset < totalBytes) {
        if (params.signal?.aborted) {
          throw new Error('Build upload cancelled.');
        }

        const end = Math.min(totalBytes, offset + partSize);
        const chunk = params.file.slice(offset, end);
        const uploadedBeforeChunk = offset;

        const uploadedPart = await new Promise<{ partNumber: number; etag: string }>(
          (resolve, reject) => {
            const xhr = new XMLHttpRequest();
            const onAbortSignal = () => {
              xhr.abort();
            };

            if (params.signal) {
              params.signal.addEventListener('abort', onAbortSignal, { once: true });
            }

            const cleanupSignal = () => {
              if (params.signal) {
                params.signal.removeEventListener('abort', onAbortSignal);
              }
            };

            xhr.open('PUT', `${basePath}/upload/part`, true);
            xhr.setRequestHeader('Authorization', `Bearer ${adminToken}`);
            xhr.setRequestHeader('Content-Type', 'application/octet-stream');
            xhr.setRequestHeader('x-upload-id', encodeURIComponent(init.uploadId));
            xhr.setRequestHeader('x-object-key', encodeURIComponent(init.r2ObjectKey));
            xhr.setRequestHeader('x-part-number', String(partNumber));

            xhr.upload.onprogress = (event) => {
              if (event.lengthComputable && params.onProgress) {
                const loaded = Math.min(totalBytes, uploadedBeforeChunk + event.loaded);
                const pct = Math.min(99, Math.round((loaded / totalBytes) * 100));
                params.onProgress(pct, loaded, totalBytes);
              }
            };

            xhr.onload = () => {
              cleanupSignal();
              let data: { error?: string; partNumber?: number; etag?: string } = {};
              try {
                data = JSON.parse(xhr.responseText || '{}');
              } catch {
                data = {};
              }
              if (xhr.status >= 200 && xhr.status < 300 && data.etag && data.partNumber) {
                resolve({ partNumber: data.partNumber, etag: data.etag });
              } else {
                reject(
                  new Error(
                    typeof data.error === 'string'
                      ? data.error
                      : `Part ${partNumber} upload failed (${xhr.status})`
                  )
                );
              }
            };

            xhr.onerror = () => {
              cleanupSignal();
              reject(new Error(`Network error uploading part ${partNumber}.`));
            };
            xhr.onabort = () => {
              cleanupSignal();
              reject(new Error('Build upload cancelled.'));
            };
            xhr.send(chunk);
          }
        );

        parts.push(uploadedPart);
        offset = end;
        partNumber += 1;
      }

      if (params.signal?.aborted) {
        throw new Error('Build upload cancelled.');
      }

      const completed = await apiRequest<{ edition: unknown; storageStatus?: R2ConfigStatus }>(
        `${basePath}/upload/complete`,
        {
          method: 'POST',
          body: JSON.stringify({
            uploadId: init.uploadId,
            r2ObjectKey: init.r2ObjectKey,
            fileName: init.cleanFileName,
            fileSizeBytes: totalBytes,
            parts,
            version: params.version,
            releaseDate: params.releaseDate,
            releaseNotes: params.releaseNotes,
            availability: params.availability,
            priceKsh: Math.max(0, Math.round(params.priceKsh)),
          }),
        },
        adminToken
      );

      if (params.onProgress) params.onProgress(100, totalBytes, totalBytes);
      return completed;
    } catch (err) {
      await apiRequest(
        `${basePath}/upload/abort`,
        {
          method: 'POST',
          body: JSON.stringify({
            uploadId: init.uploadId,
            r2ObjectKey: init.r2ObjectKey,
          }),
        },
        adminToken
      ).catch(() => {});
      throw err;
    }
  },

  deleteEditionBuild: (adminToken: string, gameId: string, editionId: EditionKey) =>
    apiRequest<{ edition: unknown; storageStatus?: R2ConfigStatus }>(
      `/api/admin/games/${encodeURIComponent(gameId)}/editions/${encodeURIComponent(editionId)}/build`,
      {
        method: 'DELETE',
      },
      adminToken
    ),

  createAnnouncement: (
    adminToken: string,
    payload: {
      title: string;
      category: Announcement['category'];
      body: string;
      pinned: boolean;
    }
  ) =>
    apiRequest<{ announcement: Announcement }>(
      '/api/admin/announcements',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      adminToken
    ),

  deleteAnnouncement: (adminToken: string, id: string) =>
    apiRequest<{ deletedId: string }>(
      `/api/admin/announcements/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
      adminToken
    ),

  updateTicketStatus: (
    adminToken: string,
    id: string,
    status: 'open' | 'in-review' | 'resolved'
  ) =>
    apiRequest<{ ticket: SupportTicket }>(
      `/api/admin/support/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      },
      adminToken
    ),
};
