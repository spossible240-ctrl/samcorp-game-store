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
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: params.secretName,
      text: params.secretValue,
      type: 'secret_text',
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    errors?: Array<{ message?: string; code?: number }>;
  };

  if (!res.ok || !payload.success) {
    const cfMsg = payload.errors?.[0]?.message || `Cloudflare API returned HTTP ${res.status}`;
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
