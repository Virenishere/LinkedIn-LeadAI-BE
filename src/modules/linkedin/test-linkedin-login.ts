/**
 * Manual test script for LinkedIn login debugging
 * Run this directly: npx ts-node test-linkedin-login.ts
 */

import { chromium } from 'playwright';

async function testLinkedInLogin() {
  console.log('🚀 Starting LinkedIn login test...\n');

  const browser = await chromium.launch({
    headless: false, // VISIBLE browser
    slowMo: 100,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  });

  const page = await context.newPage();

  try {
    console.log('📂 Opening LinkedIn login page...');
    await page.goto('https://www.linkedin.com/login', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    console.log('\n⏳ PLEASE LOGIN NOW IN THE BROWSER WINDOW');
    console.log('💡 This test will check every 5 seconds for login completion\n');

    let loginDetected = false;
    const maxAttempts = 120; // 10 minutes

    for (let i = 0; i < maxAttempts; i++) {
      await page.waitForTimeout(5000);

      // Get all cookies
      const cookies = await context.cookies();
      const liAtCookie = cookies.find((c) => c.name === 'li_at');
      const liAtValue = liAtCookie ? liAtCookie.value.substring(0, 20) : 'NOT FOUND';

      // Get current URL
      const currentUrl = page.url();
      const isOnLoginPage = currentUrl.includes('/login') || currentUrl.includes('/checkpoint');

      // Check for page elements
      const feedExists = await page.$('div.feed-shared-update-v2').catch(() => null);
      const navExists = await page.$('nav.global-nav').catch(() => null);

      // Log current state
      console.log(`\n━━━ Check ${i + 1}/${maxAttempts} ━━━`);
      console.log(`URL: ${currentUrl}`);
      console.log(`On login page: ${isOnLoginPage}`);
      console.log(`li_at cookie: ${liAtValue}`);
      console.log(`Total cookies: ${cookies.length}`);
      console.log(`Feed element: ${feedExists ? 'YES' : 'NO'}`);
      console.log(`Nav element: ${navExists ? 'YES' : 'NO'}`);

      // Check if login successful
      if (liAtCookie && !isOnLoginPage) {
        console.log('\n✅ LOGIN DETECTED! (Cookie + URL change)');
        loginDetected = true;
        break;
      }

      if (feedExists || navExists) {
        console.log('\n✅ LOGIN DETECTED! (Page elements)');
        loginDetected = true;
        break;
      }

      // Partial detection
      if (liAtCookie && isOnLoginPage) {
        console.log('🔄 Cookie detected but still on login page...');
      }
    }

    if (!loginDetected) {
      const finalCookies = await context.cookies();
      const hasLiAt = finalCookies.some((c) => c.name === 'li_at');

      console.log('\n━━━━━━━━━━━━━━━━━━━━━━');
      console.log('❌ Login timeout reached');
      console.log(`Final li_at status: ${hasLiAt ? 'FOUND' : 'NOT FOUND'}`);
      console.log(`Final URL: ${page.url()}`);
      console.log('━━━━━━━━━━━━━━━━━━━━━━\n');

      if (hasLiAt) {
        console.log('⚠️  li_at cookie exists but full login not confirmed');
        console.log('This might still work - attempting to save cookies...\n');
      } else {
        console.log('❌ No li_at cookie found - login definitely failed\n');
        throw new Error('Login failed - no li_at cookie');
      }
    }

    // Test Sales Navigator access
    console.log('\n🔄 Testing Sales Navigator access...');
    try {
      await page.goto('https://www.linkedin.com/sales/home', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      await page.waitForTimeout(3000);

      const salesNavUrl = page.url();
      console.log(`Sales Nav URL: ${salesNavUrl}`);

      if (salesNavUrl.includes('/sales/')) {
        console.log('✅ Sales Navigator access confirmed!');
      } else {
        console.log('⚠️  Not on Sales Navigator - might need subscription');
      }
    } catch (error) {
      console.log('❌ Sales Navigator navigation failed');
    }

    // Display all cookies
    const allCookies = await context.cookies();
    console.log('\n━━━ FINAL COOKIE REPORT ━━━');
    console.log(`Total cookies: ${allCookies.length}`);

    const importantCookies = ['li_at', 'JSESSIONID', 'lidc', 'bcookie'];
    importantCookies.forEach((name) => {
      const cookie = allCookies.find((c) => c.name === name);
      if (cookie) {
        console.log(`✅ ${name}: ${cookie.value.substring(0, 30)}...`);
      } else {
        console.log(`❌ ${name}: NOT FOUND`);
      }
    });
    console.log('━━━━━━━━━━━━━━━━━━━━━━\n');

    console.log('🎯 Test complete! Press Ctrl+C when ready to close.\n');
    console.log('📋 Summary:');
    console.log(`   - Login detected: ${loginDetected ? 'YES' : 'NO'}`);
    console.log(`   - li_at cookie: ${allCookies.some((c) => c.name === 'li_at') ? 'YES' : 'NO'}`);
    console.log(`   - Total cookies: ${allCookies.length}`);

    // Keep browser open for inspection
    await page.waitForTimeout(60000);
  } catch (error) {
    console.error('\n❌ ERROR:', error);
  } finally {
    await browser.close();
    console.log('\n🔒 Browser closed');
  }
}

// Run the test
testLinkedInLogin().catch(console.error);
