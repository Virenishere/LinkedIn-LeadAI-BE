#!/usr/bin/env node

/**
 * Startup script that ensures Playwright browsers are installed before starting the app
 * Use this if build-time installation keeps failing
 */

import { execSync } from 'child_process';
import { existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function ensurePlaywrightBrowsers() {
  try {
    // Check if browsers are already installed
    const { chromium } = await import('playwright');
    const executablePath = chromium.executablePath();
    
    if (executablePath && existsSync(executablePath)) {
      console.log(`✅ Playwright browsers found at: ${executablePath}`);
      return true;
    }
  } catch (error) {
    // Browsers not found, need to install
  }

  console.log('🎭 Playwright browsers not found. Installing...');
  
  try {
    // Try installing with dependencies first
    console.log('📦 Installing Chromium...');
    execSync('npx playwright install chromium --with-deps', {
      stdio: 'inherit',
      env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0' },
      timeout: 300000, // 5 minute timeout
    });
    console.log('✅ Playwright Chromium installed successfully!');
    
    // Also install chromium-headless-shell (required for headless mode)
    try {
      console.log('📦 Installing chromium-headless-shell...');
      execSync('npx playwright install chromium-headless-shell', {
        stdio: 'inherit',
        env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0' },
        timeout: 300000,
      });
      console.log('✅ Chromium headless shell installed!');
    } catch (shellError) {
      console.warn('⚠️  chromium-headless-shell installation failed (may already be included):', shellError.message);
    }
    
    return true;
  } catch (error) {
    console.warn('⚠️  Failed to install with --with-deps, trying without...');
    try {
      execSync('npx playwright install chromium', {
        stdio: 'inherit',
        env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0' },
        timeout: 300000,
      });
      console.log('✅ Playwright Chromium installed (without deps)!');
      
      // Try headless shell separately
      try {
        execSync('npx playwright install chromium-headless-shell', {
          stdio: 'inherit',
          env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0' },
          timeout: 300000,
        });
        console.log('✅ Chromium headless shell installed!');
      } catch (shellError) {
        console.warn('⚠️  chromium-headless-shell installation failed:', shellError.message);
      }
      
      return true;
    } catch (fallbackError) {
      console.error('❌ Failed to install Playwright browsers:');
      console.error(fallbackError.message);
      console.warn('⚠️  App will start but Playwright features will not work.');
      return false;
    }
  }
}

// Install browsers, then start the app
ensurePlaywrightBrowsers()
  .then((success) => {
    if (success) {
      console.log('🚀 Starting application...\n');
    } else {
      console.log('⚠️  Starting application without Playwright browsers...\n');
    }
    
    // Start the main application
    const appPath = join(__dirname, '..', 'dist', 'index.js');
    if (existsSync(appPath)) {
      import(appPath);
    } else {
      console.error('❌ Application not found at:', appPath);
      console.error('   Make sure you run "npm run build" first');
      process.exit(1);
    }
  })
  .catch((error) => {
    console.error('❌ Startup error:', error);
    process.exit(1);
  });
