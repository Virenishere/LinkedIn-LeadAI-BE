import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { prisma } from '../../db/prisma/client.js';
import { unipileConfig } from '../../config/unipile.js';
import axios from 'axios';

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
  private currentAccountId: string | null = null;

  /* ================= INIT ================= */
  private async init(accountId: string, headed = false) {
    // Reuse browser only for the same LinkedIn account; otherwise recreate so cookies are correct.
    if (this.browser) {
      try {
        if (this.browser.isConnected() && this.currentAccountId === accountId) {
          return;
        }
      } catch (error) {
        // ignore
      }
      await this.close();
    }

    console.log('🚀 Initializing browser for catchup scraping...');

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
                const chromiumPath = chromium.executablePath();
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

    console.log(`🔍 Looking for cookies with accountId: ${accountId}`);
    const cookieRow = await prisma.linkedInCookies.findFirst({
      where: { linkedInAccountId: accountId, isActive: true },
      orderBy: { createdAt: 'desc' },
    });

    if (cookieRow?.cookies) {
      const cookies = Array.isArray(cookieRow.cookies) ? cookieRow.cookies : [];
      console.log(`🍪 Loading ${cookies.length} existing cookies`);

      // Validate cookies before adding
      const validCookies = cookies.filter((c: any) => c && c.name && c.value);
      console.log(`✅ Found ${validCookies.length} valid cookies out of ${cookies.length}`);

      // Normalize cookies to ensure Playwright can apply them reliably
      const normalizedCookies = validCookies.map((cookie: any) => {
        const sameSite =
          cookie.sameSite === 'Strict' || cookie.sameSite === 'Lax' || cookie.sameSite === 'None'
            ? cookie.sameSite
            : 'None';

        return {
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain || '.linkedin.com',
          path: cookie.path || '/',
          expires: typeof cookie.expires === 'number' ? cookie.expires : -1,
          httpOnly: cookie.httpOnly || false,
          secure: cookie.secure !== undefined ? cookie.secure : true,
          sameSite,
        };
      });

      // Check for critical cookies
      const hasLiAt = normalizedCookies.some((c: any) => c.name === 'li_at');
      const hasJSESSIONID = normalizedCookies.some((c: any) => c.name === 'JSESSIONID');
      console.log(`🍪 Cookie validation: li_at=${hasLiAt}, JSESSIONID=${hasJSESSIONID}`);

      if (!hasLiAt) {
        console.warn('⚠️ WARNING: li_at cookie not found! Login may fail.');
      }

      // Establish LinkedIn domain context before setting cookies
      const tempPage = await this.context.newPage();
      try {
        await tempPage.goto('https://www.linkedin.com', {
          waitUntil: 'domcontentloaded',
          timeout: 15000,
        });
        await tempPage.waitForTimeout(1000);
      } catch (err) {
        console.warn('⚠️ Could not pre-navigate to LinkedIn.com, continuing anyway...');
      } finally {
        await tempPage.close().catch(() => {});
      }

      await this.context.addCookies(normalizedCookies as any[]);
      console.log('✅ Cookies loaded into browser context');

      // Verify cookies were added (especially li_at)
      const contextCookies = await this.context.cookies();
      const hasLiAtInContext = contextCookies.some((c) => c.name === 'li_at');
      console.log(`✅ Verified: ${contextCookies.length} cookies in browser context (li_at=${hasLiAtInContext})`);

      if (!hasLiAtInContext) {
        throw new Error('Failed to load li_at cookie into browser context. Please run setup session again.');
      }

      this.currentAccountId = accountId;
    } else {
      throw new Error(`No existing cookies found for accountId: ${accountId}. Please run setup session first.`);
    }
  }

  /* ================= SCRAPE CATCHUP PANEL ================= */
  async scrapeCatchup(params: CatchupScrapeParams): Promise<AnniversaryData[]> {
    try {
      const { accountId, tenantId } = params;

      // Check for cookies - first check active, then check any cookies for this account
      const cookieExists = await prisma.linkedInCookies.findFirst({
        where: { linkedInAccountId: accountId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!cookieExists) {
        // Check if there are any cookies (even inactive) for this account
        const anyCookies = await prisma.linkedInCookies.findFirst({
          where: { linkedInAccountId: accountId },
          orderBy: { createdAt: 'desc' },
        });

        // Check if the account exists
        const account = await prisma.linkedInAccount.findFirst({
          where: { id: accountId },
        });

        let errorMessage = 'No active LinkedIn cookies found for this account.\n\n';
        
        if (anyCookies) {
          errorMessage += `⚠️ Found inactive cookies (created: ${anyCookies.createdAt}). Cookies may have expired.\n`;
        }
        
        if (!account) {
          errorMessage += `❌ LinkedIn account not found with ID: ${accountId}\n`;
        }
        
        errorMessage += '\n📋 To fix this:\n';
        errorMessage += '1. Call POST /api/v1/unipile/linkedin/sales/setup with your accountId\n';
        errorMessage += '2. A browser window will open\n';
        errorMessage += '3. Log into LinkedIn manually\n';
        errorMessage += '4. Wait for cookies to be saved\n';
        errorMessage += '5. Then try scraping again\n';
        
        throw new Error(errorMessage);
      }
      
      console.log(`✅ Found active cookies for accountId: ${accountId} (created: ${cookieExists.createdAt})`);

      console.log('🔍 Starting catchup panel scrape...');
      await this.init(accountId, false);
      const page = await this.context!.newPage();

      const anniversaries: AnniversaryData[] = [];

      const normalizeToDay = (d: Date) => {
        const nd = new Date(d);
        nd.setHours(0, 0, 0, 0);
        return nd;
      };

      // Set up API response interceptor ASAP (so we catch initial page-load calls too)
      console.log('🔍 Setting up API response interceptor (pre-navigation)...');
      let apiResponseCount = 0;
      let anniversaryApiCount = 0;

      const maybeAddAnniversaryFromObject = (obj: any) => {
        if (!obj || typeof obj !== 'object') return;

        const updateType = obj.updateMetadata?.updateType || obj.updateType;
        const typeStr = String(obj.$type || '').toLowerCase();
        const isCelebration =
          updateType === 'CONNECTION_ANNIVERSARY' ||
          updateType === 'MEMBER_BIRTHDAY' ||
          typeStr.includes('anniversary') ||
          typeStr.includes('birthday') ||
          obj.anniversaryDate ||
          obj.anniversaryYears ||
          obj.years ||
          obj.birthday;

        if (!isCelebration) return;

        const actor = obj.actor || obj.miniProfile || obj.entity || obj;

        const firstName = actor.firstName || actor.localizedFirstName || '';
        const lastName = actor.lastName || actor.localizedLastName || '';
        const fullName = `${firstName} ${lastName}`.trim() || actor.name || '';
        if (!fullName || fullName === 'Unknown') return;

        const headline =
          obj.headline ||
          actor.headline ||
          actor.localizedHeadline ||
          actor.title?.text ||
          obj.primarySubtitle?.text ||
          '';
        const location =
          obj.location ||
          actor.locationName ||
          actor.geoLocationName ||
          obj.secondarySubtitle?.text ||
          '';

        // Determine the type based on update metadata or text content
        let anniversaryType: string = 'WORK_ANNIVERSARY';
        const headlineText = String(headline || '').toLowerCase();
        const objText = JSON.stringify(obj).toLowerCase();
        
        if (
          updateType === 'MEMBER_BIRTHDAY' ||
          typeStr.includes('birthday') ||
          obj.birthday ||
          headlineText.includes('birthday') ||
          headlineText.includes('happy birthday') ||
          objText.includes('"birthday"') ||
          (headlineText.includes('celebrate') && headlineText.includes('today'))
        ) {
          anniversaryType = 'BIRTHDAY';
        } else if (
          updateType === 'CONNECTION_ANNIVERSARY' ||
          typeStr.includes('anniversary') ||
          obj.anniversaryYears ||
          headlineText.includes('work anniversary') ||
          headlineText.includes('completed') && headlineText.includes('year') ||
          headlineText.includes('anniversary') && headlineText.includes('at')
        ) {
          anniversaryType = 'WORK_ANNIVERSARY';
        }

        let years: number | undefined;
        if (obj.years || obj.anniversaryYears) {
          years = obj.years || obj.anniversaryYears;
        } else if (typeof headline === 'string') {
          const yearMatch = headline.match(/(\d+)(?:st|nd|rd|th)?\s*(?:year|yr|anniversary)/i);
          if (yearMatch) years = parseInt(yearMatch[1]);
        }

        let anniversaryDate: Date | null = null;
        if (obj.anniversaryDate) {
          anniversaryDate = new Date(obj.anniversaryDate);
        } else if (obj.created?.time) {
          anniversaryDate = new Date(obj.created.time);
        } else if (obj.timestamp) {
          anniversaryDate = new Date(obj.timestamp);
        } else if (obj.createdAt) {
          anniversaryDate = new Date(obj.createdAt);
        }
        const finalDate = normalizeToDay(anniversaryDate || new Date());

        const publicIdentifier =
          actor.publicIdentifier ||
          actor.username ||
          actor.entityUrn?.split(':').pop()?.split(',')[0];
        const linkedInId = actor.id || actor.entityUrn?.split(':').pop();
        const linkedInUrl = publicIdentifier
          ? `https://www.linkedin.com/in/${publicIdentifier}`
          : linkedInId
            ? `https://www.linkedin.com/in/${linkedInId}`
            : undefined;

        const sector = obj.industry || actor.industry || null;
        let company: string | null = null;
        if (typeof headline === 'string') {
          const atMatch = headline.match(/\bat\s+([^,|•]+)/i);
          if (atMatch) company = atMatch[1].trim();
        }
        const position =
          typeof headline === 'string'
            ? headline.split(' at ')[0]?.split(' | ')[0]?.trim() || null
            : null;

        const isConnected =
          obj.connectionStatus === 'CONNECTED' ||
          actor.connectionStatus === 'CONNECTED' ||
          obj.isConnected === true ||
          actor.isConnected === true;

        const existing = anniversaries.find(
          (a) =>
            (a.linkedInId && a.linkedInId === (linkedInId || publicIdentifier)) ||
            (a.fullName === fullName && a.anniversaryDate.toDateString() === finalDate.toDateString()),
        );
        if (existing) return;

        anniversaries.push({
          linkedInId: linkedInId || publicIdentifier,
          linkedInUrl,
          firstName: firstName || fullName.split(' ')[0] || '',
          lastName: lastName || fullName.split(' ').slice(1).join(' ') || '',
          fullName,
          headline: headline || null,
          location: location || null,
          company,
          position,
          avatarUrl:
            actor.profilePicture?.displayImage ||
            actor.profileImage ||
            actor.profilePicture?.displayImageUrl ||
            null,
          sector,
          anniversaryDate: finalDate,
          anniversaryType,
          years,
          isConnected,
        });

        console.log(
          `✅ [API] Found ${anniversaryType === 'BIRTHDAY' ? 'birthday' : 'work anniversary'}: ${fullName}${years ? ` - ${years} years` : ''}`,
        );
      };

      page.on('response', async (res) => {
        const url = res.url();
        apiResponseCount++;

        const isRelevant =
          url.includes('/voyager/api/') ||
          url.includes('/graphql') ||
          url.includes('/feed/') ||
          url.includes('/network/') ||
          url.includes('/catchup') ||
          url.includes('/anniversary') ||
          url.includes('/feedUpdates') ||
          url.includes('/updates');

        if (!isRelevant) return;
        anniversaryApiCount++;

        if (res.status() >= 400 && (url.includes('voyager') || url.includes('graphql'))) {
          console.warn(`⚠️ LinkedIn API response ${res.status()} for ${url.substring(0, 120)}...`);
        }

        if (url.includes('catchup') || url.includes('anniversary') || url.includes('feedUpdates')) {
          console.log(`📡 Relevant API call: ${url.substring(0, 120)}...`);
        }

        try {
          const json = await res.json();

          // Walk the JSON deeply (GraphQL/Voyager shapes vary a lot)
          const visited = new Set<any>();
          const walk = (node: any, depth = 0) => {
            if (!node || typeof node !== 'object' || depth > 6) return;
            if (visited.has(node)) return;
            visited.add(node);

            if (Array.isArray(node)) {
              for (const item of node) walk(item, depth + 1);
              return;
            }

            maybeAddAnniversaryFromObject(node);

            for (const v of Object.values(node)) {
              walk(v, depth + 1);
            }
          };

          walk(json, 0);
        } catch (err: any) {
          const ct = res.headers()?.['content-type'] || '';
          if (ct.includes('text/html') || ct.includes('text/plain')) {
            console.warn(`⚠️ Non-JSON LinkedIn response for ${url.substring(0, 120)}... content-type=${ct}`);
          }
        }
      });

      // Step 1: Navigate directly to LinkedIn catch-up/anniversary page
      const catchupUrl = 'https://www.linkedin.com/mynetwork/catch-up/all/';
      console.log(`📂 Navigating directly to catch-up/anniversary page: ${catchupUrl}`);
      
      try {
        await page.goto(catchupUrl, {
          waitUntil: 'networkidle',
          timeout: 60000, // Increased timeout to 60 seconds
        });
      } catch (error: any) {
        if (error.name === 'TimeoutError') {
          console.warn('⚠️ Navigation timeout, but page may have loaded. Continuing...');
          // Page might still be usable even if timeout occurred
        } else {
          throw error;
        }
      }

      // Wait for page to load and check if we're actually on LinkedIn
      await page.waitForTimeout(5000);
      
      // Verify we're on LinkedIn (not login page)
      const currentUrlAfterNav = page.url();
      console.log('📍 Current URL after navigation:', currentUrlAfterNav);
      
      // Check if we need to login (redirected to login page)
      if (currentUrlAfterNav.includes('/login') || currentUrlAfterNav.includes('/checkpoint')) {
        throw new Error('Not logged in to LinkedIn. Please run setup session first.');
      }

      // Check if we're on the catch-up page
      if (!currentUrlAfterNav.includes('catch-up') && !currentUrlAfterNav.includes('catchup')) {
        console.warn(`⚠️ Not on catch-up page. Current URL: ${currentUrlAfterNav}`);
        console.log('🔄 Trying to navigate to catch-up page again...');
        try {
          await page.goto(catchupUrl, {
            waitUntil: 'domcontentloaded',
            timeout: 60000,
          });
          await page.waitForTimeout(3000);
          console.log(`📍 After retry, URL: ${page.url()}`);
        } catch (e) {
          console.warn('⚠️ Second navigation attempt failed, but continuing...');
        }
      }

      console.log('✅ Successfully navigated to catch-up/anniversary page');

      // Step 2: Verify we're logged in and on the catch-up page
      console.log('🔍 Verifying login status and page content...');
      try {
        // Wait for catch-up page content to appear
        await page.waitForSelector('body', { timeout: 10000 });
        console.log('✅ Page loaded, checking for catch-up content...');
        
        // Check if we see login indicators
        const pageContent = await page.textContent('body') || '';
        const isLoggedIn = !pageContent.includes('Sign in') && 
                          !page.url().includes('/login') &&
                          !page.url().includes('/checkpoint');
        
        if (!isLoggedIn) {
          throw new Error('Not logged in. Cookies may be invalid or expired.');
        }
        console.log('✅ Confirmed: User is logged in');
        
        // Check if we can see anniversary/catch-up content
        const hasAnniversaryContent = pageContent.toLowerCase().includes('anniversary') ||
                                     pageContent.toLowerCase().includes('celebrating') ||
                                     pageContent.toLowerCase().includes('catch up');
        
        if (hasAnniversaryContent) {
          console.log('✅ Found anniversary/catch-up content on page');
        } else {
          console.warn('⚠️ No obvious anniversary content found yet, will scroll to load more');
        }
      } catch (e) {
        console.error('❌ Login verification failed:', e);
        throw new Error('Failed to verify login status. Please check cookies.');
      }

      // Step 3: Verify we're on the catch-up page
      const finalUrl = page.url();
      console.log(`📍 Final URL: ${finalUrl}`);
      
      if (finalUrl.includes('catch-up') || finalUrl.includes('catchup')) {
        console.log('✅ Confirmed: On catch-up/anniversary page');
      } else {
        console.warn(`⚠️ May not be on catch-up page. URL: ${finalUrl}`);
      }

      // Step 4: Verify cookies are still active
      console.log('🔍 Verifying cookies are still active...');
      const pageText = await page.textContent('body') || '';
      
      if (finalUrl.includes('/login') || pageText.includes('Sign in to continue')) {
        throw new Error('Cookies expired or invalid. Please run setup session again.');
      }
      console.log('✅ Cookies verified: Still logged in');
      // Step 5: API interceptor is already active (pre-navigation)
      console.log(`📡 API interceptor active. Responses so far: ${apiResponseCount}, relevant: ${anniversaryApiCount}`);

      // Step 6: Also scrape from DOM using Playwright selectors
      console.log('🔍 Attempting DOM-based scraping...');
      await page.waitForTimeout(5000); // Wait for content to load

      // Try multiple selectors for anniversary/celebration cards
      const selectors = [
        // Most common LinkedIn feed containers (works on catch-up page)
        'div.feed-shared-update-v2',
        'div[class*="feed-shared-update-v2"]',
        'div[data-urn^="urn:li:activity:"]',
        'li[data-urn^="urn:li:activity:"]',
        'li[class*="feed-shared-update"]',
        'article[data-test-id*="anniversary"]',
        'article[class*="anniversary"]',
        'div[class*="anniversary"]',
        'div[class*="celebration"]',
        '.feed-update-v2',
        '[data-test-id*="celebration"]',
        'div[class*="update-components"]',
        'div[class*="feed-shared-update"]',
        'li[class*="anniversary"]',
      ];

      let domAnniversaries = 0;
      
      for (const selector of selectors) {
        try {
          const cards = await page.$$(selector);
          if (cards.length > 0) {
            console.log(`✅ Found ${cards.length} elements with selector: ${selector}`);
            
            for (const card of cards.slice(0, 30)) { // Limit to first 30
              try {
                const text = await card.evaluate((el) => (el as HTMLElement).innerText || el.textContent || '');
                if (!text) continue;
                
                // Look for celebration/anniversary/birthday indicators
                const lowerText = text.toLowerCase();
                const isCelebration = 
                  lowerText.includes('anniversary') ||
                  lowerText.includes('celebrating') ||
                  lowerText.includes('work anniversary') ||
                  lowerText.includes('birthday') ||
                  lowerText.includes('celebrate') ||
                  (lowerText.includes('year') && lowerText.includes('at')) ||
                  lowerText.includes('completed') ||
                  lowerText.includes('happy birthday');
                
                if (isCelebration) {
                  // Determine the type based on keywords
                  let anniversaryType: string = 'WORK_ANNIVERSARY';
                  if (
                    lowerText.includes('birthday') ||
                    lowerText.includes('happy birthday') ||
                    lowerText.includes("celebrate") && lowerText.includes("birthday")
                  ) {
                    anniversaryType = 'BIRTHDAY';
                  } else if (
                    lowerText.includes('work anniversary') ||
                    lowerText.includes('completed') && lowerText.includes('year') ||
                    lowerText.includes('anniversary') && lowerText.includes('at')
                  ) {
                    anniversaryType = 'WORK_ANNIVERSARY';
                  }
                  
                  // Try to extract name (usually at the beginning)
                  const nameMatch = text.match(/([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
                  const yearMatch = text.match(/(\d+)(?:st|nd|rd|th)?\s*(?:year|yr|anniversary)/i);
                  const companyMatch = text.match(/at\s+([A-Z][^•\n]+)/);
                  
                  if (nameMatch) {
                    const fullName = nameMatch[1].trim();
                    const nameParts = fullName.split(' ');
                    const firstName = nameParts[0] || '';
                    const lastName = nameParts.slice(1).join(' ') || '';
                    const years = yearMatch ? parseInt(yearMatch[1]) : undefined;
                    const company = companyMatch ? companyMatch[1].trim() : null;
                    const headline = text
                      .split('\n')
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .slice(0, 3)
                      .join(' • ');
                    
                    // Try to extract LinkedIn profile URL
                    let linkedInUrl: string | undefined;
                    try {
                      const link = await card.$('a[href*="/in/"]');
                      if (link) {
                        const href = await link.getAttribute('href');
                        if (href) {
                          linkedInUrl = href.startsWith('http') ? href : `https://www.linkedin.com${href}`;
                        }
                      }
                    } catch (e) {
                      // No link found
                    }
                    
                    // Only add if not already in anniversaries array
                    const existing = anniversaries.find(a => a.fullName === fullName);
                    if (!existing) {
                      anniversaries.push({
                        linkedInId: linkedInUrl?.split('/in/')[1]?.split('/')[0],
                        linkedInUrl,
                        firstName,
                        lastName,
                        fullName,
                        headline,
                        location: '',
                        company,
                        position: null,
                        avatarUrl: null,
                        sector: null,
                        anniversaryDate: normalizeToDay(new Date()), // best-effort (DOM doesn't provide a real date)
                        anniversaryType,
                        years,
                        isConnected: true,
                      });
                      domAnniversaries++;
                      console.log(`✅ Found DOM ${anniversaryType === 'BIRTHDAY' ? 'birthday' : 'work anniversary'}: ${fullName}${years ? ` - ${years} years` : ''}`);
                    }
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

      // Fallback: if selectors missed everything, scan inside <main> for nodes that look like catch-up cards
      if (anniversaries.length === 0) {
        try {
          const fallback = await page.evaluate(() => {
            const main = document.querySelector('main') || document.body;
            const nodes = Array.from(main.querySelectorAll('div, li'));

            const results: Array<{ text: string; href?: string }> = [];

            for (const node of nodes) {
              const text = (node as HTMLElement).innerText || '';
              if (!text) continue;

              const lower = text.toLowerCase();
              const looksLikeCatchup =
                lower.includes('completed') ||
                lower.includes('anniversary') ||
                lower.includes('celebrate') ||
                lower.includes('birthday');

              if (!looksLikeCatchup) continue;

              const link = (node as HTMLElement).querySelector('a[href*="/in/"]') as HTMLAnchorElement | null;
              const href = link?.getAttribute('href') || undefined;

              // Avoid collecting huge/irrelevant blocks
              if (text.length < 20 || text.length > 800) continue;

              results.push({ text, href: href || undefined });
              if (results.length >= 25) break;
            }

            return results;
          });

          if (fallback?.length) {
            console.log(`🧩 Fallback DOM scan found ${fallback.length} candidate nodes`);
            for (const item of fallback) {
              const text = item.text || '';
              const lowerText = text.toLowerCase();
              
              // Determine type
              let anniversaryType: string = 'WORK_ANNIVERSARY';
              if (
                lowerText.includes('birthday') ||
                lowerText.includes('happy birthday') ||
                (lowerText.includes("celebrate") && lowerText.includes("birthday"))
              ) {
                anniversaryType = 'BIRTHDAY';
              } else if (
                lowerText.includes('work anniversary') ||
                (lowerText.includes('completed') && lowerText.includes('year')) ||
                (lowerText.includes('anniversary') && lowerText.includes('at'))
              ) {
                anniversaryType = 'WORK_ANNIVERSARY';
              }
              
              const nameMatch = text.match(/([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
              const yearMatch = text.match(/(\d+)(?:st|nd|rd|th)?\s*(?:year|yr|anniversary)/i);
              const companyMatch = text.match(/at\s+([A-Z][^•\n]+)/);
              if (!nameMatch) continue;

              const fullName = nameMatch[1].trim();
              const existing = anniversaries.find((a) => a.fullName === fullName);
              if (existing) continue;

              const nameParts = fullName.split(' ');
              const firstName = nameParts[0] || '';
              const lastName = nameParts.slice(1).join(' ') || '';
              const years = yearMatch ? parseInt(yearMatch[1]) : undefined;
              const company = companyMatch ? companyMatch[1].trim() : null;
              const linkedInUrl = item.href
                ? item.href.startsWith('http')
                  ? item.href
                  : `https://www.linkedin.com${item.href}`
                : undefined;

              anniversaries.push({
                linkedInId: linkedInUrl?.includes('/in/')
                  ? linkedInUrl.split('/in/')[1]?.split('/')[0]
                  : undefined,
                linkedInUrl,
                firstName,
                lastName,
                fullName,
                headline: text.split('\n')[0] || '',
                location: '',
                company,
                position: null,
                avatarUrl: null,
                sector: null,
                anniversaryDate: normalizeToDay(new Date()),
                anniversaryType,
                years,
                isConnected: true,
              });
              domAnniversaries++;
              console.log(`✅ [Fallback DOM] Found ${anniversaryType === 'BIRTHDAY' ? 'birthday' : 'work anniversary'}: ${fullName}${years ? ` - ${years} years` : ''}`);
            }
          }
        } catch (e) {
          console.warn('⚠️ Fallback DOM scan failed');
        }
      }

      console.log(`📊 Found ${anniversaries.length - domAnniversaries} anniversaries from API, ${domAnniversaries} from DOM`);
      console.log(`📡 Total API responses monitored: ${apiResponseCount}, Relevant: ${anniversaryApiCount}`);
      
      if (anniversaries.length === 0) {
        console.warn('⚠️ No anniversaries found yet. This could mean:');
        console.warn('   1. No anniversaries in your network right now');
        console.warn('   2. Cookies may not be working properly');
        console.warn('   3. LinkedIn page structure may have changed');
        console.warn('   4. Need to scroll more or wait longer');
      }

      // Step 8: Wait for more API responses and scroll more
      console.log('⏳ Waiting for additional API responses (10 seconds)...');
      console.log(`📊 Current anniversaries found: ${anniversaries.length}`);
      await page.waitForTimeout(10000);
      console.log(`📊 Anniversaries after wait: ${anniversaries.length}`);

      // Scroll to load more content
      for (let i = 0; i < 10; i++) {
        await page.evaluate(() => {
          window.scrollBy(0, 1500);
        });
        await page.waitForTimeout(2000);
      }

      // Scroll back to top
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(2000);

      // Remove duplicates based on fullName and linkedInId
      const uniqueAnniversaries = Array.from(
        new Map(
          anniversaries.map((a) => [
            a.linkedInId || a.fullName,
            a,
          ])
        ).values()
      );

      console.log(`✅ Total anniversaries collected: ${uniqueAnniversaries.length} (${anniversaries.length} before deduplication)`);

      if (uniqueAnniversaries.length === 0) {
        try {
          const timestamp = Date.now();
          const path = `debug-catchup-no-anniversaries-${timestamp}.png`;
          await page.screenshot({ path, fullPage: true });
          console.log(`📸 Screenshot saved: ${path}`);
          console.log(`📍 URL at time of screenshot: ${page.url()}`);
        } catch (e) {
          console.warn('⚠️ Failed to capture debug screenshot for catchup page');
        }
      }

      // Store anniversaries first (to avoid timeout), then enrich in background
      await this.storeAnniversaries(tenantId, accountId, uniqueAnniversaries);

      // Enrich anniversaries with correct LinkedIn IDs in background (non-blocking)
      // This updates the records with correct IDs without blocking the response
      const account = await prisma.linkedInAccount.findFirst({
        where: { id: accountId, tenantId, isActive: true },
        select: { unipileId: true },
      });

      if (account?.unipileId && uniqueAnniversaries.length > 0) {
        // Run enrichment in background - don't await to avoid timeout
        this.enrichAndUpdateAnniversaries(tenantId, accountId, uniqueAnniversaries, account.unipileId)
          .catch((error) => {
            console.warn(`[CatchupScraper] Background enrichment failed:`, error.message);
          });
      }

      await page.close();
      await this.close();

      return uniqueAnniversaries;
    } catch (error) {
      console.error('❌ Catchup scrape error:', error);
      await this.close();
      throw error;
    }
  }

  /**
   * Enrich and update anniversaries in the database with correct LinkedIn IDs
   * This runs in the background to avoid blocking the main flow
   */
  private async enrichAndUpdateAnniversaries(
    tenantId: string,
    accountId: string,
    anniversaries: AnniversaryData[],
    unipileAccountId: string
  ): Promise<void> {
    console.log(`[CatchupScraper] Starting background enrichment for ${anniversaries.length} anniversaries...`);
    
    const enriched = await this.enrichAnniversariesWithCorrectIds(anniversaries, unipileAccountId);
    
    // Update database records with enriched IDs
    let updatedCount = 0;
    for (const ann of enriched) {
      try {
        // Find by linkedInUrl or fullName + anniversaryDate since linkedInId might have changed
        const existing = await prisma.catchupAnniversary.findFirst({
          where: {
            tenantId,
            anniversaryDate: ann.anniversaryDate,
            OR: [
              { linkedInUrl: ann.linkedInUrl },
              { fullName: ann.fullName },
            ],
          },
        });

        if (existing && ann.linkedInId && existing.linkedInId !== ann.linkedInId) {
          // Update with enriched ID
          await prisma.catchupAnniversary.update({
            where: { id: existing.id },
            data: { linkedInId: ann.linkedInId },
          });
          updatedCount++;
        }
      } catch (err: any) {
        console.warn(`[CatchupScraper] Failed to update anniversary ${ann.fullName}:`, err.message);
      }
    }
    
    console.log(`[CatchupScraper] ✅ Background enrichment complete: ${updatedCount} records updated`);
  }

  /**
   * Enrich anniversaries with correct LinkedIn IDs by searching for profiles
   * This ensures we store fsd_profile IDs or member_urns instead of public identifiers
   */
  private async enrichAnniversariesWithCorrectIds(
    anniversaries: AnniversaryData[],
    unipileAccountId: string
  ): Promise<AnniversaryData[]> {
    const enriched: AnniversaryData[] = [];
    let enrichedCount = 0;
    let skippedCount = 0;

    for (const ann of anniversaries) {
      try {
        // Check if we already have a valid ID format (not a public identifier)
        const hasValidId = ann.linkedInId && (
          ann.linkedInId.startsWith('urn:li:') ||
          ann.linkedInId.startsWith('AC') ||
          /^\d+$/.test(ann.linkedInId)
        );

        // If we have a valid ID, use it as-is
        if (hasValidId) {
          enriched.push(ann);
          continue;
        }

        // If we only have a public identifier (username), try to search for the profile
        const publicIdentifier = ann.linkedInId || ann.linkedInUrl?.split('/in/')[1]?.split('/')[0];
        
        if (!publicIdentifier) {
          // No identifier at all, skip enrichment
          enriched.push(ann);
          skippedCount++;
          continue;
        }

        // Check if it's a public identifier (username format with hyphens)
        const isPublicIdentifier = 
          !publicIdentifier.startsWith('urn:li:') &&
          !publicIdentifier.startsWith('AC') &&
          !/^\d+$/.test(publicIdentifier) &&
          publicIdentifier.includes('-');

        if (isPublicIdentifier) {
          console.log(`[CatchupScraper] Searching for correct ID for: ${publicIdentifier}`);
          
          // Try to lookup the profile to get the correct ID format
          const correctId = await this.lookupProfileId(unipileAccountId, publicIdentifier);
          
          if (correctId) {
            console.log(`[CatchupScraper] ✅ Found correct ID for ${publicIdentifier}: ${correctId}`);
            enriched.push({
              ...ann,
              linkedInId: correctId,
            });
            enrichedCount++;
          } else {
            // Couldn't find the profile, keep original but log warning
            console.warn(`[CatchupScraper] ⚠️ Could not find correct ID for ${publicIdentifier}, keeping original`);
            enriched.push(ann);
            skippedCount++;
          }
          
          // Add small delay to avoid rate limiting (reduced delay for faster processing)
          if (enriched.length < anniversaries.length) {
            await new Promise(resolve => setTimeout(resolve, 200)); // 200ms delay (reduced from 500ms)
          }
        } else {
          // Not a public identifier, use as-is
          enriched.push(ann);
        }
      } catch (error: any) {
        console.warn(`[CatchupScraper] ⚠️ Error enriching anniversary for ${ann.fullName}:`, error.message);
        // On error, keep original
        enriched.push(ann);
        skippedCount++;
      }
    }

    console.log(`[CatchupScraper] Enrichment complete: ${enrichedCount} enriched, ${skippedCount} skipped`);
    return enriched;
  }

  /**
   * Lookup LinkedIn profile ID by public identifier (username)
   * Returns fsd_profile ID, member_urn, or null if not found
   */
  private async lookupProfileId(
    unipileAccountId: string,
    publicIdentifier: string
  ): Promise<string | null> {
    let apiUrl = unipileConfig.dsn;
    if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
      apiUrl = `https://${apiUrl}`;
    }
    apiUrl = apiUrl.replace(/\/$/, '');

    // Extract username from URL if it's a full URL
    let username = publicIdentifier;
    let profileUrl = `https://www.linkedin.com/in/${publicIdentifier}`;
    if (publicIdentifier.includes('linkedin.com/in/')) {
      profileUrl = publicIdentifier;
      const match = publicIdentifier.match(/linkedin\.com\/in\/([^\/\?]+)/);
      if (match) {
        username = match[1];
      }
    }

    const headers = {
      'X-API-KEY': unipileConfig.accessToken,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    // Strategy 1: Try to get profile directly by URL/username using GET /api/v1/users/{provider_id}
    try {
      console.log(`[CatchupScraper] Trying direct profile lookup for: ${username}`);
      const profileResponse = await axios.get(
        `${apiUrl}/api/v1/users/${encodeURIComponent(username)}`,
        {
          headers,
          params: { account_id: unipileAccountId },
          timeout: 30000,
        },
      );

      if (profileResponse.data) {
        const profile = profileResponse.data;
        // Extract LinkedIn ID - prioritize attendeeId, then fsd_profile format
        let linkedInId = null;

        // Priority 1: attendeeId (most reliable for messaging)
        if (profile.attendee_id || profile.attendeeId) {
          linkedInId = profile.attendee_id || profile.attendeeId;
          console.log(`[CatchupScraper] ✅ Found attendeeId via direct lookup: ${linkedInId}`);
          return linkedInId;
        }

        // Priority 2: fsd_profile format (starts with ACo, ACw, etc.)
        const possibleFsdId = profile.id || profile.fsd_profile_id || profile.profile_id;
        if (possibleFsdId && /^AC[ow][A-Z0-9_-]+$/i.test(possibleFsdId)) {
          linkedInId = possibleFsdId;
        }
        // Priority 3: member_urn format
        else if (profile.member_urn || profile.urn_id) {
          linkedInId = profile.member_urn || profile.urn_id;
        }
        // Priority 4: Extract from URN if available
        else if (profile.urn && profile.urn.includes('fsd_profile:')) {
          linkedInId = profile.urn.split('fsd_profile:')[1];
        } else if (profile.urn && profile.urn.includes('member:')) {
          linkedInId = profile.urn;
        }
        // Priority 5: Numeric ID (fallback - may not work for messaging)
        else if (profile.id && /^\d+$/.test(profile.id)) {
          linkedInId = profile.id;
        }

        if (linkedInId && (
          linkedInId.startsWith('urn:li:') ||
          /^\d+$/.test(linkedInId) ||
          /^AC[ow][A-Z0-9_-]+$/i.test(linkedInId)
        )) {
          console.log(`[CatchupScraper] ✅ Found ID via direct lookup: ${linkedInId}`);
          return linkedInId;
        }
      }
    } catch (directError: any) {
      console.log(`[CatchupScraper] Direct lookup failed: ${directError.response?.status || directError.message}`);
      // Continue to search method
    }

    // Strategy 2: Try searching using Sales Navigator (may fail with 400)
    const searchUrl = `https://www.linkedin.com/sales/search/people?query=(${encodeURIComponent(username)})&count=10&start=0`;

    try {
      console.log(`[CatchupScraper] Trying Sales Navigator search for: ${username}`);
      const response = await axios.post(
        `${apiUrl}/api/v1/linkedin/search?account_id=${unipileAccountId}`,
        { url: searchUrl },
        {
          headers,
          timeout: 30000,
        },
      );

      // Parse results
      let results = response.data;
      if (response.data?.items) {
        results = response.data.items;
      } else if (response.data?.data) {
        results = response.data.data;
      } else if (response.data?.results) {
        results = response.data.results;
      } else if (Array.isArray(response.data)) {
        results = response.data;
      }

      if (!Array.isArray(results)) {
        results = results ? [results] : [];
      }

      // Find matching profile by public identifier
      for (const profile of results) {
        const profilePublicId =
          profile.public_identifier ||
          profile.publicIdentifier ||
          profile.profile_url?.split('/in/')[1]?.split('/')[0];

        // Check if this profile matches
        if (
          profilePublicId === username ||
          profilePublicId?.includes(username) ||
          username.includes(profilePublicId)
        ) {
          // Extract LinkedIn ID - prioritize fsd_profile format
          let linkedInId = null;

          // Priority 1: fsd_profile format (starts with ACo, ACw, etc.)
          const possibleFsdId = profile.id || profile.fsd_profile_id || profile.profile_id;
          if (possibleFsdId && /^AC[ow][A-Z0-9_-]+$/i.test(possibleFsdId)) {
            linkedInId = possibleFsdId;
          }
          // Priority 2: member_urn format
          else if (profile.member_urn || profile.urn_id) {
            linkedInId = profile.member_urn || profile.urn_id;
          }
          // Priority 3: Extract from URN if available
          else if (profile.urn && profile.urn.includes('fsd_profile:')) {
            linkedInId = profile.urn.split('fsd_profile:')[1];
          } else if (profile.urn && profile.urn.includes('member:')) {
            linkedInId = profile.urn;
          }
          // Priority 4: Use id or linkedin_id as fallback (if valid format)
          else if (profile.id || profile.linkedin_id) {
            const candidateId = profile.id || profile.linkedin_id;
            // Only use if it's a valid format
            if (
              candidateId.startsWith('urn:li:') ||
              /^\d+$/.test(candidateId) ||
              /^AC[ow][A-Z0-9_-]+$/i.test(candidateId)
            ) {
              linkedInId = candidateId;
            }
          }

          // Return if we found a valid ID
          if (
            linkedInId &&
            typeof linkedInId === 'string' &&
            (linkedInId.startsWith('urn:li:') ||
              /^\d+$/.test(linkedInId) ||
              /^AC[ow][A-Z0-9_-]+$/i.test(linkedInId))
          ) {
            return linkedInId;
          }
        }
      }

      return null;
    } catch (error: any) {
      // Search may fail if profile is not in Sales Navigator or API is unavailable
      const errorDetails = error.response?.data || error.message;
      console.warn(
        `[CatchupScraper] Sales Navigator search failed for ${username}:`,
        error.response?.status || 'N/A',
        errorDetails,
      );
      return null;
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
          // Update existing record (including linkedInId if it's been enriched)
          await prisma.catchupAnniversary.update({
            where: { id: existing.id },
            data: {
              linkedInId: ann.linkedInId, // Update ID if it was enriched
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
