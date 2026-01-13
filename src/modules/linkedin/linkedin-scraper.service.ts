import { chromium, Browser, BrowserContext } from 'playwright';
import { prisma } from '../../db/prisma/client.js';
import type { ProspectStatus } from '../../types/prisma.js';
import { Prisma } from '../../generated/prisma/index.js';

interface SalesNavFilters {
  keywords: string;
  limit?: number;
  tenantId: string;
  accountId: string;
}

class LinkedInSalesNavigatorScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;

  /* ================= INIT ================= */
  private async init(accountId: string, headed = false) {
    if (this.browser) return;

    try {
      this.browser = await chromium.launch({
        headless: !headed,
        slowMo: headed ? 80 : 0,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
    } catch (error: any) {
      if (error.message?.includes('Executable doesn\'t exist') || error.message?.includes('chromium_headless_shell')) {
        console.error('❌ Playwright browser installation error:', error.message);
        console.log('📦 Attempting to install browsers at runtime...');
        
        // Try to install browsers at runtime
        try {
          const { execSync } = await import('child_process');
          console.log('🔧 Running: npx playwright install chromium chromium-headless-shell');
          execSync('npx playwright install chromium chromium-headless-shell', {
            stdio: 'inherit',
            timeout: 300000, // 5 minutes
            env: {
              ...process.env,
              PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '0',
            },
          });
          console.log('✅ Browsers installed! Retrying launch...');
          
          // Retry launching - try headless shell first, then fallback to regular chromium
          try {
            this.browser = await chromium.launch({
              headless: !headed,
              slowMo: headed ? 80 : 0,
              args: ['--no-sandbox', '--disable-setuid-sandbox'],
            });
          } catch (retryError: any) {
            // If headless shell still fails, try forcing regular chromium
            if (retryError.message?.includes('chromium_headless_shell') && !headed) {
              console.warn('⚠️  chromium-headless-shell not available, trying regular chromium...');
              try {
                // Force use of regular chromium by specifying executable path
                const chromiumPath = chromium.executablePath('chromium');
                if (chromiumPath) {
                  this.browser = await chromium.launch({
                    executablePath: chromiumPath,
                    headless: true,
                    args: ['--no-sandbox', '--disable-setuid-sandbox'],
                  });
                  console.log('✅ Using regular chromium as fallback');
                } else {
                  throw retryError;
                }
              } catch (fallbackError) {
                throw retryError; // Throw original error
              }
            } else {
              throw retryError;
            }
          }
        } catch (installError: any) {
          const helpfulMessage = 
            'Playwright browsers are not installed and runtime installation failed.\n' +
            'Error: ' + installError.message + '\n' +
            'Please ensure the build script runs: npm run playwright:install\n' +
            'Or manually run: npx playwright install chromium chromium-headless-shell';
          
          console.error('❌ Runtime browser installation failed:', installError.message);
          throw new Error(helpfulMessage);
        }
      } else {
        throw error;
      }
    }

    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    });

    const cookieRow = await prisma.linkedInCookies.findFirst({
      where: { linkedInAccountId: accountId, isActive: true },
      orderBy: { createdAt: 'desc' },
    });

    if (!cookieRow?.cookies) {
      throw new Error('No active LinkedIn cookies found');
    }

    await this.context.addCookies(cookieRow.cookies as any[]);
  }

  /* ================= SETUP ================= */
  async setupSession(accountId: string): Promise<boolean> {
    try {
      await this.init(accountId, true);

      const page = await this.context!.newPage();
      await page.goto('https://www.linkedin.com/login', {
        waitUntil: 'domcontentloaded',
      });

      // Wait for login with polling for li_at cookie
      console.log('⏳ Waiting for login...');
      const maxWaitTime = 5 * 60 * 1000; // 5 minutes
      const checkInterval = 2000; // Check every 2 seconds
      const startTime = Date.now();
      let loginDetected = false;

<<<<<<< HEAD
      while (Date.now() - startTime < maxWaitTime) {
        // Check context cookies directly (more reliable than document.cookie)
        const cookies = await this.context!.cookies();
        const hasLiAt = cookies.some((cookie) => cookie.name === 'li_at');

        if (hasLiAt) {
          console.log('✅ Login detected (li_at cookie found)');
          loginDetected = true;
          break;
        }

        await page.waitForTimeout(checkInterval);
      }

      if (!loginDetected) {
        console.error('❌ Login timeout - li_at cookie not found');
        throw new Error('Login timeout: Could not detect li_at cookie. Please try again.');
      }

      // Navigate to Sales Navigator
      console.log('🔄 Navigating to Sales Navigator...');
      try {
        await page.goto('https://www.linkedin.com/sales/home', {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
      } catch (error) {
        console.warn('⚠️ Sales Nav navigation issue, but continuing...');
      }

      // Wait for page to settle
      await page.waitForTimeout(5000);

      // Save cookies
      const cookies = await this.context!.cookies();

      if (cookies.length === 0) {
        throw new Error('No cookies captured. Login may have failed.');
      }

      console.log(`🍪 Captured ${cookies.length} cookies`);

      // Deactivate old cookies
      console.log(`🔄 Deactivating old cookies for accountId: ${accountId}`);
      const deactivated = await prisma.linkedInCookies.updateMany({
        where: { linkedInAccountId: accountId },
        data: { isActive: false },
      });
      console.log(`✅ Deactivated ${deactivated.count} old cookie records`);

      // Save new cookies
      console.log(`💾 Saving cookies for accountId: ${accountId}`);
      // Convert Playwright Cookie[] to JSON-compatible format
      const cookiesJson = JSON.parse(JSON.stringify(cookies)) as Prisma.InputJsonValue;
      const savedCookie = await prisma.linkedInCookies.create({
        data: {
          linkedInAccountId: accountId,
          cookies: cookiesJson,
          isActive: true,
        },
      });

      // Verify cookies were saved by querying with accountId
      // Add a small delay to ensure DB transaction is committed
      await new Promise((resolve) => setTimeout(resolve, 500));

      const verifyCookie = await prisma.linkedInCookies.findFirst({
        where: { linkedInAccountId: accountId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });

      if (verifyCookie) {
        console.log(`✅ Cookies saved and verified for accountId: ${accountId}`);
        console.log(`📝 Cookie record ID: ${verifyCookie.id}, Created: ${verifyCookie.createdAt}`);
      } else {
        console.error(
          `❌ Cookies saved but verification failed for accountId: ${accountId}`,
        );
        // Try to find any cookies with this accountId (even inactive)
        const anyCookie = await prisma.linkedInCookies.findFirst({
          where: { linkedInAccountId: accountId },
          orderBy: { createdAt: 'desc' },
        });
        if (anyCookie) {
          console.error(`⚠️ Found cookie record but isActive=${anyCookie.isActive}`);
        }
      }

      await page.close();
      await this.close();

      return true;
    } catch (error: any) {
      if (error.message?.includes('Login timeout')) {
        console.error('❌ Setup session error:', error);
        await this.close();
        throw error;
      }
      // If it's a different error, check one more time
      const cookies = await this.context!.cookies();
      const hasLiAt = cookies.some((cookie) => cookie.name === 'li_at');
      if (!hasLiAt) {
        console.error('❌ Login timeout - li_at cookie not found');
        await this.close();
        throw new Error('Login timeout: Could not detect li_at cookie. Please try again.');
      }
      console.log('✅ Login detected (li_at cookie found after error)');
      await this.close();
      throw error;
    }
=======
    const cookies = await this.context!.cookies();

    await prisma.linkedInCookies.updateMany({
      where: { linkedInAccountId: accountId },
      data: { isActive: false },
    });

    await prisma.linkedInCookies.create({
      data: {
        linkedInAccountId: accountId,
        cookies: JSON.parse(JSON.stringify(cookies)) as Prisma.InputJsonValue,
      },
    });

    await page.close();
    await this.close();
    return true;
>>>>>>> 030a69513f52de70eb78a8b6f7018225474d04f6
  }

  /* ================= SCRAPE ================= */
  async scrape(filters: SalesNavFilters) {
    await this.init(filters.accountId, false);
    const page = await this.context!.newPage();

    const collected: any[] = [];

    page.on('response', async (response) => {
      const url = response.url();

      if (
        !url.includes('/voyager/api/graphql') &&
        !url.includes('/salesApi/salesSearch') &&
        !url.includes('/salesApi/graphql')
      ) {
        return;
      }

      try {
        const json = await response.json();

        let elements: any[] = [];

        if (json?.data?.searchDashClustersByAll?.elements) {
          elements = json.data.searchDashClustersByAll.elements;
        } else if (json?.data?.searchDashResultsByAll?.elements) {
          elements = json.data.searchDashResultsByAll.elements;
        } else if (Array.isArray(json?.included)) {
          elements = json.included;
        } else if (Array.isArray(json?.data?.elements)) {
          elements = json.data.elements;
        }

        for (const el of elements) {
          const entity = el?.items?.[0]?.entityResult || el?.entityResult || el?.entity || el;

          const publicIdentifier =
            entity?.publicIdentifier ||
            entity?.publicIdentifierString ||
            entity?.entity?.publicIdentifier ||
            entity?.trackingUrn?.split(':').pop();

          if (!publicIdentifier) continue;

          collected.push({
            linkedInId: publicIdentifier,
            linkedInUrl: `https://www.linkedin.com/in/${publicIdentifier}`,
            fullName:
              entity?.title?.text || `${entity?.firstName || ''} ${entity?.lastName || ''}`.trim(),
            firstName: entity?.firstName,
            lastName: entity?.lastName,
            headline: entity?.primarySubtitle?.text || entity?.headline,
            location: entity?.secondarySubtitle?.text || entity?.location,
          });
        }
      } catch {}
    });

    const searchUrl = `https://www.linkedin.com/sales/search/people?keywords=${encodeURIComponent(
      filters.keywords,
    )}`;

    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });

    // 🔥 REQUIRED: trigger result loading
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, 1200);
      await page.waitForTimeout(3000);
    }

    const unique = Array.from(new Map(collected.map((p) => [p.linkedInId, p])).values()).slice(
      0,
      filters.limit || 25,
    );

    await this.store(filters, unique);

    await page.close();
    await this.close();

    return unique;
  }

  /* ================= STORE ================= */
  private async store(filters: SalesNavFilters, prospects: any[]) {
    for (const p of prospects) {
      const exists = await prisma.prospect.findFirst({
        where: {
          tenantId: filters.tenantId,
          linkedInUrl: p.linkedInUrl,
        },
      });

      if (exists) continue;

      await prisma.prospect.create({
        data: {
          tenantId: filters.tenantId,
          linkedInAccountId: filters.accountId,
          linkedInUrl: p.linkedInUrl,
          linkedInId: p.linkedInId,
          firstName: p.firstName,
          lastName: p.lastName,
          fullName: p.fullName,
          headline: p.headline,
          location: p.location,
          status: 'SCRAPED' as ProspectStatus,
          source: 'SALES_NAV_PLAYWRIGHT',
          tags: [],
          painPoints: [],
          interests: [],
        },
      });
    }
  }

  /* ================= CLEANUP ================= */
  private async close() {
    await this.browser?.close().catch(() => {});
    this.browser = null;
    this.context = null;
  }
}

export const linkedInSalesNavScraper = new LinkedInSalesNavigatorScraper();
