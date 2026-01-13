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
      
      // Check for critical cookies
      const hasLiAt = validCookies.some((c: any) => c.name === 'li_at');
      const hasJSESSIONID = validCookies.some((c: any) => c.name === 'JSESSIONID');
      console.log(`🍪 Cookie validation: li_at=${hasLiAt}, JSESSIONID=${hasJSESSIONID}`);
      
      if (!hasLiAt) {
        console.warn('⚠️ WARNING: li_at cookie not found! Login may fail.');
      }
      
      await this.context.addCookies(validCookies as any[]);
      console.log('✅ Cookies loaded into browser context');
      
      // Verify cookies were added
      const contextCookies = await this.context.cookies();
      console.log(`✅ Verified: ${contextCookies.length} cookies in browser context`);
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

      // Step 1: Navigate directly to LinkedIn catch-up/anniversary page
      const catchupUrl = 'https://www.linkedin.com/mynetwork/catch-up/all/';
      console.log(`📂 Navigating directly to catch-up/anniversary page: ${catchupUrl}`);
      
      try {
        await page.goto(catchupUrl, {
          waitUntil: 'domcontentloaded',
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
      
      // Step 5: Set up API response interceptor BEFORE scrolling (to catch all responses)
      console.log('🔍 Setting up API response interceptor...');
      let apiResponseCount = 0;
      let anniversaryApiCount = 0;
      
      // Set up the response interceptor BEFORE scrolling
      page.on('response', async (res) => {
        const url = res.url();
        apiResponseCount++;
        
        // LinkedIn uses various API endpoints for feed and network data
        if (
          url.includes('/voyager/api/') ||
          url.includes('/graphql') ||
          url.includes('/feed/') ||
          url.includes('/network/') ||
          url.includes('/catchup') ||
          url.includes('/anniversary') ||
          url.includes('/feedUpdates') ||
          url.includes('/updates')
        ) {
          anniversaryApiCount++;
          
          // Log interesting API calls
          if (url.includes('catchup') || url.includes('anniversary') || url.includes('feedUpdates')) {
            console.log(`📡 Found relevant API call: ${url.substring(0, 100)}...`);
          }
          try {
            const json = await res.json();
            
            // Process the response data
            const processAnniversaryData = (data: any, path = '') => {
              if (!data || typeof data !== 'object') return;
              
              // Check for elements array
              const elements = data?.elements || data?.data?.elements || data?.included || [];
              
              // Also check nested structures
              if (data?.data) {
                processAnniversaryData(data.data, path + '.data');
              }
              if (data?.included) {
                processAnniversaryData({ elements: data.included }, path + '.included');
              }
              
              for (const item of elements) {
                if (!item || typeof item !== 'object') continue;
                
                // Look for anniversary-related data
                const isAnniversary = 
                  item.$type?.includes('anniversary') ||
                  item.updateMetadata?.updateType === 'CONNECTION_ANNIVERSARY' ||
                  item.updateType === 'CONNECTION_ANNIVERSARY' ||
                  item.anniversaryDate ||
                  item.anniversaryYears ||
                  (item.actor && item.actor.entityUrn);
                
                if (isAnniversary || item.actor || item.miniProfile) {
                  const actor = item.actor || item.miniProfile || item;
                  
                  // Extract name
                  const firstName = actor.firstName || actor.localizedFirstName || '';
                  const lastName = actor.lastName || actor.localizedLastName || '';
                  const fullName = `${firstName} ${lastName}`.trim() || actor.name || '';
                  
                  if (!fullName || fullName === 'Unknown') continue;
                  
                  // Extract headline and location
                  const headline = item.headline || actor.headline || actor.localizedHeadline || actor.title?.text || '';
                  const location = item.location || actor.locationName || actor.geoLocationName || actor.secondarySubtitle?.text || '';
                  
                  // Extract anniversary date
                  let anniversaryDate: Date | null = null;
                  let anniversaryType = 'WORK_ANNIVERSARY';
                  let years: number | undefined;

                  // Try multiple date fields
                  if (item.anniversaryDate) {
                    anniversaryDate = new Date(item.anniversaryDate);
                  } else if (item.created?.time) {
                    anniversaryDate = new Date(item.created.time);
                  } else if (item.timestamp) {
                    anniversaryDate = new Date(item.timestamp);
                  } else if (item.createdAt) {
                    anniversaryDate = new Date(item.createdAt);
                  }

                  // Extract years
                  if (item.years || item.anniversaryYears) {
                    years = item.years || item.anniversaryYears;
                  } else if (headline) {
                    // Try to extract years from text like "3 years" or "3rd year"
                    const yearMatch = headline.match(/(\d+)(?:st|nd|rd|th)?\s*(?:year|yr|anniversary)/i);
                    if (yearMatch) {
                      years = parseInt(yearMatch[1]);
                    }
                  }

                  // Extract LinkedIn ID and URL
                  const publicIdentifier = actor.publicIdentifier || actor.username || 
                                         actor.entityUrn?.split(':').pop()?.split(',')[0];
                  const linkedInId = actor.id || actor.entityUrn?.split(':').pop();
                  const linkedInUrl = publicIdentifier
                    ? `https://www.linkedin.com/in/${publicIdentifier}`
                    : linkedInId
                    ? `https://www.linkedin.com/in/${linkedInId}`
                    : undefined;

                  // Extract company/sector from headline
                  let company = null;
                  let sector = null;
                  if (headline) {
                    const atMatch = headline.match(/at\s+([^,|•]+)/i);
                    if (atMatch) {
                      company = atMatch[1].trim();
                    }
                  }
                  sector = item.industry || actor.industry || null;

                  // Extract position
                  const position = headline?.split(' at ')[0]?.split(' | ')[0]?.trim() || null;

                  // Check if connected
                  const isConnected = item.connectionStatus === 'CONNECTED' || 
                                     actor.connectionStatus === 'CONNECTED' ||
                                     item.isConnected === true ||
                                     actor.isConnected === true;

                  // Only add if we have a valid date or can infer it
                  if (anniversaryDate || years) {
                    // If no date but we have years, use today's date (will be adjusted later)
                    const finalDate = anniversaryDate || new Date();
                    
                    anniversaries.push({
                      linkedInId: linkedInId || publicIdentifier,
                      linkedInUrl,
                      firstName: firstName || fullName.split(' ')[0] || '',
                      lastName: lastName || fullName.split(' ').slice(1).join(' ') || '',
                      fullName,
                      headline,
                      location,
                      company,
                      position,
                      avatarUrl: actor.profilePicture?.displayImage || actor.profileImage || actor.profilePicture?.displayImageUrl || null,
                      sector,
                      anniversaryDate: finalDate,
                      anniversaryType,
                      years,
                      isConnected,
                    });
                    
                    console.log(`✅ Found anniversary: ${fullName} - ${years ? years + ' years' : 'date: ' + finalDate.toISOString()}`);
                  }
                }
              }
            };

            processAnniversaryData(json);
          } catch (err: any) {
            // Silently ignore JSON parse errors for non-JSON responses
            if (!err.message.includes('Unexpected token') && !err.message.includes('JSON')) {
              // Only log non-JSON errors
            }
          }
        }
      });
      
      console.log(`📡 API interceptor set up. Will monitor API calls for anniversary data.`);

      // Step 6: Also scrape from DOM using Playwright selectors
      console.log('🔍 Attempting DOM-based scraping...');
      await page.waitForTimeout(5000); // Wait for content to load

      // Try multiple selectors for anniversary/celebration cards
      const selectors = [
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
                const text = await card.textContent();
                if (!text) continue;
                
                // Look for anniversary indicators
                const isAnniversary = 
                  text.toLowerCase().includes('anniversary') ||
                  text.toLowerCase().includes('celebrating') ||
                  text.toLowerCase().includes('work anniversary') ||
                  (text.toLowerCase().includes('year') && text.toLowerCase().includes('at'));
                
                if (isAnniversary) {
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
                        headline: text.split('\n')[0] || '',
                        location: '',
                        company,
                        position: null,
                        avatarUrl: null,
                        sector: null,
                        anniversaryDate: new Date(), // Will be updated with actual date
                        anniversaryType: 'WORK_ANNIVERSARY',
                        years,
                        isConnected: true,
                      });
                      domAnniversaries++;
                      console.log(`✅ Found DOM anniversary: ${fullName} - ${years ? years + ' years' : ''}`);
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
      for (let i = 0; i < 3; i++) {
        await page.evaluate(() => {
          window.scrollBy(0, 1500);
        });
        await page.waitForTimeout(3000);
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

      // Store anniversaries in database
      await this.storeAnniversaries(tenantId, accountId, uniqueAnniversaries);

      await page.close();
      await this.close();

      return uniqueAnniversaries;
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
