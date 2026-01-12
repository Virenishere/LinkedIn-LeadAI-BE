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
      data: {
        linkedInAccountId: accountId,
        cookies: JSON.parse(JSON.stringify(cookies)) as Prisma.InputJsonValue,
      },
    });

    await page.close();
    await this.close();
    return true;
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
