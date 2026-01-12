# 🎯 Complete Playwright Fix - All Solutions

## The Error

```
Executable doesn't exist at /opt/render/.cache/ms-playwright/chromium_headless_shell-1200/...
```

Playwright is looking for `chromium-headless-shell` which might not be included in the standard `chromium` installation.

## ✅ SOLUTION 1: Update Start Command (Simplest)

**In Render Dashboard:**

1. **Settings → Start Command**
2. **Set to:**
   ```bash
   npx playwright install chromium chromium-headless-shell && node dist/index.js
   ```
3. **Save and redeploy**

This installs both the regular chromium and the headless shell variant.

---

## ✅ SOLUTION 2: Use Runtime Script (Recommended)

**In Render Dashboard:**

1. **Settings → Start Command**
2. **Set to:**
   ```bash
   npm run start:with-playwright
   ```
3. **Save and redeploy**

The script has been updated to install both chromium and chromium-headless-shell.

---

## ✅ SOLUTION 3: Override Build Command

**In Render Dashboard:**

1. **Settings → Build Command**
2. **Set to:**
   ```bash
   npm install && npm run prisma:generate && npm run prisma:migrate:deploy && npx playwright install chromium chromium-headless-shell && tsc && node scripts/postbuild.js
   ```
3. **Save and redeploy**

---

## What I've Updated

1. ✅ **Installation script** - Now installs both `chromium` and `chromium-headless-shell`
2. ✅ **Runtime script** - Updated to install both variants
3. ✅ **Better error handling** - More detailed logging

## Why chromium-headless-shell?

Playwright 1.57.0+ uses `chromium-headless-shell` for better performance in headless mode. It's a separate binary that needs to be installed.

## Verification

After deployment, check logs for:

```
📦 Installing Chromium...
✅ Playwright Chromium installed successfully!
📦 Installing chromium-headless-shell...
✅ Chromium headless shell installed!
🚀 Starting application...
```

Then test:
```bash
curl -X POST https://linkedin-be.onrender.com/api/v1/unipile/linkedin/catchup/scrape \
  -H "Content-Type: application/json" \
  -d '{"accountId": "test"}'
```

## Quick Fix (Copy-Paste)

**Just update Render Start Command to:**

```bash
npx playwright install chromium chromium-headless-shell && node dist/index.js
```

**That's it!** This will install both browser variants and fix the issue.

---

## If Still Not Working

Check the logs for:
- Network errors during download
- Disk space issues
- Permission errors
- Timeout errors

The logs will tell you exactly what's failing.

---

**The key fix:** Install `chromium-headless-shell` in addition to `chromium`. This is what Playwright is looking for.
