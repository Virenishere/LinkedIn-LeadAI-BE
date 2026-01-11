import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { prisma } from '../../db/prisma/client.js';

interface CatchupScrapeParams {
  accountId: string;
  tenantId: string;
}

interface AnniversaryData {
  linkedInId?: string;
  linkedInUrl?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  headline?: string;
  location?: string;
  company?: string;
  position?: string;
  avatarUrl?: string;
  sector?: string;
  anniversaryDate: Date;
  anniversaryType?: string;
  years?: number;
  isConnected: boolean;
}

export class CatchupScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;

  /* ================= INIT ================= */
  private async init(accountId: string, headed = false) {
    if (this.browser) {
      try {
        if (this.browser.isConnected()) {
          return;
        } else {
          this.browser = null;
          this.context = null;
        }
      } catch (error) {
        this.browser = null;
        this.context = null;
      }
    }

    console.log('🚀 Initializing browser for catchup scraping...');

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

    console.log(`🔍 Looking for cookies with accountId: ${accountId}`);
    const cookieRow = await prisma.linkedInCookies.findFirst({
      where: { linkedInAccountId: accountId, isActive: true },
      orderBy: { createdAt: 'desc' },
    });

    if (cookieRow?.cookies) {
      console.log(
        `🍪 Loading ${Array.isArray(cookieRow.cookies) ? cookieRow.cookies.length : 'unknown'} existing cookies`,
      );
      await this.context.addCookies(cookieRow.cookies as any[]);
      console.log('✅ Cookies loaded into browser context');
    } else {
      console.log(`⚠️ No existing cookies found for accountId: ${accountId}`);
    }
  }

  /* ================= SCRAPE CATCHUP PANEL ================= */
  async scrapeCatchup(params: CatchupScrapeParams): Promise<AnniversaryData[]> {
    try {
      const { accountId, tenantId } = params;

      // Check for cookies
      const cookieExists = await prisma.linkedInCookies.findFirst({
        where: { linkedInAccountId: accountId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!cookieExists) {
        throw new Error('No active LinkedIn cookies found. Please run setup first.');
      }

      console.log('🔍 Starting catchup panel scrape...');
      await this.init(accountId, false);
      const page = await this.context!.newPage();

      const anniversaries: AnniversaryData[] = [];

      // Navigate to LinkedIn catchup/network page
      // LinkedIn's catchup panel is typically at: https://www.linkedin.com/mynetwork/
      console.log('📂 Navigating to LinkedIn Network page...');
      await page.goto('https://www.linkedin.com/mynetwork/', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      // Wait for page to load and check if we're logged in
      await page.waitForTimeout(3000);
      
      // Check if we need to login (redirected to login page)
      const currentUrl = page.url();
      if (currentUrl.includes('/login') || currentUrl.includes('/checkpoint')) {
        throw new Error('Not logged in to LinkedIn. Please run setup session first.');
      }

      // Try to navigate to catchup/anniversary section
      // LinkedIn shows anniversaries in the feed or in a dedicated section
      console.log('🔍 Looking for catchup/anniversary content...');
      
      // Scroll to trigger lazy loading
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(2000);
      
      // Scroll back up
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(1000);

      // Try to find and click on catchup/anniversary section
      // LinkedIn often shows anniversaries in a sidebar or feed
      console.log('🔍 Looking for catchup/anniversary section...');

      // Intercept API responses that might contain anniversary data
      page.on('response', async (res) => {
        const url = res.url();
        
        // LinkedIn uses various API endpoints for network data
        if (
          url.includes('/voyager/api/') ||
          url.includes('/graphql') ||
          url.includes('/feed/') ||
          url.includes('/network/')
        ) {
          try {
            const json = await res.json();
            
            // Look for anniversary data in various response structures
            const processAnniversaryData = (data: any) => {
              // Check for different LinkedIn API response structures
              const elements = data?.elements || data?.data?.elements || data?.included || [];
              
              for (const item of elements) {
                // Look for anniversary-related data
                // LinkedIn typically includes anniversary info in feed updates or network updates
                if (
                  item.$type === 'com.linkedin.voyager.feed.render.UpdateV2' ||
                  item.updateMetadata?.updateType === 'CONNECTION_ANNIVERSARY' ||
                  item.actor?.entityUrn ||
                  item.actor?.miniProfile
                ) {
                  const actor = item.actor || item.miniProfile || item;
                  const headline = item.headline || actor.headline || actor.localizedHeadline;
                  const location = item.location || actor.locationName || actor.geoLocationName;
                  
                  // Extract anniversary date from various possible fields
                  let anniversaryDate: Date | null = null;
                  let anniversaryType = 'WORK_ANNIVERSARY';
                  let years: number | undefined;

                  // Try to extract date from different fields
                  if (item.created?.time) {
                    anniversaryDate = new Date(item.created.time);
                  } else if (item.timestamp) {
                    anniversaryDate = new Date(item.timestamp);
                  } else if (item.anniversaryDate) {
                    anniversaryDate = new Date(item.anniversaryDate);
                  }

                  // Extract years if available
                  if (item.years || item.anniversaryYears) {
                    years = item.years || item.anniversaryYears;
                  }

                  // Extract name
                  const firstName = actor.firstName || actor.localizedFirstName || 'Unknown';
                  const lastName = actor.lastName || actor.localizedLastName || '';
                  const fullName = `${firstName} ${lastName}`.trim() || actor.name || 'Unknown';

                  // Extract LinkedIn ID and URL
                  const publicIdentifier = actor.publicIdentifier || actor.username;
                  const linkedInId = actor.id || actor.entityUrn?.split(':').pop();
                  const linkedInUrl = publicIdentifier
                    ? `https://www.linkedin.com/in/${publicIdentifier}`
                    : null;

                  // Extract company/sector from headline or position
                  let company = null;
                  let sector = null;
                  if (headline) {
                    // Try to extract company from headline (e.g., "Software Engineer at Google")
                    const atMatch = headline.match(/at\s+([^,|]+)/i);
                    if (atMatch) {
                      company = atMatch[1].trim();
                    }
                    // Extract sector/industry if available
                    sector = item.industry || actor.industry || null;
                  }

                  // Extract position
                  const position = headline?.split(' at ')[0] || headline?.split(' | ')[0] || null;

                  // Check if connected
                  const isConnected = item.connectionStatus === 'CONNECTED' || 
                                     actor.connectionStatus === 'CONNECTED' ||
                                     item.isConnected === true;

                  if (anniversaryDate && fullName !== 'Unknown') {
                    anniversaries.push({
                      linkedInId: linkedInId || publicIdentifier,
                      linkedInUrl,
                      firstName,
                      lastName,
                      fullName,
                      headline,
                      location,
                      company,
                      position,
                      avatarUrl: actor.profilePicture?.displayImage || actor.profileImage || null,
                      sector,
                      anniversaryDate,
                      anniversaryType,
                      years,
                      isConnected,
                    });
                  }
                }
              }
            };

            processAnniversaryData(json);
          } catch (err: any) {
            // Silently ignore JSON parse errors for non-JSON responses
            if (!err.message.includes('Unexpected token')) {
              console.warn('⚠️ Failed to parse API response:', err.message);
            }
          }
        }
      });

      // Also try to scrape from DOM using Playwright selectors
      console.log('🔍 Attempting DOM-based scraping with Playwright...');
      await page.waitForTimeout(5000); // Wait for content to load

      // Try multiple selectors for anniversary/celebration cards
      const selectors = [
        '[data-test-id*="anniversary"]',
        '[class*="anniversary"]',
        '[class*="celebration"]',
        '.feed-update-v2',
        '[data-test-id*="celebration"]',
        'div[class*="update-components"]',
      ];

      let anniversaryCards: any[] = [];
      
      for (const selector of selectors) {
        try {
          const cards = await page.$$(selector);
          if (cards.length > 0) {
            console.log(`✅ Found ${cards.length} elements with selector: ${selector}`);
            
            for (const card of cards.slice(0, 20)) { // Limit to first 20 to avoid timeout
              try {
                const text = await card.textContent();
                if (!text) continue;
                
                // Look for anniversary indicators
                if (
                  text.toLowerCase().includes('anniversary') ||
                  text.toLowerCase().includes('celebrating') ||
                  text.toLowerCase().includes('year')
                ) {
                  // Try to extract name
                  const nameMatch = text.match(/([A-Z][a-z]+ [A-Z][a-z]+)/);
                  const yearMatch = text.match(/(\d+)\s*(?:year|yr|anniversary)/i);
                  
                  if (nameMatch) {
                    anniversaryCards.push({
                      name: nameMatch[1],
                      years: yearMatch ? parseInt(yearMatch[1]) : null,
                      text: text.substring(0, 200),
                    });
                  }
                }
              } catch (e) {
                // Skip this card
              }
            }
          }
        } catch (e) {
          // Selector not found, continue
        }
      }

      console.log(`📊 Found ${anniversaries.length} anniversaries from API, ${anniversaryCards.length} from DOM`);

      // Wait a bit more for additional API responses
      await page.waitForTimeout(10000);

      // Scroll to load more content
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(3000);

      // Scroll back up
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(2000);

      console.log(`✅ Total anniversaries collected: ${anniversaries.length}`);

      // Store anniversaries in database
      await this.storeAnniversaries(tenantId, accountId, anniversaries);

      await page.close();
      await this.close();

      return anniversaries;
    } catch (error) {
      console.error('❌ Catchup scrape error:', error);
      await this.close();
      throw error;
    }
  }

  /* ================= STORE ANNIVERSARIES ================= */
  private async storeAnniversaries(
    tenantId: string,
    accountId: string,
    anniversaries: AnniversaryData[],
  ) {
    console.log(`💾 Storing ${anniversaries.length} anniversaries...`);
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const ann of anniversaries) {
      try {
        // Check if anniversary already exists
        const existing = await prisma.catchupAnniversary.findFirst({
          where: {
            tenantId,
            linkedInId: ann.linkedInId || undefined,
            anniversaryDate: ann.anniversaryDate,
          },
        });

        if (existing) {
          // Update existing record
          await prisma.catchupAnniversary.update({
            where: { id: existing.id },
            data: {
              firstName: ann.firstName,
              lastName: ann.lastName,
              fullName: ann.fullName,
              headline: ann.headline,
              location: ann.location,
              company: ann.company,
              position: ann.position,
              avatarUrl: ann.avatarUrl,
              sector: ann.sector,
              anniversaryType: ann.anniversaryType,
              years: ann.years,
              isConnected: ann.isConnected,
              linkedInUrl: ann.linkedInUrl,
            },
          });
          updated++;
        } else {
          // Create new record
          await prisma.catchupAnniversary.create({
            data: {
              tenantId,
              linkedInAccountId: accountId,
              linkedInId: ann.linkedInId,
              linkedInUrl: ann.linkedInUrl,
              firstName: ann.firstName,
              lastName: ann.lastName,
              fullName: ann.fullName,
              headline: ann.headline,
              location: ann.location,
              company: ann.company,
              position: ann.position,
              avatarUrl: ann.avatarUrl,
              sector: ann.sector,
              anniversaryDate: ann.anniversaryDate,
              anniversaryType: ann.anniversaryType || 'WORK_ANNIVERSARY',
              years: ann.years,
              isConnected: ann.isConnected,
              connectionStatus: ann.isConnected ? 'CONNECTED' : 'NOT_CONNECTED',
              source: 'LINKEDIN_CATCHUP',
            },
          });
          created++;
        }
      } catch (err: any) {
        console.warn(`⚠️ Failed to store anniversary for ${ann.fullName}:`, err.message);
        skipped++;
      }
    }

    console.log(`📊 Summary: Created: ${created}, Updated: ${updated}, Skipped: ${skipped}`);
  }

  /* ================= CLEANUP ================= */
  private async close() {
    try {
      if (this.context) {
        await this.context.close().catch(() => {});
        this.context = null;
      }
      if (this.browser) {
        await this.browser.close().catch(() => {});
        this.browser = null;
      }
    } catch (error) {
      console.error('⚠️ Error closing browser:', error);
      this.browser = null;
      this.context = null;
    }
  }
}

export const catchupScraper = new CatchupScraper();
