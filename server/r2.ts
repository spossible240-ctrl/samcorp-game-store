import crypto from 'node:crypto';

export interface R2ConfigStatus {
  provider: 'cloudflare-r2';
  connected: boolean;
  reachable?: boolean;
  httpStatus?: number;
  error?: string;
  diagnostics?: R2CredentialDiagnostics;
  bucketName: string | null;
  missingVars: string[];
}

export interface R2MultipartPart {
  partNumber: number;
  etag: string;
}

interface R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

export function getR2ConfigStatus(): R2ConfigStatus {
  const required: string[] = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ];
  const missingVars = required.filter((key) => !process.env[key]?.trim());
  return {
    provider: 'cloudflare-r2',
    connected: missingVars.length === 0,
    bucketName: process.env.R2_BUCKET_NAME?.trim() || null,
    missingVars,
  };
}

function getR2Credentials(): R2Credentials | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const bucketName = process.env.R2_BUCKET_NAME?.trim() || '';
  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }
  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function getSigningKey(secretAccessKey: string, dateStamp: string): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, 'auto');
  const kService = hmacSha256(kRegion, 's3');
  return hmacSha256(kService, 'aws4_request');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function buildCanonicalQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function signedR2Request(options: {
  method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE';
  objectKey?: string;
  query?: Record<string, string>;
  body?: Buffer | string;
  contentType?: string;
}): Promise<Response> {
  const creds = getR2Credentials();
  if (!creds) {
    throw new Error('Cloudflare R2 credentials are not configured on the server.');
  }

  const host = `${creds.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = options.objectKey
    ? `/${encodeRfc3986(creds.bucketName)}/${encodeS3Path(options.objectKey)}`
    : `/${encodeRfc3986(creds.bucketName)}`;
  const canonicalQuery = options.query ? buildCanonicalQuery(options.query) : '';
  const endpoint = `https://${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;

  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const payloadData = options.body ?? '';
  const payloadHash = sha256Hex(payloadData);

  const headerPairs: Array<[string, string]> = [];
  if (options.contentType) {
    headerPairs.push(['content-type', options.contentType]);
  }
  headerPairs.push(['host', host]);
  headerPairs.push(['x-amz-content-sha256', payloadHash]);
  headerPairs.push(['x-amz-date', amzDate]);
  headerPairs.sort(([a], [b]) => a.localeCompare(b));

  const canonicalHeaders = headerPairs.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = headerPairs.map(([k]) => k).join(';');

  const canonicalRequest = [
    options.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(creds.secretAccessKey, dateStamp);
  const signature = hmacSha256(signingKey, stringToSign).toString('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (options.contentType) {
    fetchHeaders['Content-Type'] = options.contentType;
  }

  let bodyInit: Uint8Array<ArrayBuffer> | string | undefined;
  if (Buffer.isBuffer(options.body)) {
    bodyInit = new Uint8Array(options.body);
  } else if (typeof options.body === 'string') {
    bodyInit = options.body;
  }

  return fetch(endpoint, {
    method: options.method,
    headers: fetchHeaders,
    body: bodyInit,
  });
}

function parseR2XmlError(bodyText: string): { code?: string; message?: string } {
  const codeMatch = bodyText.match(/<Code>([^<]+)<\/Code>/i);
  const msgMatch = bodyText.match(/<Message>([^<]+)<\/Message>/i);
  return {
    code: codeMatch?.[1]?.trim(),
    message: msgMatch?.[1]?.trim(),
  };
}

function formatR2HttpError(action: string, response: Response, errText: string): string {
  const parsed = parseR2XmlError(errText);
  const cfRay = response.headers.get('cf-ray');
  const raySuffix = cfRay ? ` [cf-ray: ${cfRay}]` : '';
  if (parsed.code || parsed.message) {
    const detail =
      parsed.code && parsed.message && parsed.code !== parsed.message
        ? `${parsed.code}: ${parsed.message}`
        : parsed.code || parsed.message || '';
    return `Cloudflare R2 ${action} failed (HTTP ${response.status}) — ${detail}${raySuffix}`;
  }
  return `Cloudflare R2 ${action} failed (HTTP ${response.status}): ${errText.slice(0, 180) || response.statusText}${raySuffix}`;
}

export async function checkR2BucketConnectivity(): Promise<{
  connected: boolean;
  reachable: boolean;
  httpStatus?: number;
  bucketName: string | null;
  error?: string;
}> {
  const status = getR2ConfigStatus();
  if (!status.connected) {
    return {
      connected: false,
      reachable: false,
      bucketName: status.bucketName,
      error: `Missing server environment variables: ${status.missingVars.join(', ')}`,
    };
  }

  try {
    const response = await signedR2Request({
      method: 'GET',
      query: { 'list-type': '2', 'max-keys': '1' },
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        connected: true,
        reachable: false,
        httpStatus: response.status,
        bucketName: status.bucketName,
        error: formatR2HttpError('bucket check', response, errText),
      };
    }
    return {
      connected: true,
      reachable: true,
      httpStatus: response.status,
      bucketName: status.bucketName,
    };
  } catch (err) {
    return {
      connected: true,
      reachable: false,
      bucketName: status.bucketName,
      error: err instanceof Error ? err.message : 'Unable to reach Cloudflare R2 endpoint.',
    };
  }
}

export async function getLiveR2ConfigStatus(): Promise<R2ConfigStatus> {
  const base = getR2ConfigStatus();
  const diagnostics = getSafeCredentialDiagnostics();
  if (!base.connected) {
    return {
      ...base,
      reachable: false,
      error: `Missing server environment variables: ${base.missingVars.join(', ')}`,
      diagnostics,
    };
  }

  const conn = await checkR2BucketConnectivity();
  return {
    ...base,
    reachable: conn.reachable,
    httpStatus: conn.httpStatus,
    error: conn.error,
    diagnostics,
  };
}

export async function verifyObjectExistsInR2(objectKey: string): Promise<void> {
  const headRes = await signedR2Request({
    method: 'HEAD',
    objectKey,
  });
  if (!headRes.ok) {
    const errText = await headRes.text().catch(() => '');
    throw new Error(formatR2HttpError('post-upload verification (HEAD)', headRes, errText));
  }
}

export async function uploadBuildToR2(
  objectKey: string,
  body: Buffer,
  contentType = 'application/octet-stream'
): Promise<{ etag: string | null }> {
  const response = await signedR2Request({
    method: 'PUT',
    objectKey,
    body,
    contentType,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(formatR2HttpError('upload', response, errText));
  }

  await verifyObjectExistsInR2(objectKey);

  return { etag: response.headers.get('etag') };
}

export async function initiateR2MultipartUpload(
  objectKey: string,
  contentType = 'application/octet-stream'
): Promise<{ uploadId: string }> {
  const response = await signedR2Request({
    method: 'POST',
    objectKey,
    query: { uploads: '' },
    contentType,
  });

  const xml = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(formatR2HttpError('multipart initialization', response, xml));
  }

  const match = xml.match(/<UploadId>([^<]+)<\/UploadId>/);
  if (!match || !match[1]) {
    throw new Error('Cloudflare R2 did not return a valid multipart UploadId.');
  }

  return { uploadId: match[1].trim() };
}

export async function uploadR2MultipartPart(
  objectKey: string,
  uploadId: string,
  partNumber: number,
  body: Buffer
): Promise<R2MultipartPart> {
  const response = await signedR2Request({
    method: 'PUT',
    objectKey,
    query: {
      partNumber: String(partNumber),
      uploadId,
    },
    body,
    contentType: 'application/octet-stream',
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(formatR2HttpError(`part ${partNumber} upload`, response, errText));
  }

  const etag = response.headers.get('etag')?.trim();
  if (!etag) {
    throw new Error(`Cloudflare R2 did not return an ETag for part ${partNumber}.`);
  }

  return { partNumber, etag };
}

export async function completeR2MultipartUpload(
  objectKey: string,
  uploadId: string,
  parts: R2MultipartPart[]
): Promise<void> {
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const partsXml = sorted
    .map(
      (p) =>
        `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`
    )
    .join('');
  const body = `<CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`;

  const response = await signedR2Request({
    method: 'POST',
    objectKey,
    query: { uploadId },
    body,
    contentType: 'application/xml',
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(formatR2HttpError('multipart completion', response, errText));
  }

  await verifyObjectExistsInR2(objectKey);
}

export async function abortR2MultipartUpload(
  objectKey: string,
  uploadId: string
): Promise<void> {
  const response = await signedR2Request({
    method: 'DELETE',
    objectKey,
    query: { uploadId },
  });

  if (!response.ok && response.status !== 404) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Cloudflare R2 multipart abort failed (${response.status}): ${errText.slice(0, 200) || response.statusText}`
    );
  }
}

export async function deleteBuildFromR2(objectKey: string): Promise<void> {
  const response = await signedR2Request({
    method: 'DELETE',
    objectKey,
  });

  if (!response.ok && response.status !== 404) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Cloudflare R2 delete failed (${response.status}): ${errText.slice(0, 200) || response.statusText}`
    );
  }
}

export async function getR2Object(
  objectKey: string
): Promise<{ body: Buffer; contentType: string } | null> {
  const response = await signedR2Request({
    method: 'GET',
    objectKey,
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(formatR2HttpError('read', response, errText));
  }
  const arr = await response.arrayBuffer();
  return {
    body: Buffer.from(arr),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  };
}

export function createR2PresignedDownloadUrl(
  objectKey: string,
  downloadFileName: string,
  expiresSeconds = 300,
  contentType?: string
): string {
  const creds = getR2Credentials();
  if (!creds) {
    throw new Error('Cloudflare R2 credentials are not configured on the server.');
  }

  const host = `${creds.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeRfc3986(creds.bucketName)}/${encodeS3Path(objectKey)}`;
  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  const safeDownloadName = pathSafeFileName(downloadFileName);
  const queryParams: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${creds.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
    'response-content-disposition': `attachment; filename="${safeDownloadName}"`,
  };
  if (contentType) {
    queryParams['response-content-type'] = contentType;
  }

  const canonicalQueryString = buildCanonicalQuery(queryParams);
  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigningKey(creds.secretAccessKey, dateStamp);
  const signature = hmacSha256(signingKey, stringToSign).toString('hex');

  return `https://${host}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

function pathSafeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'samcorp-build.bin';
}

export interface R2CredentialDiagnostics {
  accountIdLength: number;
  accountIdValidHex32: boolean;
  accountIdHasUrlOrDomain: boolean;
  accessKeyIdLength: number;
  accessKeyIdValidHex32: boolean;
  accessKeyIdMatchesAccountId: boolean;
  secretAccessKeyLength: number;
  secretAccessKeyValidHex64: boolean;
  secretMatchesAccessKeyId: boolean;
  secretMatchesAccountId: boolean;
  bucketNameValid: boolean;
  endpointHostPattern: string;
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

export function getSafeCredentialDiagnostics(): R2CredentialDiagnostics {
  const rawAccount = process.env.R2_ACCOUNT_ID ?? '';
  const rawAccessKey = process.env.R2_ACCESS_KEY_ID ?? '';
  const rawSecretKey = process.env.R2_SECRET_ACCESS_KEY ?? '';
  const rawBucket = process.env.R2_BUCKET_NAME ?? '';

  const accountId = rawAccount.trim();
  const accessKeyId = rawAccessKey.trim();
  const secretAccessKey = rawSecretKey.trim();
  const bucketName = rawBucket.trim();

  const hasQuotes = (val: string) =>
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"));
  const hasWhitespace = (val: string) => val !== val.trim() || /\s/.test(val.trim());

  const accountIdValidHex32 = /^[a-f0-9]{32}$/i.test(accountId);
  const accountIdHasUrlOrDomain =
    accountId.includes('http') || accountId.includes('r2.cloudflarestorage.com') || accountId.includes('/');

  return {
    accountIdLength: accountId.length,
    accountIdValidHex32,
    accountIdHasUrlOrDomain,
    accessKeyIdLength: accessKeyId.length,
    accessKeyIdValidHex32: /^[a-f0-9]{32}$/i.test(accessKeyId),
    accessKeyIdMatchesAccountId: Boolean(accessKeyId && accountId && accessKeyId === accountId),
    secretAccessKeyLength: secretAccessKey.length,
    secretAccessKeyValidHex64: /^[a-f0-9]{64}$/i.test(secretAccessKey),
    secretMatchesAccessKeyId: Boolean(secretAccessKey && accessKeyId && secretAccessKey === accessKeyId),
    secretMatchesAccountId: Boolean(secretAccessKey && accountId && secretAccessKey === accountId),
    bucketNameValid: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName),
    endpointHostPattern: accountIdHasUrlOrDomain
      ? '<malformed-account-id>.r2.cloudflarestorage.com'
      : `<${accountId.length}-char-id>.r2.cloudflarestorage.com`,
    hasSurroundingQuotesOrSpaces:
      hasQuotes(rawAccount) ||
      hasQuotes(rawAccessKey) ||
      hasQuotes(rawSecretKey) ||
      hasQuotes(rawBucket) ||
      hasWhitespace(rawAccount) ||
      hasWhitespace(rawAccessKey) ||
      hasWhitespace(rawSecretKey) ||
      hasWhitespace(rawBucket),
  };
}

export async function runR2RoundTripTest(): Promise<R2RoundTripReport> {
  const report: R2RoundTripReport = {
    timestamp: new Date().toISOString(),
    bucketName: getR2ConfigStatus().bucketName,
    allPassed: false,
    diagnostics: getSafeCredentialDiagnostics(),
    steps: {
      connect: { ok: false },
      upload: { ok: false },
      retrieve: { ok: false },
      delete: { ok: false },
    },
  };

  // 1. Connect / List Bucket
  const conn = await checkR2BucketConnectivity();
  report.bucketName = conn.bucketName;
  if (!conn.connected) {
    report.steps.connect = {
      ok: false,
      error: conn.error || 'Cloudflare R2 credentials are not configured.',
    };
    return report;
  }

  if (conn.reachable) {
    report.steps.connect = { ok: true };
  } else {
    report.steps.connect = {
      ok: false,
      error: conn.error || 'Cloudflare R2 bucket is not reachable.',
    };
  }

  // 2. Upload test file (attempted even if ListObjectsV2 failed, e.g. object-only tokens)
  const testKey = `_diagnostics/samcorp_r2_verify_${Date.now()}.txt`;
  const testContent = `SAMCORP-R2-VERIFY-${crypto.randomUUID()}`;
  let uploaded = false;

  try {
    const putResult = await uploadBuildToR2(
      testKey,
      Buffer.from(testContent, 'utf8'),
      'text/plain'
    );
    uploaded = true;
    report.steps.upload = {
      ok: true,
      objectKey: testKey,
      etag: putResult.etag,
    };
  } catch (err) {
    report.steps.upload = {
      ok: false,
      objectKey: testKey,
      error: err instanceof Error ? err.message : 'Test file upload failed.',
    };
    report.steps.retrieve = {
      ok: false,
      contentMatched: false,
      error: 'Skipped content verification because test upload failed.',
    };
    report.steps.delete = {
      ok: false,
      verifiedRemoved: false,
      error: 'Skipped deletion verification because test upload failed.',
    };
    return report;
  }

  // 3. Retrieve test file via presigned URL (tests both GET retrieval and SigV4 presigned links)
  try {
    const presignedUrl = createR2PresignedDownloadUrl(
      testKey,
      'samcorp_r2_verify.txt',
      120,
      'text/plain'
    );
    const getRes = await fetch(presignedUrl);
    if (!getRes.ok) {
      const errBody = await getRes.text().catch(() => '');
      report.steps.retrieve = {
        ok: false,
        status: getRes.status,
        contentMatched: false,
        error: `Presigned GET failed (HTTP ${getRes.status}): ${errBody.slice(0, 200) || getRes.statusText}`,
      };
    } else {
      const downloadedText = await getRes.text();
      const matched = downloadedText === testContent;
      report.steps.retrieve = {
        ok: matched,
        status: getRes.status,
        contentMatched: matched,
        ...(matched ? {} : { error: 'Retrieved content did not match uploaded test payload.' }),
      };
    }
  } catch (err) {
    report.steps.retrieve = {
      ok: false,
      contentMatched: false,
      error: err instanceof Error ? err.message : 'Failed to retrieve test file.',
    };
  }

  // 4. Delete test file and verify removal
  if (uploaded) {
    try {
      await deleteBuildFromR2(testKey);
      const verifyCheck = await signedR2Request({
        method: 'HEAD',
        objectKey: testKey,
      });
      const removed = verifyCheck.status === 404;
      report.steps.delete = {
        ok: removed || verifyCheck.status === 403,
        verifiedRemoved: removed,
        ...(removed
          ? {}
          : {
              error: `Object still returned HTTP ${verifyCheck.status} after DELETE.`,
            }),
      };
    } catch (err) {
      report.steps.delete = {
        ok: false,
        verifiedRemoved: false,
        error: err instanceof Error ? err.message : 'Failed to delete test file.',
      };
    }
  }

  report.allPassed =
    report.steps.connect.ok &&
    report.steps.upload.ok &&
    report.steps.retrieve.ok &&
    report.steps.delete.ok;

  return report;
}

