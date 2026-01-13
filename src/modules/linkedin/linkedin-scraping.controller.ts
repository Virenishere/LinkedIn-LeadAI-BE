import { Response } from 'express';
import { createHash } from 'crypto';
import axios from 'axios';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { linkedInSalesNavScraper } from './linkedin-scraper.service.js';
import { prisma } from '../../db/prisma/client.js';
import { unipileConfig } from '../../config/unipile.js';

// Items to fetch per request (as per Step 2 spec: 10 people)
const ITEMS_PER_BATCH = 10;

/**
 * Helper: Generate unique name for automation based on keywords
 */
function generateAutomationName(keywords: string): string {
  const shortKeywords = keywords.slice(0, 50);
  return `Sales Nav Search: ${shortKeywords}`;
}

/**
 * Helper: Build Sales Navigator search URL from keywords
 */
function buildSalesNavSearchUrl(keywords: string): string {
  return `https://www.linkedin.com/sales/search/people?query=(keywords:${encodeURIComponent(keywords)})`;
}

/**
 * Fetch prospects from Unipile API with cursor pagination
 * Following n8n workflow format:
 * POST /api/v1/linkedin/search?account_id={accountId}
 * Body: { "url": "...", "cursor": "..." }
 */
async function fetchProspectsFromUnipile(
  unipileId: string,
  keywords: string,
  salesNavUrl: string,
  cursor?: string | null,
  limit: number = ITEMS_PER_BATCH
): Promise<{ profiles: any[]; nextCursor: string | null }> {
  if (!unipileConfig.enabled) {
    throw new Error('Unipile is not configured');
  }

  let apiUrl = unipileConfig.dsn;
  const apiKey = unipileConfig.accessToken;

  if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
    apiUrl = `https://${apiUrl}`;
  }
  apiUrl = apiUrl.replace(/\/$/, '');

  // Build request body - matches n8n workflow format exactly
  const requestBody: any = {
    url: salesNavUrl,
  };

  // Add cursor if provided (for pagination)
  if (cursor) {
    requestBody.cursor = cursor;
  }

  console.log(`[Unipile API] 🔍 Fetching with cursor: ${cursor || 'START'}`);
  console.log(`[Unipile API] URL: ${salesNavUrl}`);

  // Try multiple endpoint formats (n8n format first)
  const endpoints = [
    // Format 1: EXACT format from working n8n workflow
    {
      url: `${apiUrl}/api/v1/linkedin/search?account_id=${unipileId}`,
      body: requestBody,
      description: 'URL-based search (n8n format)',
    },
    // Fallback: account_id in body
    {
      url: `${apiUrl}/api/v1/linkedin/search`,
      body: { account_id: unipileId, ...requestBody },
      description: 'URL-based search (body param)',
    },
    // Alternative: Direct search endpoint
    {
      url: `${apiUrl}/api/v1/accounts/${unipileId}/search/people`,
      body: { 
        keywords, 
        limit,
        ...(cursor ? { cursor } : {}),
      },
      description: 'Direct search endpoint',
    },
  ];

  let response: any = null;
  let lastError: any = null;

  for (const endpoint of endpoints) {
    try {
      console.log(`[Unipile API] Trying: ${endpoint.description}`);
      
      response = await axios.post(endpoint.url, endpoint.body, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        timeout: 60000, // 60 seconds
      });
      
      console.log(`[Unipile API] ✅ Success with ${endpoint.description}`);
      break;
    } catch (error: any) {
      lastError = error;
      console.log(`[Unipile API] ❌ Failed ${endpoint.description}: ${error.response?.status || error.message}`);
    }
  }

  if (!response) {
    throw new Error(`All Unipile endpoints failed: ${lastError?.message}`);
  }

  // Parse response - n8n workflow format: { items: [...], cursor: "..." }
  let results = response.data?.items || response.data?.data || response.data?.results || response.data || [];
  const nextCursor = response.data?.cursor || response.data?.next_cursor || null;

  if (!Array.isArray(results)) {
    results = results ? [results] : [];
  }

  // Apply limit
  if (limit && results.length > limit) {
    results = results.slice(0, limit);
  }

  // Transform results to standard format
  const profiles = results.map((p: any) => ({
    // IDs
    linkedInUrl: p.public_profile_url || p.profile_url || 
                (p.public_identifier ? `https://linkedin.com/in/${p.public_identifier}` : null),
    linkedInId: p.public_identifier || p.member_urn || p.urn_id || p.id,
    salesNavId: p.fsd_profile_id || p.sales_nav_id || p.id,
    attendeeId: p.attendee_id || p.id || null,
    
    // Profile Data
    firstName: p.first_name || p.firstName || 'Unknown',
    lastName: p.last_name || p.lastName || 'Unknown',
    fullName: p.name || p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim() || 'Unknown',
    headline: p.headline || p.title,
    location: p.location || p.geo_location,
    company: p.company?.name || p.current_company?.name || p.company,
    position: p.position || p.current_positions?.[0]?.title || p.job_title,
    avatarUrl: p.profile_picture_url || p.avatar_url,
    summary: p.summary || p.profile_summary,
    jobDescription: p.job_description || JSON.stringify(p.current_positions || []),
    
    // Open Profile Detection (for InMail workflow)
    isOpenProfile: p.openProfile === true || p.open_profile === true || p.openInmail === true,
    
    // Pending Invitation (for duplicate checking)
    pendingInvitation: p.pending_invitation || false,
  })).filter((p: any) => p.linkedInUrl);

  console.log(`[Unipile API] ✅ Parsed ${profiles.length} profiles, nextCursor: ${nextCursor ? 'yes' : 'no'}`);

  return { profiles, nextCursor };
}

/**
 * Store prospects with enhanced duplicate checking (Step 2 logic)
 * Links prospects to their SearchAutomation
 * Returns actual created prospects (not just counts)
 */
async function storeProspectsWithDuplicateCheck(
  tenantId: string,
  linkedInAccountId: string,
  searchAutomationId: string,
  profiles: any[],
  source: string
): Promise<{ created: number; duplicates: number; openProfilesFound: number; newProspects: any[] }> {
  let created = 0;
  let duplicates = 0;
  let openProfilesFound = 0;
  const newProspects: any[] = [];

  for (const profile of profiles) {
    try {
      if (!profile.linkedInUrl?.trim()) continue;

      let normalizedUrl = profile.linkedInUrl.trim();
      if (!normalizedUrl.startsWith('http')) {
        normalizedUrl = `https://${normalizedUrl}`;
      }

      const fullName = profile.fullName || `${profile.firstName} ${profile.lastName}`.trim();

      // ============================================================
      // Step 2: Enhanced Duplicate Checking
      // Check: attendee_id, salesNavId, linkedInUrl, fullName
      // ============================================================
      const duplicateConditions: any[] = [
        { linkedInUrl: normalizedUrl },
      ];

      if (profile.linkedInId) {
        duplicateConditions.push({ linkedInId: profile.linkedInId });
      }
      if (profile.salesNavId) {
        duplicateConditions.push({ salesNavId: profile.salesNavId });
      }
      if (profile.attendeeId) {
        duplicateConditions.push({ attendeeId: profile.attendeeId });
      }
      // Also check by full name within the same tenant
      if (fullName && fullName !== 'Unknown') {
        duplicateConditions.push({ fullName: { equals: fullName, mode: 'insensitive' } });
      }

      const existing = await prisma.prospect.findFirst({
        where: {
          tenantId,
          OR: duplicateConditions,
        },
      });

      if (existing) {
        duplicates++;
        console.log(`⏭️ Skipping duplicate: ${fullName}`);
        continue;
      }

      // ============================================================
      // Step 2: Open Profile Workflow Logic
      // ============================================================
      const isOpenProfile = profile.isOpenProfile === true;
      const prospectStatus = isOpenProfile ? 'OPEN_PROFILE' : 'IN_PIPELINE';
      const getRequestValue = isOpenProfile ? 'Done' : 'Null';

      if (isOpenProfile) {
        openProfilesFound++;
      }

      const newProspect = await prisma.prospect.create({
        data: {
          linkedInUrl: normalizedUrl,
          linkedInId: profile.linkedInId || null,
          salesNavId: profile.salesNavId || null,
          attendeeId: profile.attendeeId || null,
          firstName: profile.firstName?.trim() || 'Unknown',
          lastName: profile.lastName?.trim() || 'Unknown',
          fullName: fullName,
          headline: profile.headline || null,
          location: profile.location || null,
          company: profile.company || null,
          position: profile.position || null,
          avatarUrl: profile.avatarUrl || null,
          summary: profile.summary || null,
          jobDescription: profile.jobDescription || null,
          // Step 2: Pipeline & Channel Tracking
          channel: 'Linkedin',
          isOpenProfile: isOpenProfile,
          getRequest: getRequestValue,
          emailVerified: 'Not yet',
          importFromUnipile: false,
          status: prospectStatus,
          source: source,
          tenantId,
          linkedInAccountId,
          searchAutomationId, // Link prospect to automation
          tags: [],
          painPoints: [],
          interests: [],
        },
      });

      // Add the created prospect to our return array
      newProspects.push(newProspect);
      created++;
      console.log(`✅ Created: ${fullName} | OpenProfile: ${isOpenProfile} | Status: ${prospectStatus}`);
    } catch (error: any) {
      console.error(`❌ Error storing ${profile.fullName}:`, error.message);
    }
  }

  return { created, duplicates, openProfilesFound, newProspects };
}

/**
 * Update daily stats for a SearchAutomation
 * Creates a new record for today if it doesn't exist, otherwise updates it
 */
async function updateDailyStats(
  searchAutomationId: string,
  updates: {
    prospectsScraped?: number;
    duplicatesSkipped?: number;
    openProfilesFound?: number;
    connectionsSent?: number;
    connectionsAccepted?: number;
    connectionsFailed?: number;
    firstMessagesSent?: number;
    secondMessagesSent?: number;
    thirdMessagesSent?: number;
    inmailsSent?: number;
    inmailsReplied?: number;
    repliesReceived?: number;
  }
): Promise<void> {
  // Get today's date at midnight (no time component)
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  try {
    // Try to find existing record for today
    const existingStats = await prisma.searchAutomationDailyStats.findUnique({
      where: {
        searchAutomationId_date: {
          searchAutomationId,
          date: today,
        },
      },
    });

    if (existingStats) {
      // Update existing record by incrementing values
      await prisma.searchAutomationDailyStats.update({
        where: { id: existingStats.id },
        data: {
          prospectsScraped: existingStats.prospectsScraped + (updates.prospectsScraped || 0),
          duplicatesSkipped: existingStats.duplicatesSkipped + (updates.duplicatesSkipped || 0),
          openProfilesFound: existingStats.openProfilesFound + (updates.openProfilesFound || 0),
          connectionsSent: existingStats.connectionsSent + (updates.connectionsSent || 0),
          connectionsAccepted: existingStats.connectionsAccepted + (updates.connectionsAccepted || 0),
          connectionsFailed: existingStats.connectionsFailed + (updates.connectionsFailed || 0),
          firstMessagesSent: existingStats.firstMessagesSent + (updates.firstMessagesSent || 0),
          secondMessagesSent: existingStats.secondMessagesSent + (updates.secondMessagesSent || 0),
          thirdMessagesSent: existingStats.thirdMessagesSent + (updates.thirdMessagesSent || 0),
          inmailsSent: existingStats.inmailsSent + (updates.inmailsSent || 0),
          inmailsReplied: existingStats.inmailsReplied + (updates.inmailsReplied || 0),
          repliesReceived: existingStats.repliesReceived + (updates.repliesReceived || 0),
        },
      });
    } else {
      // Create new record for today
      await prisma.searchAutomationDailyStats.create({
        data: {
          searchAutomationId,
          date: today,
          prospectsScraped: updates.prospectsScraped || 0,
          duplicatesSkipped: updates.duplicatesSkipped || 0,
          openProfilesFound: updates.openProfilesFound || 0,
          connectionsSent: updates.connectionsSent || 0,
          connectionsAccepted: updates.connectionsAccepted || 0,
          connectionsFailed: updates.connectionsFailed || 0,
          firstMessagesSent: updates.firstMessagesSent || 0,
          secondMessagesSent: updates.secondMessagesSent || 0,
          thirdMessagesSent: updates.thirdMessagesSent || 0,
          inmailsSent: updates.inmailsSent || 0,
          inmailsReplied: updates.inmailsReplied || 0,
          repliesReceived: updates.repliesReceived || 0,
        },
      });
    }

    console.log(`📊 Daily stats updated for automation: ${searchAutomationId}`);
  } catch (error: any) {
    console.error(`❌ Error updating daily stats:`, error.message);
    // Don't throw - stats tracking shouldn't break the main flow
  }
}

class LinkedInScrapingController {
  // Arrow function to preserve 'this' context
  setupSession = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { accountId } = req.body;
      if (!accountId) {
        return res.status(400).json({
          success: false,
          message: 'accountId is required',
        });
      }

      // Support multiple ID formats: database UUID, unipileId, or LinkedIn internal ID
      let account = await prisma.linkedInAccount.findFirst({
        where: {
          id: accountId,
          tenantId: user.tenantId,
        },
      });

      // If not found by database ID, try unipileId
      if (!account) {
        account = await prisma.linkedInAccount.findFirst({
          where: {
            unipileId: accountId,
            tenantId: user.tenantId,
          },
        });
      }

      // If still not found, try LinkedIn internal ID from unipileDetails
      if (!account) {
        const allAccounts = await prisma.linkedInAccount.findMany({
          where: { tenantId: user.tenantId },
        });

        account = allAccounts.find((acc: any) => {
          const unipileDetails = acc.unipileDetails as any;
          const linkedInId = unipileDetails?.connection_params?.im?.id;
          return linkedInId === accountId;
        });
      }

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'LinkedIn account not found',
          hint: 'Use the database "id" field from GET /api/v1/unipile/linkedin/accounts',
        });
      }

      // Use the database ID for setup
      console.log('✅ Account found for setup:', {
        providedId: accountId,
        databaseId: account.id,
        profileName: account.profileName,
      });

      // Check if running in headless environment
      const isHeadless = process.env.PLAYWRIGHT_HEADLESS === 'true';
      if (isHeadless) {
        return res.status(400).json({
          success: false,
          message: 'Browser setup requires a display. Cannot run in headless mode.',
          alternatives: {
            message: 'Use the Unipile API instead (no browser setup needed):',
            endpoint: 'POST /api/v1/unipile/linkedin/search',
            note: 'This uses your existing Unipile connection and works on servers.',
          },
          setupNote:
            'If you need Playwright scraper, run setup on a machine with a display (local development).',
        });
      }

      // Start setup process
      console.log('🚀 Starting browser setup...');
      console.log('📝 Instructions:');
      console.log('   1. Browser window will open');
      console.log('   2. Log into LinkedIn manually');
      console.log('   3. Wait for redirect to feed');
      console.log('   4. Browser will navigate to Sales Navigator');
      console.log('   5. Wait 15 seconds for cookies to be saved');

      await linkedInSalesNavScraper.setupSession(account.id);

      return res.json({
        success: true,
        message: 'Sales Navigator session setup complete! Cookies saved.',
        accountId: account.id,
        profileName: account.profileName,
        nextStep: 'You can now use POST /api/v1/unipile/linkedin/sales/scrape to scrape prospects.',
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  };

  /**
   * Scrape Sales Navigator prospects using Unipile API with cursor pagination
   * 
   * This follows the n8n workflow pattern:
   * 1. Find or create SearchAutomation for the search criteria
   * 2. Get/create ScrapingCursor for pagination
   * 3. Call Unipile API with cursor
   * 4. Store prospects linked to the automation
   * 5. Update cursor for next request
   */
  scrapeSalesNav = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        console.error('❌ Unauthorized: No tenantId found');
        return res.status(401).json({
          success: false,
          message: 'Authentication required',
        });
      }

      const { keywords, limit, accountId, resetCursor, automationName } = req.body;

      console.log('📝 Scrape request:', {
        tenantId: user.tenantId,
        accountId,
        keywords,
        limit,
        resetCursor,
        automationName,
      });

      if (!keywords || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'keywords and accountId are required',
        });
      }

      // ============================================================
      // Step 1: Find the LinkedIn account
      // ============================================================
      let account = await prisma.linkedInAccount.findFirst({
        where: {
          id: accountId,
          tenantId: user.tenantId,
        },
      });

      // If not found by database ID, try unipileId
      if (!account) {
        account = await prisma.linkedInAccount.findFirst({
          where: {
            unipileId: accountId,
            tenantId: user.tenantId,
          },
        });
      }

      // If still not found, try LinkedIn internal ID from unipileDetails
      if (!account) {
        const allAccounts = await prisma.linkedInAccount.findMany({
          where: { tenantId: user.tenantId },
        });

        account = allAccounts.find((acc: any) => {
          const unipileDetails = acc.unipileDetails as any;
          const linkedInId = unipileDetails?.connection_params?.im?.id;
          return linkedInId === accountId;
        }) || null;
      }

      if (!account) {
        console.error('❌ Account not found:', {
          accountId,
          tenantId: user.tenantId,
        });
        return res.status(404).json({
          success: false,
          message: 'LinkedIn account not found or does not belong to your tenant',
          hint: 'Use the database "id" field from GET /api/v1/unipile/linkedin/accounts',
        });
      }

      // Check if account has Unipile access
      if (!account.unipileId || account.status !== 'OK') {
        return res.status(400).json({
          success: false,
          message: 'LinkedIn account is not properly connected to Unipile',
          accountStatus: account.status,
          hint: 'Please reconnect your LinkedIn account via Unipile',
        });
      }

      const dbAccountId = account.id;
      console.log('✅ Account found:', {
        providedId: accountId,
        databaseId: dbAccountId,
        unipileId: account.unipileId,
        profileName: account.profileName,
      });

      // ============================================================
      // Step 2: Find or create SearchAutomation for this search
      // ============================================================
      const salesNavUrl = buildSalesNavSearchUrl(keywords);
      const name = automationName || generateAutomationName(keywords);

      // Find existing automation with same keywords for this tenant + account
      let automation = await prisma.searchAutomation.findFirst({
        where: {
          tenantId: user.tenantId,
          linkedInAccountId: dbAccountId,
          keywords: keywords,
        },
        include: {
          scrapingCursor: true,
        },
      });

      // Create new automation if not found
      if (!automation) {
        automation = await prisma.searchAutomation.create({
          data: {
            name,
            tenantId: user.tenantId,
            linkedInAccountId: dbAccountId,
            keywords,
            enabled: true,
            startDate: new Date(),
          },
          include: {
            scrapingCursor: true,
          },
        });
        console.log('📝 Created new SearchAutomation:', automation.id);
      }

      // ============================================================
      // Step 3: Get or create ScrapingCursor for this automation
      // ============================================================
      let cursor = automation.scrapingCursor;

      // Reset cursor if requested
      if (resetCursor && cursor) {
        cursor = await prisma.scrapingCursor.update({
          where: { id: cursor.id },
          data: {
            cursor: null,
            lastCursorValue: null,
            currentPage: 0,
            totalItemsFound: 0,
            isComplete: false,
            errorMessage: null,
            scrapedToday: 0,
          },
        });
        console.log('🔄 Cursor reset for automation:', automation.id);
      }

      // Create cursor if not exists
      if (!cursor) {
        cursor = await prisma.scrapingCursor.create({
          data: {
            searchAutomationId: automation.id,
            salesNavSearchUrl: salesNavUrl,
            itemsPerPage: ITEMS_PER_BATCH,
            dailyLimit: 100,
          },
        });
        console.log('📝 Created new ScrapingCursor for automation:', automation.id);
      }

      // ============================================================
      // Stop Condition: Check if cursor is complete (no more people)
      // ============================================================
      if (cursor.isComplete) {
        console.log('⏹️ Search is complete (no more results). Automation:', automation.id);
        return res.json({
          success: true,
          message: 'No more prospects available for this search. All results have been scraped.',
          isComplete: true,
          automationId: automation.id,
          automationName: automation.name,
          totalItemsFound: cursor.totalItemsFound,
          data: [],
          pagination: {
            cursor: null,
            hasMore: false,
            currentPage: cursor.currentPage,
            totalItemsFound: cursor.totalItemsFound,
          },
        });
      }

      // ============================================================
      // Step 4: Call Unipile API with cursor
      // ============================================================
      const result = await fetchProspectsFromUnipile(
        account.unipileId,
        keywords,
        salesNavUrl,
        cursor.cursor,
        limit || ITEMS_PER_BATCH
      );

      // ============================================================
      // Stop Condition: Cursor returns empty
      // ============================================================
      if (!result.profiles || result.profiles.length === 0) {
        console.log('⏹️ No more prospects found. Marking automation as complete:', automation.id);
        
        await prisma.scrapingCursor.update({
          where: { id: cursor.id },
          data: {
            isComplete: true,
            lastScrapedAt: new Date(),
          },
        });

        return res.json({
          success: true,
          message: 'No more prospects available for this search.',
          isComplete: true,
          automationId: automation.id,
          automationName: automation.name,
          totalItemsFound: cursor.totalItemsFound,
          data: [],
          pagination: {
            cursor: null,
            hasMore: false,
            currentPage: cursor.currentPage,
            totalItemsFound: cursor.totalItemsFound,
          },
        });
      }

      // ============================================================
      // Step 5: Store prospects linked to this automation
      // ============================================================
      const stored = await storeProspectsWithDuplicateCheck(
        user.tenantId,
        dbAccountId,
        automation.id, // Link prospects to automation
        result.profiles,
        automation.name
      );

      // ============================================================
      // Step 6: Update cursor and automation stats
      // ============================================================
      const updatedCursor = await prisma.scrapingCursor.update({
        where: { id: cursor.id },
        data: {
          cursor: result.nextCursor || null,
          lastCursorValue: cursor.cursor,
          currentPage: cursor.currentPage + 1,
          totalItemsFound: cursor.totalItemsFound + result.profiles.length,
          scrapedToday: cursor.scrapedToday + stored.created,
          lastScrapedAt: new Date(),
          isComplete: !result.nextCursor, // Mark complete if no next cursor
        },
      });

      // Update automation stats
      await prisma.searchAutomation.update({
        where: { id: automation.id },
        data: {
          lastRunAt: new Date(),
          totalRuns: { increment: 1 },
          totalProspectsFound: { increment: stored.created },
        },
      });

      // ============================================================
      // Step 7: Track daily stats for this automation
      // ============================================================
      await updateDailyStats(automation.id, {
        prospectsScraped: stored.created,
        duplicatesSkipped: stored.duplicates,
        openProfilesFound: stored.openProfilesFound,
      });

      console.log(`✅ Scraping completed: ${stored.created} new, ${stored.duplicates} duplicates`);
      console.log(`📍 Automation: ${automation.name} (${automation.id})`);
      console.log(`📍 Next cursor: ${result.nextCursor || 'END OF RESULTS'}`);

      // ============================================================
      // IMPORTANT: Only return NEWLY CREATED prospects (not duplicates)
      // This fixes the bug where frontend was adding duplicates to reserve
      // ============================================================
      return res.json({
        success: true,
        message: stored.created > 0 
          ? `Found ${stored.created} new prospects!` 
          : `All ${stored.duplicates} prospects were already in your database.`,
        automationId: automation.id,
        automationName: automation.name,
        data: stored.newProspects, // Only newly created prospects
        stats: {
          created: stored.created,
          duplicates: stored.duplicates,
          openProfilesFound: stored.openProfilesFound,
          totalReturned: result.profiles.length,
        },
        pagination: {
          cursor: result.nextCursor,
          hasMore: !!result.nextCursor,
          currentPage: updatedCursor.currentPage,
          totalItemsFound: updatedCursor.totalItemsFound,
        },
      });

    } catch (err: any) {
      console.error('❌ Scraping error:', err);
      return res.status(500).json({
        success: false,
        message: err.message,
        error: process.env.NODE_ENV === 'development' ? err.stack : undefined,
      });
    }
  };

  /**
   * Get all search automations for the current user
   */
  getAutomations = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const automations = await prisma.searchAutomation.findMany({
        where: { tenantId: user.tenantId },
        include: {
          scrapingCursor: {
            select: {
              currentPage: true,
              totalItemsFound: true,
              isComplete: true,
              lastScrapedAt: true,
              scrapedToday: true,
            },
          },
          linkedInAccount: {
            select: {
              profileName: true,
            },
          },
          _count: {
            select: {
              prospects: true,
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      });

      return res.json({
        success: true,
        data: automations.map(a => ({
          id: a.id,
          name: a.name,
          keywords: a.keywords,
          enabled: a.enabled,
          accountName: a.linkedInAccount?.profileName,
          totalProspects: a._count.prospects,
          cursor: a.scrapingCursor ? {
            currentPage: a.scrapingCursor.currentPage,
            totalItemsFound: a.scrapingCursor.totalItemsFound,
            isComplete: a.scrapingCursor.isComplete,
            lastScrapedAt: a.scrapingCursor.lastScrapedAt,
          } : null,
          createdAt: a.createdAt,
          lastRunAt: a.lastRunAt,
        })),
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  };

  /**
   * Get prospects for a specific automation
   */
  getAutomationProspects = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { automationId } = req.params;
      const { limit = 50, offset = 0, status } = req.query;

      // Verify automation belongs to tenant
      const automation = await prisma.searchAutomation.findFirst({
        where: {
          id: automationId,
          tenantId: user.tenantId,
        },
      });

      if (!automation) {
        return res.status(404).json({
          success: false,
          message: 'Automation not found',
        });
      }

      const whereClause: any = {
        searchAutomationId: automationId,
        tenantId: user.tenantId,
      };

      if (status) {
        whereClause.status = status;
      }

      const [prospects, total] = await Promise.all([
        prisma.prospect.findMany({
          where: whereClause,
          take: Number(limit),
          skip: Number(offset),
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            fullName: true,
            firstName: true,
            lastName: true,
            headline: true,
            company: true,
            location: true,
            linkedInUrl: true,
            avatarUrl: true,
            status: true,
            isOpenProfile: true,
            createdAt: true,
          },
        }),
        prisma.prospect.count({ where: whereClause }),
      ]);

      return res.json({
        success: true,
        data: {
          automation: {
            id: automation.id,
            name: automation.name,
            keywords: automation.keywords,
          },
          prospects,
          pagination: {
            total,
            limit: Number(limit),
            offset: Number(offset),
            hasMore: Number(offset) + prospects.length < total,
          },
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  };

  /**
   * Reset cursor for an automation (start over)
   */
  resetCursor = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { automationId } = req.body;

      if (!automationId) {
        return res.status(400).json({
          success: false,
          message: 'automationId is required',
        });
      }

      // Find automation
      const automation = await prisma.searchAutomation.findFirst({
        where: {
          id: automationId,
          tenantId: user.tenantId,
        },
        include: {
          scrapingCursor: true,
        },
      });

      if (!automation) {
        return res.status(404).json({
          success: false,
          message: 'Automation not found',
        });
      }

      if (automation.scrapingCursor) {
        await prisma.scrapingCursor.update({
          where: { id: automation.scrapingCursor.id },
          data: {
            cursor: null,
            lastCursorValue: null,
            currentPage: 0,
            totalItemsFound: 0,
            isComplete: false,
            errorMessage: null,
            scrapedToday: 0,
          },
        });
      }

      return res.json({
        success: true,
        message: 'Cursor reset successfully. Next scrape will start from the beginning.',
        automationId: automation.id,
        automationName: automation.name,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  };

  /**
   * Get detailed automation information with daily stats breakdown
   * Shows day-by-day activity for the automation
   */
  getAutomationDetails = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { automationId } = req.params;

      // Get automation with all related data
      const automation = await prisma.searchAutomation.findFirst({
        where: {
          id: automationId,
          tenantId: user.tenantId,
        },
        include: {
          scrapingCursor: true,
          linkedInAccount: {
            select: {
              id: true,
              profileName: true,
              profileUrl: true,
            },
          },
          dailyStats: {
            orderBy: { date: 'desc' },
          },
          _count: {
            select: {
              prospects: true,
            },
          },
        },
      });

      if (!automation) {
        return res.status(404).json({
          success: false,
          message: 'Automation not found',
        });
      }

      // Get prospect breakdown by status
      const prospectsByStatus = await prisma.prospect.groupBy({
        by: ['status'],
        where: {
          searchAutomationId: automationId,
          tenantId: user.tenantId,
        },
        _count: {
          status: true,
        },
      });

      // ============================================================
      // Calculate ACTUAL totals from prospect data (complete historical data)
      // This ensures we show accurate numbers even for pre-existing automations
      // ============================================================
      const [
        connectionsSentCount,
        connectionsAcceptedCount,
        firstMessagesSentCount,
        secondMessagesSentCount,
        thirdMessagesSentCount,
        inmailsSentCount,
        repliesCount,
        openProfilesCount,
      ] = await Promise.all([
        // Connections sent (has connectionSentAt)
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            connectionSentAt: { not: null },
          },
        }),
        // Connections accepted (status is CONNECTED, ACCEPTED_REQUEST, or has connectionAcceptedAt)
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            OR: [
              { status: 'CONNECTED' },
              { status: 'ACCEPTED_REQUEST' },
              { connectionAcceptedAt: { not: null } },
            ],
          },
        }),
        // First messages sent
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            sentFirstMessage: true,
          },
        }),
        // Second messages sent
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            sentSecondMessage: true,
          },
        }),
        // Third messages sent
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            sentThirdMessage: true,
          },
        }),
        // InMails sent
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            inmailSent: true,
          },
        }),
        // Replies received
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            hasReplied: true,
          },
        }),
        // Open profiles found
        prisma.prospect.count({
          where: {
            searchAutomationId: automationId,
            tenantId: user.tenantId,
            isOpenProfile: true,
          },
        }),
      ]);

      // Actual totals from database (complete historical data)
      const totals = {
        totalProspectsScraped: automation._count.prospects,
        totalOpenProfilesFound: openProfilesCount,
        totalConnectionsSent: connectionsSentCount,
        totalConnectionsAccepted: connectionsAcceptedCount,
        totalConnectionsFailed: 0, // Can calculate if needed
        totalFirstMessagesSent: firstMessagesSentCount,
        totalSecondMessagesSent: secondMessagesSentCount,
        totalThirdMessagesSent: thirdMessagesSentCount,
        totalInmailsSent: inmailsSentCount,
        totalInmailsReplied: 0, // Would need to track this separately
        totalRepliesReceived: repliesCount,
      };

      // Daily stats breakdown (for new activity tracking)
      // Note: This only contains data from when daily tracking was enabled
      const dailyStatsTotals = automation.dailyStats.reduce(
        (acc, day) => ({
          prospectsScraped: acc.prospectsScraped + day.prospectsScraped,
          duplicatesSkipped: acc.duplicatesSkipped + day.duplicatesSkipped,
          openProfilesFound: acc.openProfilesFound + day.openProfilesFound,
          connectionsSent: acc.connectionsSent + day.connectionsSent,
          connectionsAccepted: acc.connectionsAccepted + day.connectionsAccepted,
          connectionsFailed: acc.connectionsFailed + day.connectionsFailed,
          firstMessagesSent: acc.firstMessagesSent + day.firstMessagesSent,
          secondMessagesSent: acc.secondMessagesSent + day.secondMessagesSent,
          thirdMessagesSent: acc.thirdMessagesSent + day.thirdMessagesSent,
          inmailsSent: acc.inmailsSent + day.inmailsSent,
          inmailsReplied: acc.inmailsReplied + day.inmailsReplied,
          repliesReceived: acc.repliesReceived + day.repliesReceived,
        }),
        {
          prospectsScraped: 0,
          duplicatesSkipped: 0,
          openProfilesFound: 0,
          connectionsSent: 0,
          connectionsAccepted: 0,
          connectionsFailed: 0,
          firstMessagesSent: 0,
          secondMessagesSent: 0,
          thirdMessagesSent: 0,
          inmailsSent: 0,
          inmailsReplied: 0,
          repliesReceived: 0,
        }
      );

      // Format daily stats for display
      const dailyBreakdown = automation.dailyStats.map(day => ({
        date: day.date,
        dateFormatted: day.date.toLocaleDateString('en-US', { 
          weekday: 'short', 
          month: 'short', 
          day: 'numeric' 
        }),
        scraping: {
          prospectsScraped: day.prospectsScraped,
          duplicatesSkipped: day.duplicatesSkipped,
          openProfilesFound: day.openProfilesFound,
        },
        connections: {
          sent: day.connectionsSent,
          accepted: day.connectionsAccepted,
          failed: day.connectionsFailed,
        },
        messages: {
          firstMessages: day.firstMessagesSent,
          secondMessages: day.secondMessagesSent,
          thirdMessages: day.thirdMessagesSent,
          totalMessages: day.firstMessagesSent + day.secondMessagesSent + day.thirdMessagesSent,
        },
        inmails: {
          sent: day.inmailsSent,
          replied: day.inmailsReplied,
        },
        repliesReceived: day.repliesReceived,
      }));

      return res.json({
        success: true,
        data: {
          automation: {
            id: automation.id,
            name: automation.name,
            description: automation.description,
            keywords: automation.keywords,
            location: automation.location,
            industry: automation.industry,
            jobTitles: automation.jobTitles,
            enabled: automation.enabled,
            scheduleInterval: automation.scheduleInterval,
            autoSendInvitations: automation.autoSendInvitations,
            startDate: automation.startDate,
            endDate: automation.endDate,
            createdAt: automation.createdAt,
            lastRunAt: automation.lastRunAt,
            totalRuns: automation.totalRuns,
          },
          linkedInAccount: automation.linkedInAccount,
          cursor: automation.scrapingCursor ? {
            currentPage: automation.scrapingCursor.currentPage,
            totalItemsFound: automation.scrapingCursor.totalItemsFound,
            isComplete: automation.scrapingCursor.isComplete,
            lastScrapedAt: automation.scrapingCursor.lastScrapedAt,
            scrapedToday: automation.scrapingCursor.scrapedToday,
          } : null,
          prospectStats: {
            totalProspects: automation._count.prospects,
            byStatus: prospectsByStatus.reduce((acc, item) => {
              acc[item.status] = item._count.status;
              return acc;
            }, {} as Record<string, number>),
          },
          // Actual totals from database (complete historical data)
          totals,
          // Daily breakdown totals (only from when daily tracking was enabled)
          dailyStatsTotals,
          dailyBreakdown,
          daysTracked: automation.dailyStats.length,
          // Note for frontend
          note: automation.dailyStats.length === 0 
            ? 'Daily tracking just started. Totals show complete historical data, daily breakdown will populate as new activity occurs.'
            : undefined,
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  };

  /**
   * Get cursor status for an automation
   */
  getCursorStatus = async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user;
      if (!user?.tenantId) {
        return res.status(401).json({ success: false });
      }

      const { keywords, accountId } = req.query;

      if (!keywords || !accountId) {
        return res.status(400).json({
          success: false,
          message: 'keywords and accountId query params are required',
        });
      }

      // Find automation with these keywords
      const automation = await prisma.searchAutomation.findFirst({
        where: {
          tenantId: user.tenantId,
          linkedInAccountId: accountId as string,
          keywords: keywords as string,
        },
        include: {
          scrapingCursor: true,
        },
      });

      if (!automation) {
        return res.json({
          success: true,
          exists: false,
          message: 'No automation found for this search. First scrape will create one.',
        });
      }

      return res.json({
        success: true,
        exists: true,
        automation: {
          id: automation.id,
          name: automation.name,
          keywords: automation.keywords,
          totalProspectsFound: automation.totalProspectsFound,
        },
        cursor: automation.scrapingCursor ? {
          currentPage: automation.scrapingCursor.currentPage,
          totalItemsFound: automation.scrapingCursor.totalItemsFound,
          isComplete: automation.scrapingCursor.isComplete,
          lastScrapedAt: automation.scrapingCursor.lastScrapedAt,
          hasMore: !automation.scrapingCursor.isComplete,
        } : null,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        message: err.message,
      });
    }
  };

  getStatus = async (req: AuthRequest, res: Response) => {
    const user = req.user;
    
    // Get automations for this tenant
    const automations = user?.tenantId ? await prisma.searchAutomation.findMany({
      where: { tenantId: user.tenantId },
      include: {
        scrapingCursor: {
          select: {
            currentPage: true,
            totalItemsFound: true,
            isComplete: true,
            lastScrapedAt: true,
          },
        },
        _count: {
          select: { prospects: true },
        },
      },
      orderBy: { lastRunAt: 'desc' },
      take: 10,
    }) : [];

    return res.json({
      success: true,
      method: 'Unipile API with SearchAutomation-based Cursor Pagination',
      description: 'Each search creates a SearchAutomation with its own cursor. Prospects are linked to their source automation.',
      features: [
        'Automation-based pagination - each search has its own cursor',
        'Prospects linked to source automation for tracking',
        'User isolation - automations are per-tenant + per-account',
        'Enhanced duplicate checking (attendee_id, salesNavId, linkedInUrl, fullName)',
        'Open Profile detection for InMail workflow',
      ],
      recentAutomations: automations.map(a => ({
        id: a.id,
        name: a.name,
        keywords: a.keywords,
        prospectCount: a._count.prospects,
        cursor: a.scrapingCursor,
      })),
    });
  };
}

export const linkedInScrapingController = new LinkedInScrapingController();

// Export the updateDailyStats function for use by cron jobs
export { updateDailyStats };
