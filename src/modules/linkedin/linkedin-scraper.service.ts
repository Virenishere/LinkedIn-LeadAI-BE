import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { prisma } from '../../db/prisma/client.js';
import type { ProspectStatus } from '../../types/prisma.js';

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

    console.log('🚀 Initializing browser for accountId:', accountId);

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
      console.error('❌ No cookies found for accountId:', accountId);
      throw new Error('No active LinkedIn cookies found. Run setup first at POST /api/v1/unipile/linkedin/sales/setup');
    }

    console.log('✅ Found cookies, adding to browser context');
    await this.context.addCookies(cookieRow.cookies as any[]);
  }

  /* ================= ONE-TIME SETUP ================= */
  async setupSession(linkedInAccountId: string): Promise<boolean> {
    await this.init(linkedInAccountId, true);

    const page = await this.context!.newPage();
    await page.goto('https://www.linkedin.com/login', {
      waitUntil: 'domcontentloaded',
    });

    console.log('\n➡ LOGIN MANUALLY → OPEN SALES NAV → WAIT\n');

    await page.waitForURL('**/feed/**', { timeout: 5 * 60 * 1000 });

    await page.goto('https://www.linkedin.com/sales/search/people', {
      waitUntil: 'networkidle',
    });

    await page.waitForTimeout(15000);

    const cookies = await this.context!.cookies();

    await prisma.linkedInCookies.updateMany({
      where: { linkedInAccountId },
      data: { isActive: false },
    });

    await prisma.linkedInCookies.create({
      data: {
        linkedInAccountId,
        cookies,
      },
    });

    await page.close();
    await this.close();

    return true;
  }

  /* ================= SCRAPE ================= */
  async scrape(filters: SalesNavFilters) {
    console.log('🔍 Starting scrape with filters:', filters);
    
    await this.init(filters.accountId, false);
    const page = await this.context!.newPage();

    const collected: any[] = [];

    /* 🔥 INTERCEPT GRAPHQL / XHR */
    page.on('response', async (response) => {
      const url = response.url();

      if (url.includes('/voyager/api/graphql') || url.includes('/salesApi/salesSearch')) {
        console.log('📡 Intercepted API call:', url);
        try {
          const json = await response.json();
          console.log('📦 Response data structure:', Object.keys(json));

          const elements =
            json?.data?.searchDashClustersByAll?.elements ||
            json?.data?.searchDashResultsByAll?.elements ||
            [];

          console.log(`✅ Found ${elements.length} elements in response`);

          for (const el of elements) {
            const item = el?.items?.[0]?.entityResult;
            if (!item?.publicIdentifier) continue;

            const prospect = {
              linkedInId: item.publicIdentifier,
              linkedInUrl: `https://www.linkedin.com/in/${item.publicIdentifier}`,
              fullName: item.title?.text,
              firstName: item.firstName,
              lastName: item.lastName,
              headline: item.primarySubtitle?.text,
              location: item.secondarySubtitle?.text,
            };
            
            collected.push(prospect);
            console.log('👤 Collected prospect:', prospect.fullName || prospect.linkedInId);
          }
        } catch (err) {
          console.error('❌ Error parsing response:', err);
        }
      }
    });

    const searchUrl = `https://www.linkedin.com/sales/search/people?keywords=${encodeURIComponent(
      filters.keywords,
    )}`;

    console.log('🌐 Navigating to:', searchUrl);
    await page.goto(searchUrl, { waitUntil: 'networkidle' });
    
    console.log('⏳ Waiting for XHR responses...');
    await page.waitForTimeout(20000);

    console.log(`📊 Total collected before dedup: ${collected.length}`);
    
    const unique = Array.from(new Map(collected.map((p) => [p.linkedInId, p])).values()).slice(
      0,
      filters.limit || 25,
    );

    console.log(`🎯 Unique prospects to store: ${unique.length}`);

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
