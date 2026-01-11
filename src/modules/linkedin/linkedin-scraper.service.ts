import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { prisma } from '../../db/prisma/client.js';
import type { ProspectStatus } from '../../types/prisma.js';
import { Prisma } from '../../generated/prisma/index.js';

interface SalesNavFilters {
  keywords: string;
  limit?: number;
  tenantId: string;
  accountId: string;
}

/**
 * Check if Playwright browser is available
 * Exported for use in controllers
 */
export async function checkBrowserAvailability(): Promise<{ available: boolean; error?: string }> {
  try {
    // Try to get browser executable path
    const executablePath = chromium.executablePath();
    console.log(`🔍 Playwright chromium path: ${executablePath}`);
    
    // Check if we can launch a browser
    const testBrowser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    await testBrowser.close();
    
    return { available: true };
  } catch (error: any) {
    console.error('⚠️ Playwright browser check failed:', error.message);
    return { 
      available: false, 
      error: error.message.includes('Executable doesn\'t exist') 
        ? 'Playwright browsers are not installed. Run: npx playwright install chromium'
        : error.message 
    };
  }
}

export class LinkedInSalesNavigatorScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private static playwrightAvailable: boolean | null = null;
  private static playwrightError: string | null = null;

  /**
   * Check if Playwright is available (cached)
   */
  private async isPlaywrightAvailable(): Promise<{ available: boolean; error?: string }> {
    // Return cached result if available
    if (LinkedInSalesNavigatorScraper.playwrightAvailable !== null) {
      return { 
        available: LinkedInSalesNavigatorScraper.playwrightAvailable,
        error: LinkedInSalesNavigatorScraper.playwrightError || undefined
      };
    }

    const result = await checkBrowserAvailability();
    LinkedInSalesNavigatorScraper.playwrightAvailable = result.available;
    LinkedInSalesNavigatorScraper.playwrightError = result.error || null;
    
    return result;
  }

  /* ================= INIT ================= */
  private async init(accountId: string, headed = false) {
    // First check if Playwright is available
    const { available, error } = await this.isPlaywrightAvailable();
    if (!available) {
      throw new Error(
        `Browser automation is not available: ${error}\n\n` +
        `To fix this issue:\n` +
        `1. On local development: Run 'npx playwright install chromium'\n` +
        `2. On Render/production: Ensure the Dockerfile installs Playwright dependencies\n` +
        `3. Or use the API Search method instead of Scraper Search`
      );
    }

    // If browser exists but is closed, reset it
    if (this.browser) {
      try {
        // Check if browser is still connected
        if (this.browser.isConnected()) {
          return; // Browser is still active, reuse it
        } else {
          // Browser was closed, reset references
          this.browser = null;
          this.context = null;
        }
      } catch (error) {
        // Browser is in invalid state, reset it
        this.browser = null;
        this.context = null;
      }
    }

    console.log('🚀 Initializing browser...');

    try {
      this.browser = await chromium.launch({
        headless: !headed,
        slowMo: headed ? 80 : 0,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
    } catch (launchError: any) {
      // Reset the cached availability check
      LinkedInSalesNavigatorScraper.playwrightAvailable = null;
      LinkedInSalesNavigatorScraper.playwrightError = null;
      
      throw new Error(
        `Failed to launch browser: ${launchError.message}\n\n` +
        `This usually means Playwright browsers are not installed.\n` +
        `Run: npx playwright install chromium`
      );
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
      console.log(
        `🍪 Loading ${Array.isArray(cookieRow.cookies) ? cookieRow.cookies.length : 'unknown'} existing cookies`,
      );
      await this.context.addCookies(cookieRow.cookies as any[]);
      console.log('✅ Cookies loaded into browser context');
    } else {
      console.log(`⚠️ No existing cookies found for accountId: ${accountId}`);
    }
  }

  /* ================= SETUP SESSION ================= */
  async setupSession(linkedInAccountId: string): Promise<boolean> {
    try {
      await this.init(linkedInAccountId, true);

      const page = await this.context!.newPage();

      console.log('📂 Opening LinkedIn login page...');
      await page.goto('https://www.linkedin.com/login', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      console.log('⏳ Waiting for manual login... (You have 5 minutes)');
      console.log('👉 Please login to LinkedIn in the browser window');

      // Wait for li_at cookie (indicates successful login)
      // Check both URL changes and cookie presence
      const loginTimeout = 5 * 60 * 1000; // 5 minutes
      const checkInterval = 2000; // Check every 2 seconds
      const startTime = Date.now();
      let loginDetected = false;

      try {
        while (Date.now() - startTime < loginTimeout) {
          // Check if URL changed (indicates successful login redirect)
          const currentUrl = page.url();
          if (
            currentUrl.includes('linkedin.com/feed') ||
            currentUrl.includes('linkedin.com/in/') ||
            currentUrl.includes('linkedin.com/sales')
          ) {
            console.log('✅ Login detected (URL redirect)');
            loginDetected = true;
            break;
          }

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
  }

  /* ================= SCRAPE ================= */
  async scrape(filters: SalesNavFilters) {
    try {
      // Check for cookies
      console.log(`🔍 Checking for cookies with accountId: ${filters.accountId}`);
      console.log(
        `🔍 AccountId type: ${typeof filters.accountId}, length: ${filters.accountId?.length}`,
      );

      const cookieExists = await prisma.linkedInCookies.findFirst({
        where: { linkedInAccountId: filters.accountId, isActive: true },
        orderBy: { createdAt: 'desc' },
      });

      if (!cookieExists) {
        // Debug: Check what cookies exist in the database
        const allCookies = await prisma.linkedInCookies.findMany({
          where: { isActive: true },
          select: { linkedInAccountId: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        });

        // Also check for any cookies with this accountId (even inactive)
        const anyCookieWithAccountId = await prisma.linkedInCookies.findFirst({
          where: { linkedInAccountId: filters.accountId },
          orderBy: { createdAt: 'desc' },
        });

        console.log(`⚠️ No active cookies found for accountId: ${filters.accountId}`);
        console.log(
          `📋 Active cookies in DB: ${JSON.stringify(allCookies.map((c) => ({ id: c.linkedInAccountId, created: c.createdAt })))}`,
        );

        if (anyCookieWithAccountId) {
          console.log(
            `⚠️ Found cookie record but isActive=${anyCookieWithAccountId.isActive}, created: ${anyCookieWithAccountId.createdAt}`,
          );
        } else {
          console.log(`⚠️ No cookie records found at all for accountId: ${filters.accountId}`);
        }

        throw new Error('No active LinkedIn cookies found. Please run setup first.');
      }

      console.log(`✅ Found active cookies for accountId: ${filters.accountId}`);

      console.log('🔍 Starting scrape...');
      await this.init(filters.accountId, false);
      const page = await this.context!.newPage();

      const collected = new Map<string, any>();
      let responseCount = 0;

      // Intercept Sales Nav API responses
      page.on('response', async (res) => {
        const url = res.url();

        // Check for various LinkedIn API endpoints
        if (
          !url.includes('/sales-api/') &&
          !url.includes('/voyager/api/') &&
          !url.includes('/graphql')
        ) {
          return;
        }

        try {
          const json = await res.json();

          // Try different response structures
          let elements = json?.elements ?? [];

          // Some APIs return data in different structures
          if (elements.length === 0) {
            elements = json?.data?.elements ?? json?.results ?? [];
          }

          // GraphQL responses often have profile data in the 'included' array
          // We'll process this separately to enrich our data
          const included = json?.included ?? json?.data?.included ?? [];
          const profileMap = new Map();

          // Build a map of profiles from included array for quick lookup
          for (const item of included) {
            if (
              item.$type === 'com.linkedin.voyager.dash.search.EntityResultViewModel' ||
              item.entityType === 'PROFILE' ||
              item.publicIdentifier ||
              item.memberUrn
            ) {
              const profileId = item.entityUrn || item.objectUrn || item.urn || item.id;
              if (profileId) {
                profileMap.set(profileId, item);
              }
              // Also index by Sales Nav ID if available
              if (item.id) {
                profileMap.set(item.id, item);
              }
            }
          }

          if (elements.length > 0) {
            console.log(
              `📥 API Response: ${elements.length} elements from ${url.substring(url.lastIndexOf('/') + 1)}`,
            );
            responseCount++;

            // Log full first element structure for first few responses
            if (responseCount <= 2 && elements.length > 0) {
              console.log(
                '🔍 Full first element structure:',
                JSON.stringify(elements[0], null, 2).substring(0, 2000),
              );
            }
          }

          for (const el of elements) {
            // Try multiple possible paths for profile data
            let p =
              el?.profile ||
              el?.miniProfile ||
              el?.entityResult?.profile ||
              el?.entityResult?.miniProfile ||
              el?.targetEntity ||
              el?.entity ||
              el?.result?.profile ||
              el?.result?.miniProfile;

            // If element itself might be a profile
            if (!p && (el?.publicIdentifier || el?.firstName || el?.lastName)) {
              p = el;
            }

            // Try to enrich with data from included array
            const entityUrn =
              p?.entityUrn || p?.objectUrn || p?.urn || el?.entityUrn || el?.objectUrn;
            const tempSalesNavId = el?.id || p?.id;

            if (entityUrn && profileMap.has(entityUrn)) {
              const enrichedProfile = profileMap.get(entityUrn);
              // Merge enriched data
              p = { ...p, ...enrichedProfile };
            } else if (tempSalesNavId && profileMap.has(tempSalesNavId)) {
              const enrichedProfile = profileMap.get(tempSalesNavId);
              p = { ...p, ...enrichedProfile };
            }

            if (!p) {
              // Log what we have if no profile found (only for first few responses)
              if (responseCount <= 3) {
                console.log('⚠️ No profile found in element');
                console.log('   Element keys:', Object.keys(el || {}));
                console.log('   Element sample:', JSON.stringify(el, null, 2).substring(0, 300));
              }
              continue;
            }

            // Extract Sales Navigator ID (the ID used in Sales Nav URLs)
            let salesNavId = el?.id || el?.entityResult?.id || el?.targetEntity?.id || p.id || null;

            // Extract actual publicIdentifier (LinkedIn username) - this is what we want for the profile URL
            let publicIdentifier =
              p.publicIdentifier ||
              p.publicProfileIdentifier ||
              p.username ||
              p?.miniProfile?.publicIdentifier ||
              null;

            // Extract member URN
            let memberUrn = p.memberUrn || p.entityUrn || p.objectUrn || p.urn || null;

            // Try to extract Sales Nav ID from member_urn if it's in format:
            // urn:li:fs_salesProfile:(ACwAAB74QgoBssmJbfl2lyQscvwKMMtIGVPs3Jo,NAME_SEARCH,GkwE)
            if (!salesNavId && memberUrn) {
              const match = memberUrn.match(/\(([A-Za-z0-9_-]+),/);
              if (match && match[1]) {
                salesNavId = match[1];
                console.log(`✅ Extracted Sales Nav ID from member_urn: ${salesNavId}`);
              } else {
                // Fallback: last segment of URN
                const parts = memberUrn.split(':');
                salesNavId = parts[parts.length - 1] || salesNavId;
              }
            }

            // If still no publicIdentifier, try the profileMap for the entity or salesNavId
            if (!publicIdentifier && salesNavId && profileMap.has(salesNavId)) {
              const prof = profileMap.get(salesNavId);
              publicIdentifier =
                prof?.publicIdentifier || prof?.publicProfileIdentifier || publicIdentifier;
              if (!memberUrn && prof?.memberUrn) {
                memberUrn = prof.memberUrn;
              }
            }

            // If we don't have publicIdentifier but have member URN, we can't extract username from it
            // The publicIdentifier must come from the API response itself
            // We'll continue without it if it's not available

            // We need at least a Sales Nav ID or some identifier to continue
            if (!publicIdentifier && !salesNavId && !memberUrn) {
              if (responseCount <= 3) {
                console.log(
                  '⚠️ No identifier found (no publicIdentifier, salesNavId, or memberUrn)',
                );
                console.log('   Profile keys:', Object.keys(p || {}));
                console.log('   Element keys:', Object.keys(el || {}));
                console.log('   Profile sample:', JSON.stringify(p, null, 2).substring(0, 500));
              }
              continue;
            }

            // Build URLs
            // Only create public profile URL if we have a valid publicIdentifier (not Sales Nav ID)
            const publicProfileUrl =
              publicIdentifier &&
              typeof publicIdentifier === 'string' &&
              !publicIdentifier.includes('(') &&
              !publicIdentifier.includes(',') &&
              !publicIdentifier.startsWith('ACw') // Sales Nav IDs typically start with ACw
                ? `https://www.linkedin.com/in/${publicIdentifier}`
                : null;

            // Build Sales Navigator profile URL from Sales Nav ID (or fallback extracted from memberUrn)
            // Format: https://www.linkedin.com/sales/lead/{salesNavId}
            const profileUrl = salesNavId
              ? `https://www.linkedin.com/sales/lead/${salesNavId}`
              : null;

            // Extract name - try multiple paths
            const firstName =
              p.firstName ||
              p.firstname ||
              p.givenName ||
              p.localizedFirstName ||
              p.name?.firstName ||
              el?.firstName ||
              'Unknown';
            const lastName =
              p.lastName ||
              p.lastname ||
              p.familyName ||
              p.localizedLastName ||
              p.name?.lastName ||
              el?.lastName ||
              'Unknown';

            const fullName = `${firstName} ${lastName}`.trim();

            // Extract headline - try multiple paths
            const headline =
              el?.headline ||
              el?.entityResult?.headline ||
              p.headline ||
              p.localizedHeadline ||
              p.title ||
              p.occupation ||
              null;

            // Extract location - try multiple paths
            const location =
              p.geoLocationName ||
              p.locationName ||
              p.location?.name ||
              p.localizedLocationName ||
              el?.location ||
              el?.entityResult?.location ||
              null;

            // Extract industry
            const industry = p.industry || el?.industry || el?.entityResult?.industry || null;

            // Use a unique key - prefer publicIdentifier, fallback to Sales Nav ID
            const uniqueKey =
              publicProfileUrl || profileUrl || salesNavId || memberUrn || publicIdentifier;

            if (!uniqueKey) {
              continue; // Skip if we can't create a unique key
            }

            // Determine if publicIdentifier is valid (not a Sales Nav ID)
            const isValidPublicIdentifier =
              publicIdentifier &&
              typeof publicIdentifier === 'string' &&
              !publicIdentifier.includes('(') &&
              !publicIdentifier.includes(',') &&
              !publicIdentifier.startsWith('ACw');

            collected.set(uniqueKey, {
              type: 'PEOPLE',
              id: salesNavId || publicIdentifier || null,
              account_id: filters.accountId, // Add accountId to each prospect
              industry,
              name: fullName,
              first_name: firstName,
              last_name: lastName,
              member_urn: memberUrn,
              public_identifier: isValidPublicIdentifier ? publicIdentifier : null,
              public_profile_url: publicProfileUrl,
              profile_url: profileUrl,
              profile_picture_url:
                p.profilePicture?.displayImage || p.profileImage || p.profilePictureUrl || null,
              profile_picture_url_large:
                p.profilePicture?.displayImage || p.profileImage || p.profilePictureUrl || null,
              network_distance: el?.networkDistance || p.networkDistance || null,
              location,
              headline,
              summary: p.summary || el?.summary || null,
              pending_invitation: el?.pendingInvitation || false,
              current_positions: p.positions || el?.positions || p.currentPositions || [],
              open_profile: p.openProfile || false,
              premium: p.premium || false,
              // Keep legacy fields for backward compatibility
              linkedInId: salesNavId || publicIdentifier,
              linkedInUrl:
                publicProfileUrl ||
                profileUrl ||
                (publicIdentifier ? `https://www.linkedin.com/in/${publicIdentifier}` : null),
              fullName,
              firstName,
              lastName,
            });

            if (responseCount <= 3) {
              console.log(`✅ Extracted profile: ${firstName} ${lastName} (${publicIdentifier})`);
            }
          }
        } catch (err: any) {
          console.warn('⚠️ Failed to parse API response:', err.message);
          // Don't log full error for every failed response
        }
      });

      // Navigate to search
      const searchUrl = `https://www.linkedin.com/sales/search/people?keywords=${encodeURIComponent(
        filters.keywords,
      )}`;

      console.log('🔗 Opening search URL:', searchUrl);
      try {
        // Use 'load' instead of 'networkidle' - LinkedIn pages have many ongoing requests
        await page.goto(searchUrl, {
          waitUntil: 'load',
          timeout: 90000, // 90 seconds
        });
        console.log('✅ Page loaded successfully');
      } catch (error: any) {
        if (error.message.includes('Timeout')) {
          console.warn('⚠️ Page load timeout, but continuing...');
          // Page might still be usable even if timeout occurred
        } else {
          throw error;
        }
      }

      // Wait for page to settle and API calls to start
      console.log('⏳ Waiting for API responses...');
      await page.waitForTimeout(3000); // Initial wait for page to settle

      // Wait for at least one API response with elements, or timeout after 30 seconds
      const startWait = Date.now();
      const maxWaitTime = 30000; // 30 seconds
      let hasResults = false;

      while (Date.now() - startWait < maxWaitTime && !hasResults) {
        if (collected.size > 0 || responseCount > 5) {
          hasResults = true;
          break;
        }
        await page.waitForTimeout(2000); // Check every 2 seconds
      }

      // Additional wait to collect more results
      console.log('⏳ Collecting additional results...');
      await page.waitForTimeout(15000); // Wait 15 more seconds for more API responses

      console.log(`\n📊 Scraping Summary:`);
      console.log(`   - Total API responses received: ${responseCount}`);
      console.log(`   - Unique prospects collected: ${collected.size}`);

      if (collected.size === 0 && responseCount > 0) {
        console.log(
          `\n⚠️ WARNING: Received ${responseCount} API responses but extracted 0 prospects.`,
        );
        console.log(`   This suggests the API response structure may be different than expected.`);
        console.log(
          `   Check the logs above for "First element structure" to see the actual format.`,
        );
      }

      const results = Array.from(collected.values()).slice(0, filters.limit);

      if (results.length > 0) {
        console.log(`\n✅ Sample of collected prospects:`);
        results.slice(0, 3).forEach((r, i) => {
          console.log(`   ${i + 1}. ${r.fullName} - ${r.headline || 'No headline'}`);
        });
      }

      await this.store(filters, results);

      await page.close();
      await this.close();

      return results;
    } catch (error) {
      console.error('❌ Scrape error:', error);
      await this.close();
      throw error;
    }
  }

  /* ================= STORE (Step 2 Enhanced) ================= */
  private async store(filters: SalesNavFilters, prospects: any[]) {
    console.log(`💾 Storing ${prospects.length} prospects with Step 2 logic...`);
    let created = 0;
    let skipped = 0;

    for (const p of prospects) {
      // Get LinkedIn URL from new structure or legacy structure
      const linkedInUrl = p.public_profile_url || p.profile_url || p.linkedInUrl || null;

      // Skip if no LinkedIn URL available
      if (!linkedInUrl) {
        console.warn(`⚠️ Skipping prospect ${p.name || p.fullName || 'Unknown'}: No LinkedIn URL`);
        skipped++;
        continue;
      }

      // Get LinkedIn ID from new structure or legacy structure
      const linkedInId = p.public_identifier || p.linkedInId || p.id || null;
      
      // Step 2: Extract Sales Nav ID
      const salesNavId = p.fsd_profile_id || p.sales_nav_id || 
                        (p.id?.startsWith?.('ACo') || p.id?.startsWith?.('ACw') ? p.id : null);
      
      // Step 2: Extract Attendee ID if available
      const attendeeId = p.attendee_id || p.attendeeId || null;

      // Get name fields from new structure or legacy structure
      const firstName = p.first_name || p.firstName || 'Unknown';
      const lastName = p.last_name || p.lastName || 'Unknown';
      const fullName = p.name || p.fullName || `${firstName} ${lastName}`.trim();

      // ============================================================
      // Step 2: Enhanced Duplicate Checking
      // Check by: URL, LinkedIn ID, Sales Nav ID, Attendee ID, Full Name
      // ============================================================
      const duplicateConditions: any[] = [
        { linkedInUrl: linkedInUrl },
      ];

      if (linkedInId) {
        duplicateConditions.push({ linkedInId: linkedInId });
      }
      if (salesNavId) {
        duplicateConditions.push({ salesNavId: salesNavId });
      }
      if (attendeeId) {
        duplicateConditions.push({ attendeeId: attendeeId });
      }
      if (fullName && fullName !== 'Unknown') {
        duplicateConditions.push({ fullName: { equals: fullName, mode: 'insensitive' } });
      }

      const exists = await prisma.prospect.findFirst({
        where: {
          tenantId: filters.tenantId,
          OR: duplicateConditions,
        },
      });

      if (exists) {
        skipped++;
        continue;
      }

      // ============================================================
      // Step 2: Open Profile Workflow Logic
      // ============================================================
      const isOpenProfile = p.open_profile === true || p.openProfile === true || 
                           p.openInmail === true || p.open_inmail === true;
      
      // Status based on Open Profile
      const prospectStatus = isOpenProfile ? 'OPEN_PROFILE' : 'IN_PIPELINE';
      const getRequestValue = isOpenProfile ? 'Done' : 'Null';

      await prisma.prospect.create({
        data: {
          tenantId: filters.tenantId,
          linkedInAccountId: filters.accountId,
          linkedInUrl: linkedInUrl,
          linkedInId: linkedInId,
          salesNavId: salesNavId,
          attendeeId: attendeeId,
          firstName: firstName,
          lastName: lastName,
          fullName: fullName,
          headline: p.headline || null,
          location: p.location || null,
          summary: p.summary || null,
          jobDescription: p.job_description || p.current_positions?.[0]?.description || null,
          // Step 2: Pipeline & Channel Tracking
          channel: 'Linkedin',
          isOpenProfile: isOpenProfile,
          getRequest: getRequestValue,
          emailVerified: 'Not yet',
          importFromUnipile: false,
          status: prospectStatus as ProspectStatus,
          source: 'SALES_NAV_PLAYWRIGHT',
          tags: [],
          painPoints: [],
          interests: [],
        },
      });
      created++;
      
      console.log(`✅ Created: ${fullName} | OpenProfile: ${isOpenProfile} | Status: ${prospectStatus}`);
    }

    console.log(`📊 Summary: Created: ${created}, Skipped: ${skipped}`);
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

export const linkedInSalesNavScraper = new LinkedInSalesNavigatorScraper();
