#!/usr/bin/env node

/**
 * Runtime script to ensure Playwright browsers are installed
 * This can be called at application startup to verify browsers exist
 */

import { execSync } from 'child_process';
import { existsSync } from 'fs';
import { chromium } from 'playwright';

async function ensureBrowsersInstalled() {
  try {
    // Try to get the executable path
    const executablePath = chromium.executablePath('chromium');
    if (executablePath && existsSync(executablePath)) {
      console.log('✅ Chromium browser found at:', executablePath);
      return true;
    }
  } catch (error) {
    console.warn('⚠️  Could not find Chromium, attempting installation...');
  }

  try {
    // Try to get headless shell path
    const headlessShellPath = chromium.executablePath('chromium-headless-shell');
    if (headlessShellPath && existsSync(headlessShellPath)) {
      console.log('✅ Chromium headless shell found at:', headlessShellPath);
      return true;
    }
  } catch (error) {
    console.warn('⚠️  Could not find Chromium headless shell');
  }

  // Browsers not found, try to install
  console.log('📦 Installing Playwright browsers...');
  try {
    execSync('npx playwright install chromium chromium-headless-shell', {
      stdio: 'inherit',
      timeout: 300000, // 5 minutes
      env: {
        ...process.env,
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0',
      },
    });
    console.log('✅ Playwright browsers installed successfully!');
    return true;
  } catch (error: any) {
    console.error('❌ Failed to install Playwright browsers:', error.message);
    return false;
  }
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  ensureBrowsersInstalled()
    .then((success) => {
      process.exit(success ? 0 : 1);
    })
    .catch((error) => {
      console.error('❌ Error ensuring browsers:', error);
      process.exit(1);
    });
}

export { ensureBrowsersInstalled };
