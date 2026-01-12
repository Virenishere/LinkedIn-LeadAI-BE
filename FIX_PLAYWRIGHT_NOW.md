# 🚨 URGENT: Fix Playwright Browsers on Render

## Current Error

```
Executable doesn't exist at /opt/render/.cache/ms-playwright/chromium_headless_shell-1200/...
```

This means Playwright browsers are not installed on your Render service.

## Immediate Solutions

### Option 1: Trigger New Deployment (Automatic Fix)

The build script has been updated to automatically install Playwright browsers. **Just redeploy:**

1. Go to [Render Dashboard](https://dashboard.render.com)
2. Find your Web Service
3. Click **"Manual Deploy"** → **"Deploy latest commit"**
   - OR push a new commit to trigger auto-deploy

**The new build will:**
- ✅ Install Playwright browsers automatically
- ✅ Apply database migrations
- ✅ Set everything up correctly

**Time:** 5-10 minutes for deployment

---

### Option 2: Install via Render Shell (If Available)

If Render provides shell access:

1. Go to Render Dashboard → Your Web Service
2. Click **"Shell"** tab (if available)
3. Run:
   ```bash
   npx playwright install chromium
   ```

**Note:** This is a temporary fix. The next deployment will overwrite it unless the build script installs browsers.

---

### Option 3: Add Build Command Override

If manual deployment doesn't work, you can override the build command in Render:

1. Go to Render Dashboard → Your Web Service → Settings
2. Find **"Build Command"**
3. Set it to:
   ```bash
   npm run prisma:generate && npm run prisma:migrate:deploy && npm run playwright:install && tsc && node scripts/postbuild.js
   ```
4. Save and redeploy

---

## Why This Happened

The build script has been updated to include:
- `npm run playwright:install` - Installs browsers during build
- `postinstall` script - Also installs browsers as backup

But your current deployment was built **before** these changes were added.

## Verify Fix

After deployment, test the endpoint:

```bash
curl -X POST https://linkedin-be.onrender.com/api/v1/unipile/linkedin/catchup/scrape \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -d '{"accountId": "test"}'
```

**Success:** Should return data or a proper error (not "Executable doesn't exist")

**Still failing:** Check build logs to see if Playwright installation succeeded

## Check Build Logs

After deployment, check the build logs for:

✅ **Success indicators:**
```
🎭 Installing Playwright browsers...
📦 Installing Chromium with system dependencies...
✅ Playwright Chromium installed successfully!
✅ Verified: Chromium found at /opt/render/.cache/ms-playwright/...
```

❌ **Failure indicators:**
```
⚠️ Failed to install with --with-deps, trying without...
❌ Failed to install Playwright browsers
```

## If Installation Fails During Build

If you see installation failures in build logs:

1. **Check Render build limits:**
   - Free tier has build time limits
   - Playwright installation can take 2-3 minutes
   - May need to upgrade plan

2. **Try without system dependencies:**
   The script already tries this as a fallback, but you can modify `scripts/install-playwright-browsers.js` to skip `--with-deps` if needed.

3. **Use Render's build environment:**
   Make sure Render is using a Node.js environment that supports Playwright.

## Current Build Script

Your `package.json` now includes:

```json
{
  "scripts": {
    "build": "npm run prisma:generate && npm run prisma:migrate:deploy && npm run playwright:install && tsc && node scripts/postbuild.js",
    "postinstall": "node scripts/install-playwright-browsers.js || true",
    "playwright:install": "node scripts/install-playwright-browsers.js"
  }
}
```

This ensures browsers are installed:
1. During `postinstall` (after `npm install`)
2. During `build` (explicit step)
3. As a standalone command (`npm run playwright:install`)

## Next Steps

1. ✅ **Trigger new deployment** (easiest solution)
2. ✅ **Wait for build to complete** (5-10 minutes)
3. ✅ **Check build logs** for Playwright installation
4. ✅ **Test the endpoint** to verify it works

## Alternative: Disable Playwright (If Not Needed)

If you don't actually need Playwright scraping and only use Unipile API:

1. You can modify the code to skip Playwright initialization
2. Or use environment variable to disable it
3. This is only if you're sure you don't need browser automation

**But for catchup scraping, Playwright is required**, so you need to install the browsers.

---

**Recommended Action:** Just trigger a new deployment. The build script will handle everything automatically.
