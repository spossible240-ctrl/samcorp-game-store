# SAMCORP GAME STORE

A full-stack digital game storefront and distribution platform built with React, TypeScript, Tailwind CSS, and an Express API server prepared for Cloudflare Pages, Cloudflare Workers, D1, and R2 private storage.

> **Demonstration Notice**: The initial catalog, build manifests, and version entries are clearly labelled demonstration data until real game build binaries and live Paystack credentials (`PAYSTACK_SECRET_KEY`) are configured on the server. Payment verification never simulates success.

## Key Capabilities

- **Storefront & Catalog**: Black-and-silver gaming marketplace featuring **APEX HORIZON** by SAMCORP Interactive (Windows Lite FREE DEMO, Windows Full KSh 200, Android Lite & Full Coming Soon), category filters, live search, screenshots, video trailer links, and announcements.
- **Customer Portal**: Registration & login (`scrypt` salted password hashing), My Library, Purchase History, Download History, Game Updates with release notes, and Customer Support ticketing.
- **Admin Dashboard**: Protected by server-side passcode (`ADMIN_PASSCODE` or one-time first-run admin setup), supporting adding/editing/removing games, pricing, private Windows/Android build uploads, screenshot/video management, version updates, order & customer logs, and announcement publishing.
- **Paystack Server Verification**: Prepared for Kenyan M-Pesa (`mobile_money`) and international Visa/Mastercard (`card`). Initializes transactions via `https://api.paystack.co/transaction/initialize` and only grants entitlements after server-side verification (`/transaction/verify/:reference` or HMAC-SHA512 webhook).
- **Private Download Security**: Game builds are stored outside public static directories (`private_storage/builds/` locally, or Cloudflare R2 in production). Free demos generate temporary signed links without payment; paid editions require verified purchase entitlements and issue short-lived HMAC-SHA256 signed download tokens.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure optional server secrets:
   ```env
   PAYSTACK_SECRET_KEY=sk_test_your_key_here
   ADMIN_PASSCODE=your_secure_admin_passcode
   R2_ACCOUNT_ID=your_cloudflare_account_id
   R2_ACCESS_KEY_ID=your_r2_s3_access_key_id
   R2_SECRET_ACCESS_KEY=your_r2_s3_secret_access_key
   R2_BUCKET_NAME=samcorp-builds-private
   ```
   If `ADMIN_PASSCODE` is omitted locally, open the **Admin** view in the app to claim a one-time server-hashed admin password.
3. Start the full-stack development server on port `3000`:
   ```bash
   npm run dev
   ```
4. Build for production:
   ```bash
   npm run build
   npm start
   ```

## Private Build Storage (Cloudflare R2)

Large game installers (`.zip`, `.exe`, `.msi`, `.apk`, `.aab`) must **never** be placed in `/public`. The Admin Console includes a **BUILD MANAGEMENT** section supporting Windows Lite (Free Demo), Windows Full (Paid), Android Lite (Free Demo), and Android Full (Paid) per title:

1. In the Cloudflare Dashboard, create a **private R2 bucket** (e.g. `samcorp-builds-private`) with public access disabled.
2. Under **R2 -> Manage R2 API Tokens**, create an API token with **Object Read & Write** permissions scoped to that bucket.
3. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` in `.env` or your production host environment variables (never prefix with `VITE_`).
4. Open **Admin -> Games & Builds**, select a game (such as **APEX HORIZON**), scroll to **BUILD MANAGEMENT**, fill in Version, Release Date, Release Notes, and Availability, select your packaged archive, and click **Upload Build to R2**.
5. Verified downloads automatically generate short-lived (5-minute) SigV4 presigned R2 attachment URLs after entitlement checks.

## Paystack Integration Setup (M-Pesa + Visa/Mastercard)

1. Obtain your `PAYSTACK_SECRET_KEY` from your Paystack Dashboard (supports Kenyan `KES` currency, M-Pesa mobile money, and Visa/Mastercard).
2. Set `PAYSTACK_SECRET_KEY` in your server environment variables (never prefix with `VITE_`).
3. Point your Paystack Webhook URL to:
   ```
   https://your-domain.com/api/payments/paystack/webhook
   ```
4. The server verifies `x-paystack-signature` (HMAC-SHA512), confirms `currency === 'KES'` and exact KSh amount, marks the order `paid`, and unlocks the customer's library entitlement.

## Cloudflare Workers Deployment (Static Assets + R2 + Optional D1)

This repository is configured in `/wrangler.toml` for **Cloudflare Workers with Static Assets**:
- `./dist` (built by `npm run build`) serves the React frontend (`env.ASSETS` with SPA fallback).
- `/api/*` requests run first on `/workers/api.ts` (`run_worker_first = ["/api/*"]`).
- `[[r2_buckets]]` is bound to `BUILDS_BUCKET` for your existing private bucket `samcorp-game-files`.

Before deploying or updating in Cloudflare:

1. **Configure Worker Secrets** (Dashboard **Settings -> Variables and Secrets** or Wrangler CLI):
   ```bash
   npx wrangler secret put PAYSTACK_SECRET_KEY
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put ADMIN_PASSCODE
   ```
2. **Optional — Create & Bind D1 Database** (for persisting customer accounts, orders, library, and admin catalog changes):
   ```bash
   npx wrangler d1 create samcorp-game-store-db
   npx wrangler d1 execute samcorp-game-store-db --remote --file=./schema.sql
   ```
   Then uncomment `[[d1_databases]]` in `wrangler.toml` and insert your generated `database_id`.
3. **Build & Deploy Unified Worker + Assets**:
   In Cloudflare Workers Builds, set the **Build command** to `npm run build` and the **Deploy command** to `npx wrangler deploy`:
   ```bash
   npm run build
   npx wrangler deploy
   ```


