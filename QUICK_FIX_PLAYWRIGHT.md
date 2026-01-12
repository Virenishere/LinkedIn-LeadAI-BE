# Quick Fix: Playwright Browsers Not Installed

## Problem
Playwright browsers are not installed on Render, causing the error:
```
Executable doesn't exist at /opt/render/.cache/ms-playwright/chromium_headless_shell-1200/...
```

## Solution

### Automatic Fix (Recommended)
The build script has been updated to automatically install Playwright browsers during deployment. **Just push a new commit or trigger a redeploy on Render.**

The build process now:
1. Installs npm dependencies
2. Runs `postinstall` script (installs Playwright browsers)
3. Generates Prisma client
4. Runs migrations
5. Installs Playwright browsers again (as backup)
6. Builds TypeScript
7. Copies files

### Manual Fix (If Needed)
If you need to fix it immediately without redeploying:

1. **SSH into your Render service** (if available)
2. Run:
   ```bash
   npm run playwright:install
   ```
   Or directly:
   ```bash
   npx playwright install chromium
   ```

### What Changed

1. ✅ Added `postinstall` script to install browsers after `npm install`
2. ✅ Added `playwright:install` script for manual installation
3. ✅ Updated `build` script to include browser installation
4. ✅ Created `scripts/install-playwright-browsers.js` with error handling

### Notes

- The installation script tries `--with-deps` first, then falls back to basic installation
- If system dependencies are missing on Render, the basic installation should still work
- The script is designed to not fail the build if installation has issues (it will log warnings)

### Verification

After deployment, test the endpoint:
```bash
POST https://linkedin-be.onrender.com/api/v1/unipile/linkedin/catchup/scrape
```

The error should be resolved and Playwright should be able to launch the browser.
