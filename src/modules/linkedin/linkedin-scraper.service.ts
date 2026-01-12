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

    this.browser = await chromium.launch({
      headless: !headed,
      slowMo: headed ? 80 : 0,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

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
    await this.init(accountId, true);

    const page = await this.context!.newPage();
    await page.goto('https://www.linkedin.com/login', {
      waitUntil: 'domcontentloaded',
    });

    await page.waitForURL('**/feed/**', { timeout: 5 * 60 * 1000 });
    await page.goto('https://www.linkedin.com/sales/search/people');
    await page.waitForTimeout(15000);

    const cookies = await this.context!.cookies();

    await prisma.linkedInCookies.updateMany({
      where: { linkedInAccountId: accountId },
      data: { isActive: false },
    });

    await prisma.linkedInCookies.create({
      data: { linkedInAccountId: accountId, cookies },
    });

<<<<<<< HEAD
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
      } catch (error: any) {
        if (error.message.includes('Login timeout')) {
          throw error;
        }
        // If it's a different error, check one more time
        const cookies = await this.context!.cookies();
        const hasLiAt = cookies.some((cookie) => cookie.name === 'li_at');
        if (!hasLiAt) {
          console.error('❌ Login timeout - li_at cookie not found');
          throw new Error('Login timeout: Could not detect li_at cookie. Please try again.');
        }
        console.log('✅ Login detected (li_at cookie found after error)');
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
      console.log(`🔄 Deactivating old cookies for accountId: ${linkedInAccountId}`);
      const deactivated = await prisma.linkedInCookies.updateMany({
        where: { linkedInAccountId },
        data: { isActive: false },
      });
      console.log(`✅ Deactivated ${deactivated.count} old cookie records`);

      // Save new cookies
      console.log(`💾 Saving cookies for accountId: ${linkedInAccountId}`);
      // Convert Playwright Cookie[] to JSON-compatible format
      const cookiesJson = JSON.parse(JSON.stringify(cookies)) as Prisma.InputJsonValue;
      const savedCookie = await prisma.linkedInCookies.create({
        data: {
          linkedInAccountId,
          cookies: cookiesJson,
          isActive: true,
        },
      });

      // Verify cookies were saved by querying with accountId
      // Add a small delay to ensure DB transaction is committed
      await new Promise((resolve) => setTimeout(resolve, 500));

      const verifyCookie = await prisma.linkedInCookies.findFirst({
        where: { linkedInAccountId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });

      if (verifyCookie) {
        console.log(`✅ Cookies saved and verified for accountId: ${linkedInAccountId}`);
        console.log(`📝 Cookie record ID: ${verifyCookie.id}, Created: ${verifyCookie.createdAt}`);
      } else {
        console.error(
          `❌ Cookies saved but verification failed for accountId: ${linkedInAccountId}`,
        );
        // Try to find any cookies with this accountId (even inactive)
        const anyCookie = await prisma.linkedInCookies.findFirst({
          where: { linkedInAccountId },
          orderBy: { createdAt: 'desc' },
        });
        if (anyCookie) {
          console.error(`⚠️ Found cookie record but isActive=${anyCookie.isActive}`);
        }
      }

      await page.close();
      await this.close();

      return true;
    } catch (error) {
      console.error('❌ Setup session error:', error);
      await this.close();
      throw error;
    }
=======
    await page.close();
    await this.close();
    return true;
>>>>>>> 30e5faec5e03a11069b1f98bf77604f64410d3ba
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
