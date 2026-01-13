#!/usr/bin/env node

/**
 * Script to install Playwright browsers
 * This is used during build to ensure browsers are available
 */

import { execSync } from 'child_process';
import { existsSync } from 'fs';

console.log('🎭 Installing Playwright browsers...');

// Ensure browsers are installed to the default cache location
// On Render, this is /opt/render/.cache/ms-playwright
const env = {
  ...process.env,
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0',
  // Don't set PLAYWRIGHT_BROWSERS_PATH - let it use default cache location
};

try {
  // Try to install chromium with dependencies first
  console.log('📦 Installing Chromium with system dependencies...');
  console.log(`📁 Cache location: ${process.env.PLAYWRIGHT_BROWSERS_PATH || 'default (/opt/render/.cache/ms-playwright)'}`);
  
  // Install chromium (includes chromium-headless-shell)
  execSync('npx playwright install chromium --with-deps', {
    stdio: 'inherit',
    env: env,
    cwd: process.cwd(),
    timeout: 300000, // 5 minute timeout
  });
  console.log('✅ Playwright Chromium installed successfully!');
  
  // Also explicitly install chromium-headless-shell (required for headless mode)
  try {
    console.log('📦 Installing chromium-headless-shell (required for headless mode)...');
    execSync('npx playwright install chromium-headless-shell', {
      stdio: 'inherit',
      env: env,
      cwd: process.cwd(),
      timeout: 300000,
    });
    console.log('✅ Chromium headless shell installed!');
  } catch (shellError) {
    console.warn('⚠️  chromium-headless-shell installation failed, trying alternative method...');
    // Try installing with system dependencies
    try {
      execSync('npx playwright install chromium-headless-shell --with-deps', {
        stdio: 'inherit',
        env: env,
        cwd: process.cwd(),
        timeout: 300000,
      });
      console.log('✅ Chromium headless shell installed with deps!');
    } catch (shellError2) {
      console.error('❌ Failed to install chromium-headless-shell:', shellError2.message);
      console.error('⚠️  This may cause issues in headless mode. Regular chromium will be used as fallback.');
    }
  }
} catch (error) {
  console.warn('⚠️  Failed to install with --with-deps, trying without...');
  try {
    // Fallback: install without system dependencies (they might already be installed)
    execSync('npx playwright install chromium', {
      stdio: 'inherit',
      env: env,
      cwd: process.cwd(),
      timeout: 300000,
    });
    console.log('✅ Playwright Chromium installed (without system deps)!');
    
    // Try headless shell separately (required for headless mode)
    try {
      console.log('📦 Installing chromium-headless-shell (fallback method)...');
      execSync('npx playwright install chromium-headless-shell', {
        stdio: 'inherit',
        env: env,
        cwd: process.cwd(),
        timeout: 300000,
      });
      console.log('✅ Chromium headless shell installed!');
    } catch (shellError) {
      console.warn('⚠️  chromium-headless-shell installation failed, trying with deps...');
      try {
        execSync('npx playwright install chromium-headless-shell --with-deps', {
          stdio: 'inherit',
          env: env,
          cwd: process.cwd(),
          timeout: 300000,
        });
        console.log('✅ Chromium headless shell installed with deps!');
      } catch (shellError2) {
        console.error('❌ Failed to install chromium-headless-shell:', shellError2.message);
        console.error('⚠️  This may cause issues in headless mode.');
      }
    }
  } catch (fallbackError) {
    console.error('❌ Failed to install Playwright browsers:');
    console.error(fallbackError.message);
    
    // Check if we're being called from build script (not postinstall)
    const isBuild = process.env.npm_lifecycle_event === 'build' || 
                    process.env.npm_lifecycle_event === 'playwright:install' ||
                    process.argv.includes('--build');
    
    if (isBuild) {
      console.error('\n❌ Browser installation failed during build. This will cause runtime errors.');
      console.error('Please check the build logs and ensure Playwright can install browsers.');
      process.exit(1); // Fail the build
    } else {
      console.log('\nℹ️  This might be okay if browsers are already installed.');
      console.log('ℹ️  The app will try to use existing browsers or install at runtime.');
      process.exit(0); // Don't fail postinstall
    }
  }
}

// Verify installation (async)
(async () => {
  try {
    const playwright = await import('playwright');
    const { chromium } = playwright;
    const executablePath = chromium.executablePath();
    if (executablePath && existsSync(executablePath)) {
      console.log(`✅ Verified: Chromium found at ${executablePath}`);
    } else {
      console.warn('⚠️  Warning: Could not verify Chromium installation');
    }
  } catch (error) {
    console.warn('⚠️  Could not verify Playwright installation:', error.message);
  }
  console.log('🎭 Playwright browser installation complete!\n');
})();
