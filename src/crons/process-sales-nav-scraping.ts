import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { unipileConfig } from '../config/unipile.js';
import axios from 'axios';

/**
 * Step 2: Scheduled Sales Navigator Scraping Cron Job
 * 
 * What It Does:
 * 1. Runs automatically multiple times per day (every 4 hours)
 * 2. Gets cursor/bookmark from ScrapingCursor table
 * 3. Calls Unipile API to get 10 people from Sales Nav search
 * 4. Stores prospects with duplicate checking and Open Profile logic
 * 5. Updates cursor for next run
 * 
 * Stop Conditions:
 * - Cursor returns empty (no more people)
 * - Daily limit reached
 * - Automation is disabled/paused
 */

// Items to fetch per request (as per Step 2 spec: 10 people)
const ITEMS_PER_BATCH = 10;

export function startSalesNavScrapingCron() {
  // Run every 4 hours: at 00:00, 04:00, 08:00, 12:00, 16:00, 20:00
  cron.schedule('0 */4 * * *', async () => {
    console.log('[SalesNav Cron] 🚀 Starting scheduled Sales Navigator scraping...');
    
    try {
      await processAllEnabledAutomations();
    } catch (error: any) {
      console.error('[SalesNav Cron] ❌ Error in scheduled scraping:', error.message);
    }
    
    console.log('[SalesNav Cron] ✅ Scheduled scraping cycle completed');
  });

  console.log('✅ Sales Navigator scraping cron job started (runs every 4 hours)');
}

/**
 * Process all enabled SearchAutomations
 */
async function processAllEnabledAutomations() {
  // Get all enabled search automations
  const automations = await prisma.searchAutomation.findMany({
    where: {
      enabled: true,
    },
    include: {
      tenant: true,
      scrapingCursor: true,
    },
  });

  console.log(`[SalesNav Cron] Found ${automations.length} enabled automations`);

  for (const automation of automations) {
    try {
      await processAutomation(automation);
      
      // Add delay between automations to avoid rate limiting
      await delay(5000 + Math.random() * 5000);
    } catch (error: any) {
      console.error(`[SalesNav Cron] ❌ Error processing automation ${automation.id}:`, error.message);
    }
  }
}

/**
 * Process a single SearchAutomation
 */
async function processAutomation(automation: any) {
  console.log(`[SalesNav Cron] 📋 Processing automation: ${automation.name} (${automation.id})`);

  // Get or create ScrapingCursor
  let cursor = automation.scrapingCursor;
  
  if (!cursor) {
    cursor = await prisma.scrapingCursor.create({
      data: {
        searchAutomationId: automation.id,
        salesNavSearchUrl: buildSalesNavUrl(automation),
        itemsPerPage: ITEMS_PER_BATCH,
        dailyLimit: 100,
      },
    });
    console.log(`[SalesNav Cron] Created new cursor for automation ${automation.id}`);
  }

  // ============================================================
  // Stop Condition 1: Check if cursor is complete (no more people)
  // ============================================================
  if (cursor.isComplete) {
    console.log(`[SalesNav Cron] ⏹️ Automation ${automation.id} is complete (cursor empty). Skipping.`);
    return;
  }

  // ============================================================
  // Stop Condition 2: Check daily limit
  // ============================================================
  // Reset daily count if it's a new day
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const lastReset = new Date(cursor.lastResetDate);
  lastReset.setHours(0, 0, 0, 0);

  if (today > lastReset) {
    // New day, reset counter
    cursor = await prisma.scrapingCursor.update({
      where: { id: cursor.id },
      data: {
        scrapedToday: 0,
        lastResetDate: new Date(),
      },
    });
    console.log(`[SalesNav Cron] 🔄 Reset daily counter for automation ${automation.id}`);
  }

  if (cursor.scrapedToday >= cursor.dailyLimit) {
    console.log(`[SalesNav Cron] ⏹️ Daily limit reached for automation ${automation.id} (${cursor.scrapedToday}/${cursor.dailyLimit}). Skipping.`);
    return;
  }

  // ============================================================
  // Get LinkedIn Account for this tenant
  // ============================================================
  const linkedInAccount = await prisma.linkedInAccount.findFirst({
    where: {
      tenantId: automation.tenantId,
      isActive: true,
      status: 'OK',
      accountType: 'SALES_NAVIGATOR',
    },
  });

  if (!linkedInAccount?.unipileId) {
    console.log(`[SalesNav Cron] ⚠️ No active Sales Navigator account found for tenant ${automation.tenantId}. Skipping.`);
    return;
  }

  // ============================================================
  // Call Unipile API to get prospects
  // ============================================================
  try {
    const result = await fetchProspectsFromUnipile(
      linkedInAccount.unipileId,
      automation,
      cursor.cursor // Pass the cursor for pagination
    );

    // ============================================================
    // Stop Condition 3: Cursor returns empty
    // ============================================================
    if (!result.profiles || result.profiles.length === 0) {
      console.log(`[SalesNav Cron] ⏹️ No more prospects found. Marking automation ${automation.id} as complete.`);
      
      await prisma.scrapingCursor.update({
        where: { id: cursor.id },
        data: {
          isComplete: true,
          lastScrapedAt: new Date(),
        },
      });
      return;
    }

    // ============================================================
    // Store prospects with Step 2 logic
    // ============================================================
    const stored = await storeProspectsWithStep2Logic(
      automation.tenantId,
      linkedInAccount.id,
      result.profiles,
      automation.name || 'Sales Nav Automation'
    );

    // ============================================================
    // Update cursor for next run
    // ============================================================
    await prisma.scrapingCursor.update({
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

    console.log(`[SalesNav Cron] ✅ Automation ${automation.id}: Created ${stored.created}, Duplicates ${stored.duplicates}`);

  } catch (error: any) {
    // Log error to cursor
    await prisma.scrapingCursor.update({
      where: { id: cursor.id },
      data: {
        errorMessage: error.message,
        lastScrapedAt: new Date(),
      },
    });
    throw error;
  }
}

/**
 * Build Sales Navigator search URL from automation filters
 */
function buildSalesNavUrl(automation: any): string {
  const parts: string[] = [];

  if (automation.keywords) parts.push(automation.keywords);
  if (automation.location) parts.push(automation.location);
  if (automation.industry) parts.push(automation.industry);

  const keywordString = parts.join(' ') || 'professional';

  return `https://www.linkedin.com/sales/search/people?query=(keywords:${encodeURIComponent(keywordString)})`;
}

/**
 * Fetch prospects from Unipile API with cursor pagination
 */
async function fetchProspectsFromUnipile(
  unipileId: string,
  automation: any,
  cursor?: string | null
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

  // Build search parameters
  const searchParams: any = {
    account_id: unipileId,
    limit: ITEMS_PER_BATCH, // 10 as per Step 2 spec
  };

  // Add cursor for pagination
  if (cursor) {
    searchParams.cursor = cursor;
  }

  // Add filters from automation
  if (automation.keywords) {
    searchParams.keywords = automation.keywords;
  }
  if (automation.location) {
    searchParams.locations = automation.location.split(',').map((l: string) => l.trim());
  }
  if (automation.industry) {
    searchParams.industries = automation.industry.split(',').map((i: string) => i.trim());
  }

  console.log(`[SalesNav Cron] 🔍 Fetching from Unipile with cursor: ${cursor || 'START'}`);

  // Try different endpoints
  const endpoints = [
    `${apiUrl}/api/v1/accounts/${unipileId}/search/people`,
    `${apiUrl}/api/v1/accounts/${unipileId}/sales-navigator/search`,
    `${apiUrl}/api/v1/search/people`,
  ];

  let response: any = null;
  let lastError: any = null;

  for (const endpoint of endpoints) {
    try {
      response = await axios.post(endpoint, searchParams, {
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
        timeout: 30000,
      });
      console.log(`[SalesNav Cron] ✅ Success with ${endpoint}`);
      break;
    } catch (error: any) {
      lastError = error;
      console.log(`[SalesNav Cron] ❌ Failed ${endpoint}: ${error.response?.status || error.message}`);
    }
  }

  if (!response) {
    throw new Error(`All Unipile endpoints failed: ${lastError?.message}`);
  }

  const results = response.data?.data || response.data?.results || response.data || [];
  const nextCursor = response.data?.cursor || response.data?.next_cursor || null;

  // Transform results
  const profiles = Array.isArray(results) ? results.map((p: any) => ({
    linkedInUrl: p.profile_url || p.public_profile_url || 
                (p.public_identifier ? `https://linkedin.com/in/${p.public_identifier}` : null),
    linkedInId: p.member_urn || p.urn_id || p.id,
    salesNavId: p.fsd_profile_id || p.sales_nav_id || 
               (p.id?.startsWith?.('ACo') || p.id?.startsWith?.('ACw') ? p.id : null),
    attendeeId: p.attendee_id || null,
    firstName: p.first_name || p.firstName || 'Unknown',
    lastName: p.last_name || p.lastName || 'Unknown',
    fullName: p.full_name || p.name || `${p.first_name || ''} ${p.last_name || ''}`.trim() || 'Unknown',
    headline: p.headline || p.title,
    location: p.location || p.geo_location,
    company: p.company?.name || p.current_company?.name || p.company,
    position: p.position || p.current_position?.title || p.job_title,
    avatarUrl: p.profile_picture_url || p.avatar_url,
    summary: p.summary || p.profile_summary,
    jobDescription: p.job_description || p.current_positions?.[0]?.description,
    isOpenProfile: p.openProfile === true || p.open_profile === true || p.openInmail === true,
  })).filter((p: any) => p.linkedInUrl) : [];

  return { profiles, nextCursor };
}

/**
 * Store prospects with Step 2 enhanced logic
 * - Enhanced duplicate checking (attendee_id, salesNavId, fullName)
 * - Open Profile workflow (status based on isOpenProfile)
 */
async function storeProspectsWithStep2Logic(
  tenantId: string,
  linkedInAccountId: string,
  profiles: any[],
  source: string
): Promise<{ created: number; duplicates: number }> {
  let created = 0;
  let duplicates = 0;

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
        continue;
      }

      // ============================================================
      // Step 2: Open Profile Workflow Logic
      // ============================================================
      const isOpenProfile = profile.isOpenProfile === true;
      const prospectStatus = isOpenProfile ? 'OPEN_PROFILE' : 'IN_PIPELINE';
      const getRequestValue = isOpenProfile ? 'Done' : 'Null';

      await prisma.prospect.create({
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
          tags: [],
          painPoints: [],
          interests: [],
        },
      });

      created++;
      console.log(`[SalesNav Cron] ✅ Created: ${fullName} | OpenProfile: ${isOpenProfile} | Status: ${prospectStatus}`);
    } catch (error: any) {
      console.error(`[SalesNav Cron] ❌ Error storing ${profile.fullName}:`, error.message);
    }
  }

  return { created, duplicates };
}

/**
 * Helper: Delay function
 */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Manual trigger for testing
 */
export async function triggerSalesNavScrapingManually() {
  console.log('[SalesNav Cron] 🔧 Manual trigger initiated...');
  await processAllEnabledAutomations();
  console.log('[SalesNav Cron] 🔧 Manual trigger completed');
}

