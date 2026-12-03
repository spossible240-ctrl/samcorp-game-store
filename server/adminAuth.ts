import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword, verifyPassword } from './crypto.ts';
import { readDb, writeDb } from './store.ts';

export type AdminPasscodeSource =
  | 'cloudflare-secret-api'
  | 'dotenv'
  | 'host-env'
  | 'database'
  | 'unconfigured';

export interface RotatePasscodeResult {
  ok: true;
  storageTarget: 'cloudflare-worker-secret' | 'dotenv' | 'memory-only' | 'database';
  persistent: boolean;
  requiresHostSecretSync: boolean;
  cloudflareSecretUpdated: boolean;
  message: string;
}

export class AdminPasscodeError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function verifyEnvPasscode(candidate: string, configured: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

function getEnvFilePath(): string {
  return path.resolve(process.cwd(), '.env');
}

function getCloudflareApiCredentials(): {
  apiToken: string;
  accountId: string;
  workerName: string;
} | null {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';
  const rawAccountId =
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || process.env.R2_ACCOUNT_ID?.trim() || '';
  const accountId = /^[a-f0-9]{32}$/i.test(rawAccountId) ? rawAccountId : '';
  const workerName = process.env.CLOUDFLARE_WORKER_NAME?.trim() || 'samcorp-game-store';
  if (!apiToken || !accountId) return null;
  return { apiToken, accountId, workerName };
}

export function getLocalAdminPasscodeMeta(): {
  passcodeSource: AdminPasscodeSource;
  canRotatePasscode: boolean;
} {
  const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const cfCreds = getCloudflareApiCredentials();
  const db = readDb();

  if (cfCreds) {
    return { passcodeSource: 'cloudflare-secret-api', canRotatePasscode: true };
  }
  if (envConfigured) {
    return {
      passcodeSource: fs.existsSync(getEnvFilePath()) ? 'dotenv' : 'host-env',
      canRotatePasscode: true,
    };
  }
  if (db.adminCredential) {
    return { passcodeSource: 'database', canRotatePasscode: true };
  }
  return { passcodeSource: 'unconfigured', canRotatePasscode: false };
}

function escapeDotenvValue(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$');
  return `"${escaped}"`;
}

function updateDotenvAdminPasscode(newPasscode: string): boolean {
  const envPath = getEnvFilePath();
  if (!fs.existsSync(envPath)) return false;

  const existing = fs.readFileSync(envPath, 'utf8');
  const lines = existing.split(/\r?\n/);
  const assignment = `ADMIN_PASSCODE=${escapeDotenvValue(newPasscode)}`;
  let replaced = false;

  const nextLines = lines.map((line) => {
    if (/^\s*ADMIN_PASSCODE\s*=/.test(line)) {
      replaced = true;
      return assignment;
    }
    return line;
  });

  if (!replaced) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== '') {
      nextLines.push(assignment);
    } else if (nextLines.length > 0) {
      nextLines[nextLines.length - 1] = assignment;
      nextLines.push('');
    } else {
      nextLines.push(assignment, '');
    }
  }

  const tmpPath = `${envPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, nextLines.join('\n'), 'utf8');
  fs.renameSync(tmpPath, envPath);
  return true;
}

async function putCloudflareWorkerSecret(params: {
  apiToken: string;
  accountId: string;
  workerName: string;
  secretName: string;
  secretValue: string;
}): Promise<void> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    params.accountId
  )}/workers/scripts/${encodeURIComponent(params.workerName)}/secrets`;

  const res = await fetch(endpoint, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${params.apiToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: params.secretName,
      text: params.secretValue,
      type: 'secret_text',
    }),
  });

  const rawText = await res.text();
  let payload: {
    success?: boolean;
    errors?: Array<{ message?: string; code?: number }>;
  } = {};
  let nonJson = false;
  if (rawText.trim().length > 0) {
    try {
      payload = JSON.parse(rawText) as typeof payload;
    } catch {
      nonJson = true;
    }
  }

  if (!res.ok || !payload.success || nonJson) {
    const contentType = res.headers.get('content-type') || 'unknown';
    const cfMsg =
      payload.errors?.[0]?.message ||
      (nonJson
        ? `Cloudflare API returned non-JSON response (HTTP ${res.status}, ${contentType})`
        : `Cloudflare API returned HTTP ${res.status}`);
    throw new AdminPasscodeError(
      502,
      `Failed to update Cloudflare Worker secret ADMIN_PASSCODE: ${cfMsg}`
    );
  }
}

export async function rotateLocalAdminPasscode(params: {
  currentPasscode: string;
  newPasscode: string;
}): Promise<RotatePasscodeResult> {
  const currentPasscode = String(params.currentPasscode || '');
  const newPasscode = String(params.newPasscode || '');

  if (!currentPasscode) {
    throw new AdminPasscodeError(400, 'Current admin passcode is required.');
  }
  if (newPasscode.length < 8 || newPasscode.length > 128) {
    throw new AdminPasscodeError(400, 'New admin passcode must be between 8 and 128 characters.');
  }
  if (/[\r\n\0]/.test(newPasscode)) {
    throw new AdminPasscodeError(400, 'Admin passcode cannot contain line breaks or control characters.');
  }
  if (currentPasscode === newPasscode) {
    throw new AdminPasscodeError(400, 'New admin passcode must be different from your current passcode.');
  }

  const db = readDb();
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();

  if (envPasscode) {
    if (!verifyEnvPasscode(currentPasscode, envPasscode)) {
      throw new AdminPasscodeError(401, 'Current admin passcode is incorrect.');
    }
  } else if (db.adminCredential) {
    if (!verifyPassword(currentPasscode, db.adminCredential.passwordHash)) {
      throw new AdminPasscodeError(401, 'Current admin passcode is incorrect.');
    }
  } else {
    throw new AdminPasscodeError(409, 'No admin passcode is configured yet.');
  }

  let cloudflareSecretUpdated = false;
  const cfCreds = getCloudflareApiCredentials();
  if (cfCreds) {
    await putCloudflareWorkerSecret({
      ...cfCreds,
      secretName: 'ADMIN_PASSCODE',
      secretValue: newPasscode,
    });
    cloudflareSecretUpdated = true;
  }

  if (envPasscode) {
    process.env.ADMIN_PASSCODE = newPasscode;
    const wroteDotenv = updateDotenvAdminPasscode(newPasscode);

    if (wroteDotenv) {
      return {
        ok: true,
        storageTarget: 'dotenv',
        persistent: true,
        requiresHostSecretSync: false,
        cloudflareSecretUpdated,
        message: cloudflareSecretUpdated
          ? 'Admin passcode updated in .env, active server memory, and Cloudflare Worker secret ADMIN_PASSCODE.'
          : 'Admin passcode updated in .env and active server memory.',
      };
    }

    return {
      ok: true,
      storageTarget: 'memory-only',
      persistent: false,
      requiresHostSecretSync: true,
      cloudflareSecretUpdated,
      message: cloudflareSecretUpdated
        ? 'Cloudflare Worker secret ADMIN_PASSCODE updated and active server passcode rotated in memory. Also update ADMIN_PASSCODE in your AI Studio Secrets panel so local restarts match.'
        : 'Active server passcode updated in memory for this session. Because your host injects ADMIN_PASSCODE externally (no local .env file), also update ADMIN_PASSCODE in your AI Studio Secrets / Cloudflare Worker Secrets so it persists across restarts.',
    };
  }

  db.adminCredential = {
    passwordHash: hashPassword(newPasscode),
    claimedAt: new Date().toISOString(),
  };
  writeDb(db);

  return {
    ok: true,
    storageTarget: 'database',
    persistent: true,
    requiresHostSecretSync: false,
    cloudflareSecretUpdated,
    message: cloudflareSecretUpdated
      ? 'Admin passcode updated in server store and Cloudflare Worker secret ADMIN_PASSCODE.'
      : 'Admin passcode updated securely in server store.',
  };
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
    workerSecretsRead: { ok: boolean; status?: number; adminPasscodePresent?: boolean; error?: string };
  };
}

export async function verifyCloudflareManagementIntegration(): Promise<CloudflareManagementReport> {
  const rawToken = process.env.CLOUDFLARE_API_TOKEN || '';
  const apiToken = rawToken.trim();
  const rawAccountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
  const cfAccountId = rawAccountId.trim();
  const r2AccountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const rawWorkerName = process.env.CLOUDFLARE_WORKER_NAME || '';
  const workerName = rawWorkerName.trim() || 'samcorp-game-store';

  const missingVars: string[] = [];
  if (!apiToken) missingVars.push('CLOUDFLARE_API_TOKEN');
  if (!cfAccountId) missingVars.push('CLOUDFLARE_ACCOUNT_ID');
  if (!rawWorkerName.trim()) missingVars.push('CLOUDFLARE_WORKER_NAME');

  const effectiveAccountId = cfAccountId || (/^[a-f0-9]{32}$/i.test(r2AccountId) ? r2AccountId : '');

  const report: CloudflareManagementReport = {
    timestamp: new Date().toISOString(),
    allPassed: false,
    envVars: {
      apiTokenPresent: Boolean(apiToken),
      apiTokenLength: apiToken.length,
      accountIdPresent: Boolean(cfAccountId),
      accountIdValidHex32: /^[a-f0-9]{32}$/i.test(cfAccountId),
      accountIdMatchesR2AccountId: Boolean(cfAccountId && r2AccountId && cfAccountId === r2AccountId),
      workerNamePresent: Boolean(rawWorkerName.trim()),
      workerName,
      workerNameMatchesWranglerToml: workerName === 'samcorp-game-store',
      missingVars,
    },
    checks: {
      tokenVerify: { ok: false },
      accountAccess: { ok: false },
      workerAccess: { ok: false },
      workerSecretsRead: { ok: false },
    },
  };

  if (!apiToken) {
    report.checks.tokenVerify = {
      ok: false,
      error: 'CLOUDFLARE_API_TOKEN is missing from server environment variables.',
    };
    return report;
  }

  const headers = {
    Authorization: `Bearer ${apiToken}`,
    'Content-Type': 'application/json',
  };

  try {
    // 1. Verify API Token is active (tries user token endpoint first, then account token endpoint)
    let verifyRes = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
      headers,
    });
    let verifyJson = (await verifyRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { status?: string };
      errors?: Array<{ message?: string }>;
    };

    if ((!verifyRes.ok || !verifyJson.success) && effectiveAccountId) {
      const accVerifyRes = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(effectiveAccountId)}/tokens/verify`,
        { headers }
      );
      const accVerifyJson = (await accVerifyRes.json().catch(() => ({}))) as typeof verifyJson;
      if (accVerifyRes.ok && accVerifyJson.success) {
        verifyRes = accVerifyRes;
        verifyJson = accVerifyJson;
      }
    }

    if (!verifyRes.ok || !verifyJson.success) {
      report.checks.tokenVerify = {
        ok: false,
        status: verifyRes.status,
        error:
          verifyJson.errors?.[0]?.message ||
          `Cloudflare token verification failed (HTTP ${verifyRes.status}).`,
      };
      return report;
    }

    report.checks.tokenVerify = {
      ok: verifyJson.result?.status === 'active' || Boolean(verifyJson.success),
      status: verifyRes.status,
      tokenStatus: verifyJson.result?.status || 'active',
    };

    if (!effectiveAccountId || !/^[a-f0-9]{32}$/i.test(effectiveAccountId)) {
      report.checks.accountAccess = {
        ok: false,
        error: 'CLOUDFLARE_ACCOUNT_ID is missing or not a valid 32-character Cloudflare Account ID.',
      };
      return report;
    }

    // 2. Verify Account access (read-only)
    const accRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(effectiveAccountId)}`,
      { headers }
    );
    const accJson = (await accRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { name?: string };
      errors?: Array<{ message?: string }>;
    };
    if (!accRes.ok || !accJson.success) {
      report.checks.accountAccess = {
        ok: false,
        status: accRes.status,
        error:
          accJson.errors?.[0]?.message ||
          `Token cannot access Cloudflare Account ID (HTTP ${accRes.status}). Ensure Account Settings: Read or Workers Scripts permissions include this account.`,
      };
    } else {
      report.checks.accountAccess = {
        ok: true,
        status: accRes.status,
        accountName: accJson.result?.name,
      };
    }

    // 3. Verify Worker script read access (read-only)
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
            ? `Worker "${workerName}" was not found under this Account ID (HTTP 404). Verify CLOUDFLARE_WORKER_NAME and that the Worker has been deployed.`
            : workerErr.errors?.[0]?.message ||
              `Cannot access Worker "${workerName}" (HTTP ${workerRes.status}). Ensure Workers Scripts: Edit permission is granted.`,
      };
    } else {
      report.checks.workerAccess = {
        ok: true,
        status: workerRes.status,
      };
    }

    // 4. Verify Worker Secrets read access (names & types only — Cloudflare never returns secret values)
    const secretsRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        effectiveAccountId
      )}/workers/scripts/${encodeURIComponent(workerName)}/secrets`,
      { headers }
    );
    const secretsJson = (await secretsRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: Array<{ name?: string; type?: string }>;
      errors?: Array<{ message?: string }>;
    };
    if (!secretsRes.ok || !secretsJson.success) {
      report.checks.workerSecretsRead = {
        ok: false,
        status: secretsRes.status,
        error:
          secretsJson.errors?.[0]?.message ||
          `Cannot read Worker secrets for "${workerName}" (HTTP ${secretsRes.status}). Grant Account -> Workers Scripts: Edit permission to this API token.`,
      };
    } else {
      const hasAdminPasscode = Array.isArray(secretsJson.result)
        ? secretsJson.result.some((s) => s.name === 'ADMIN_PASSCODE')
        : false;
      report.checks.workerSecretsRead = {
        ok: true,
        status: secretsRes.status,
        adminPasscodePresent: hasAdminPasscode,
      };
    }

    report.allPassed =
      report.checks.tokenVerify.ok &&
      report.checks.workerAccess.ok &&
      report.checks.workerSecretsRead.ok;
    return report;
  } catch (err) {
    report.checks.tokenVerify = {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Network error while verifying Cloudflare management API.',
    };
    return report;
  }
}
