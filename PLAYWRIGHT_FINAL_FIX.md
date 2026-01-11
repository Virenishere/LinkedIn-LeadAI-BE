# 🎯 Final Fix: Playwright Browsers on Render

## The Problem

Playwright browsers are still not installed, causing the scrape endpoint to fail.

## Solution Options (Choose One)

### ✅ Option 1: Override Build Command in Render (Recommended)

This ensures browsers are installed during build:

1. **Go to Render Dashboard → Your Service → Settings**
2. **Find "Build Command"**
3. **Replace with:**
   ```bash
   npm install && npm run prisma:generate && npm run prisma:migrate:deploy && npx playwright install chromium && tsc && node scripts/postbuild.js
   ```
4. **Save and redeploy**

This explicitly installs Playwright **before** TypeScript compilation.

---

### ✅ Option 2: Install at Runtime (Workaround)

If build-time installation keeps failing, install browsers when the app starts:

1. **Go to Render Dashboard → Your Service → Settings**
2. **Find "Start Command"**
3. **Replace with:**
   ```bash
   npm run start:with-playwright
   ```
4. **Save and redeploy**

**Note:** This adds 2-3 minutes to startup time, but ensures browsers are available.

---

### ✅ Option 3: Force Fresh Deployment

Sometimes Render caches the build. Force a fresh one:

1. **Push an empty commit:**
   ```bash
   git commit --allow-empty -m "Force rebuild - Playwright browsers"
   git push
   ```

2. **Or in Render Dashboard:**
   - Manual Deploy → "Clear build cache & deploy"

3. **Watch build logs** for:
   ```
   🎭 Installing Playwright browsers...
   ✅ Playwright Chromium installed successfully!
   ```

---

## What I've Added

1. ✅ **Improved installation script** - Better error handling and logging
2. ✅ **Runtime installation script** - `scripts/start-with-playwright.js`
3. ✅ **New npm script** - `npm run start:with-playwright`

## Verification

After deployment, check logs for:

**✅ Success:**
```
🎭 Installing Playwright browsers...
📦 Installing Chromium...
✅ Playwright Chromium installed successfully!
✅ Verified: Chromium found at /opt/render/.cache/ms-playwright/...
```

**Then test:**
```bash
curl -X POST https://linkedin-be.onrender.com/api/v1/unipile/linkedin/catchup/scrape \
  -H "Content-Type: application/json" \
  -d '{"accountId": "test"}'
```

Should work without "Executable doesn't exist" error.

## Why This Keeps Happening

Possible reasons:
1. **Build cache** - Render might be using cached build without Playwright
2. **Build timeout** - Free tier has time limits, Playwright install takes 2-3 min
3. **Installation failing silently** - Script runs but browsers don't persist
4. **Wrong timing** - Browsers installed but then cleared before runtime

## Recommended Approach

**Try in this order:**

1. **Option 1** (Override build command) - Most reliable
2. **If that fails, Option 2** (Runtime installation) - Guaranteed to work
3. **If still issues, Option 3** (Force fresh deployment)

## Current Build Script

Your `package.json` has:
```json
{
  "build": "npm run prisma:generate && npm run prisma:migrate:deploy && npm run playwright:install && tsc && node scripts/postbuild.js",
  "postinstall": "node scripts/install-playwright-browsers.js || true"
}
```

But if Render's build command override is set, it might be ignoring this. **Check Render settings!**

## Quick Check

**In Render Dashboard:**
1. Go to your service
2. Check "Settings" → "Build Command"
3. If it's set to something custom, it might be overriding `package.json`
4. Either clear it (to use package.json) or update it with Playwright installation

---

**Most likely issue:** Render has a custom build command that doesn't include Playwright installation. **Override it with Option 1 above.**
