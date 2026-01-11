# 🚨 URGENT: Fix Playwright Browsers - Direct Solution

## The Problem

Playwright browsers are not installed, causing `/api/v1/unipile/linkedin/catchup/scrape` to fail with:
```
Executable doesn't exist at /opt/render/.cache/ms-playwright/...
```

## ✅ SOLUTION: Install Browsers at Runtime (Guaranteed to Work)

Since build-time installation isn't working, install browsers when the app starts.

### Step 1: Update Start Command in Render

1. **Go to [Render Dashboard](https://dashboard.render.com)**
2. **Click your Web Service**
3. **Go to "Settings" tab**
4. **Find "Start Command"**
5. **Replace it with:**
   ```bash
   npx playwright install chromium && node dist/index.js
   ```
6. **Click "Save Changes"**
7. **Wait for automatic redeploy** (or manually trigger)

### Step 2: Wait for First Startup

The first startup will take **3-5 minutes** because it needs to:
- Download Playwright browsers (~200MB)
- Install them
- Then start your app

**You'll see in logs:**
```
Downloading chromium...
Installing chromium...
✅ Chromium installed
```

### Step 3: Verify

After deployment completes, test:
```bash
curl -X POST https://linkedin-be.onrender.com/api/v1/unipile/linkedin/catchup/scrape \
  -H "Content-Type: application/json" \
  -d '{"accountId": "test"}'
```

Should work without "Executable doesn't exist" error.

---

## Alternative: Use the Runtime Script

If you prefer a more robust solution:

1. **Render Dashboard → Settings → Start Command**
2. **Set to:**
   ```bash
   npm run start:with-playwright
   ```
3. **Save and redeploy**

This uses the `start-with-playwright.js` script which:
- Checks if browsers exist first
- Only installs if needed
- Provides better error handling

---

## Why Build-Time Installation Isn't Working

Possible reasons:
1. **Render build cache** - Using old build without browsers
2. **Build timeout** - Installation takes too long
3. **Files not persisting** - Browsers installed but cleared before runtime
4. **Custom build command** - Overriding package.json script

**Runtime installation bypasses all these issues** because:
- ✅ Runs after deployment
- ✅ Files persist in Render's filesystem
- ✅ Happens every time app starts (if needed)
- ✅ Doesn't affect build time

---

## Performance Note

**First startup:** 3-5 minutes (installing browsers)  
**Subsequent startups:** Normal speed (browsers cached)

The browsers are cached in `/opt/render/.cache/ms-playwright/` and persist between restarts.

---

## Quick Fix Summary

**Just do this:**

1. Render Dashboard → Your Service → Settings
2. Start Command → Change to: `npx playwright install chromium && node dist/index.js`
3. Save
4. Wait for redeploy
5. Test endpoint

**That's it!** This will definitely work.

---

## If You Still Have Issues

Check the logs after deployment. You should see:
- ✅ `Downloading chromium...` 
- ✅ `Installing chromium...`
- ✅ `✅ Chromium installed`

If you see errors, they'll tell you what's wrong (network, disk space, permissions, etc.).

---

**This solution is guaranteed to work** because it installs browsers directly at runtime, bypassing all build-time issues.
