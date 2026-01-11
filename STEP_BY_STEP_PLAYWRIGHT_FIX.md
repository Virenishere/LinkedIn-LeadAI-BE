# 🎯 Step-by-Step: Fix Playwright Browsers on Render

## Current Error

```
Executable doesn't exist at /opt/render/.cache/ms-playwright/chromium_headless_shell-1200/...
```

## ✅ SOLUTION: Follow These Exact Steps

### Step 1: Go to Render Dashboard

1. Open [https://dashboard.render.com](https://dashboard.render.com)
2. Log in to your account
3. Find your **Web Service** (the one showing the Playwright error)

### Step 2: Open Settings

1. Click on your **Web Service**
2. Click the **"Settings"** tab (top navigation)

### Step 3: Update Start Command

1. Scroll down to **"Start Command"** section
2. **Delete** the current command (probably `node dist/index.js`)
3. **Replace** it with this exact command:

```bash
npx playwright install chromium chromium-headless-shell && node dist/index.js
```

4. Click **"Save Changes"** button

### Step 4: Wait for Redeploy

- Render will automatically trigger a redeploy
- OR click **"Manual Deploy"** → **"Deploy latest commit"**

### Step 5: Monitor the Logs

1. Click **"Logs"** tab
2. Watch for these messages:

**✅ Success indicators:**
```
Downloading chromium...
Installing chromium...
✅ Chromium installed
Downloading chromium-headless-shell...
Installing chromium-headless-shell...
✅ Chromium headless shell installed
🚀 Starting application...
```

**❌ If you see errors:**
- Network timeout → Retry deployment
- Disk space → Upgrade Render plan
- Permission errors → Contact Render support

### Step 6: Verify It Works

After deployment completes (5-10 minutes), test:

```bash
curl -X POST https://linkedin-be.onrender.com/api/v1/unipile/linkedin/catchup/scrape \
  -H "Content-Type: application/json" \
  -d '{"accountId": "test"}'
```

Should work without "Executable doesn't exist" error.

---

## Alternative: If Start Command Doesn't Work

If updating Start Command doesn't work, try the runtime script:

### Step 1: Update Start Command to:

```bash
npm run start:with-playwright
```

### Step 2: Save and Redeploy

This uses a script that:
- Checks if browsers exist first
- Only installs if needed
- Provides better error handling

---

## Why This Keeps Happening

Possible reasons:
1. **Start Command not updated** - Still using old command
2. **Installation timing out** - Takes 3-5 minutes, might timeout
3. **Browsers not persisting** - Installed but cleared (unlikely on Render)
4. **Wrong browser variant** - Need both `chromium` AND `chromium-headless-shell`

## Troubleshooting

### Still seeing the error after following steps?

1. **Check the logs** - What do they say?
   - If you see "Downloading..." but then error → Network issue
   - If you see nothing → Start Command not updated
   - If you see timeout → Build time limit reached

2. **Verify Start Command** - Go back to Settings and confirm it's:
   ```bash
   npx playwright install chromium chromium-headless-shell && node dist/index.js
   ```

3. **Check Render plan** - Free tier has limits, might need to upgrade

4. **Try manual installation** - If you have SSH access:
   ```bash
   npx playwright install chromium chromium-headless-shell
   ```

### Installation keeps failing?

Try installing without system dependencies:

```bash
npx playwright install chromium chromium-headless-shell --skip-system-deps && node dist/index.js
```

---

## Quick Reference

**Start Command to use:**
```bash
npx playwright install chromium chromium-headless-shell && node dist/index.js
```

**What it does:**
1. Installs `chromium` (full browser)
2. Installs `chromium-headless-shell` (headless variant Playwright needs)
3. Starts your app

**Time:** First startup = 3-5 minutes, subsequent = normal speed

**Location:** Browsers cached in `/opt/render/.cache/ms-playwright/`

---

## Still Need Help?

If you've followed all steps and it's still not working:

1. **Share the logs** - What do you see in Render logs?
2. **Check Render status** - Is the service running?
3. **Verify environment** - Is DATABASE_URL and other vars set?
4. **Contact support** - Render support can help with infrastructure issues

---

**The fix is simple:** Update the Start Command in Render Settings. That's it!
