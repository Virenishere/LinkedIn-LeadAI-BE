import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import { connectionQueue } from '../../queues/connection.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';
import { getLimitsForAccount } from '../../config/linkedin-limits.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { updateDailyStats } from '../linkedin/linkedin-scraping.controller.js';
import { aiService } from '../ai/ai.service.js';
import { openai } from '../../config/openai.js';
import axios from 'axios';

/**
 * Connection Request Service
 * Handles LinkedIn connection requests with rate limiting
 */

interface SendConnectionOptions {
  prospectId: string;
  message?: string;
  delay?: number; // Delay in milliseconds
}

class ConnectionService {
  // Rate limits now dynamic based on account type
  private readonly MIN_DELAY_MS = 180000; // 3 minutes
  private readonly MAX_DELAY_MS = 300000; // 5 minutes

  /**
   * Get daily connection limit for a LinkedIn account based on its type
   */
  private async getDailyLimit(linkedInAccountId: string): Promise<number> {
    const account = await prisma.linkedInAccount.findUnique({
      where: { id: linkedInAccountId },
      select: { accountType: true },
    });
    
    if (!account) {
      throw new Error('LinkedIn account not found');
    }
    
    const limits = getLimitsForAccount(account.accountType);
    return limits.dailyConnectionRequests;
  }

  /**
   * Send connection request to a prospect
   */
  async sendConnectionRequest(
    tenantId: string,
    linkedInAccountId: string,
    prospectId: string,
    message?: string
  ) {
    // Verify prospect belongs to tenant
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    if (prospect.status !== 'SCRAPED' && prospect.status !== 'ENRICHED') {
      throw new Error(`Cannot send connection request. Prospect status: ${prospect.status}`);
    }

    // Check rate limits
    await this.checkRateLimits(tenantId, linkedInAccountId);

    // Calculate random delay to mimic human behavior
    const delay = this.calculateRandomDelay();

    // Add to queue
    const job = await connectionQueue.add(
      'send-connection',
      {
        tenantId,
        linkedInAccountId,
        prospectId,
        message,
      },
      {
        delay,
      }
    );

    // Update prospect status
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        status: 'CONNECTION_PENDING' as ProspectStatus,
      },
    });

    return {
      jobId: job.id,
      status: 'queued',
      estimatedSendTime: new Date(Date.now() + delay),
      message: 'Connection request queued',
    };
  }

  /**
   * Send bulk connection requests
   */
  async sendBulkConnections(
    tenantId: string,
    linkedInAccountId: string,
    prospectIds: string[],
    message?: string
  ) {
    const results = [];

    for (const prospectId of prospectIds) {
      try {
        const result = await this.sendConnectionRequest(
          tenantId,
          linkedInAccountId,
          prospectId,
          message
        );
        results.push({ prospectId, success: true, ...result });
      } catch (error: any) {
        results.push({
          prospectId,
          success: false,
          error: error.message,
        });
      }
    }

    return results;
  }

  /**
   * Actually send the connection via Unipile (called by worker)
   */
  async executeConnectionRequest(
    tenantId: string,
    linkedInAccountId: string,
    prospectId: string,
    message?: string
  ) {
    if (!unipile) {
      throw new Error('Unipile client not configured');
    }

    // Get LinkedIn account
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        id: linkedInAccountId,
        tenantId,
        isActive: true,
      },
    });

    if (!linkedInAccount) {
      throw new Error('LinkedIn account not found or inactive');
    }

    if (!linkedInAccount.unipileId) {
      throw new Error('LinkedIn account is not connected to Unipile');
    }

    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    // Get LinkedIn ID (provider_id) from prospect
    // LinkedIn ID can be in linkedInId field or extracted from linkedInUrl
    let providerId = prospect.linkedInId;
    
    if (!providerId && prospect.linkedInUrl) {
      // Extract LinkedIn ID from URL
      // Format: https://linkedin.com/in/username or https://www.linkedin.com/in/username
      const urlMatch = prospect.linkedInUrl.match(/linkedin\.com\/in\/([^\/\?]+)/);
      if (urlMatch) {
        providerId = urlMatch[1];
      }
    }

    if (!providerId) {
      throw new Error('Prospect LinkedIn ID not found. Cannot send connection request without LinkedIn ID.');
    }

    try {
      // Prepare API URL
      let apiUrl = unipileConfig.dsn;
      if (!apiUrl.startsWith("http://") && !apiUrl.startsWith("https://")) {
        apiUrl = `https://${apiUrl}`;
      }
      apiUrl = apiUrl.replace(/\/$/, "");

      // Prepare request body according to Unipile API docs
      const requestBody: any = {
        provider_id: providerId,
        account_id: linkedInAccount.unipileId,
      };

      // Add optional message (max 300 chars)
      if (message && message.trim()) {
        if (message.length > 300) {
          throw new Error('Invitation message cannot exceed 300 characters');
        }
        requestBody.message = message.trim();
      }

      // Note: Prospect model doesn't have email field - would need to add if required
      // if (prospect.email) {
      //   requestBody.user_email = prospect.email;
      // }

      console.log(`[executeConnectionRequest] Sending invitation to ${providerId} via Unipile API`);
      console.log(`[executeConnectionRequest] Account ID: ${linkedInAccount.unipileId}`);
      console.log(`[executeConnectionRequest] Endpoint: ${apiUrl}/api/v1/users/invite`);

      // Send connection request via Unipile API
      const response = await axios.post(
        `${apiUrl}/api/v1/users/invite`,
        requestBody,
        {
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }
      );

      const result = response.data;
      console.log(`[executeConnectionRequest] ✅ Invitation sent successfully`);
      console.log(`[executeConnectionRequest] Invitation ID: ${result.invitation_id}`);
      
      if (result.usage) {
        console.log(`[executeConnectionRequest] Usage: ${result.usage}%`);
      }

      // Update prospect with invitation ID
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          status: 'CONNECTION_PENDING' as ProspectStatus,
          connectionSentAt: new Date(),
          // Store invitation ID if available
          ...(result.invitation_id && { 
            notes: prospect.notes 
              ? `${prospect.notes}\nInvitation ID: ${result.invitation_id}`
              : `Invitation ID: ${result.invitation_id}`
          }),
        },
      });

      // Update daily usage
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      await prisma.dailyAccountUsage.upsert({
        where: {
          linkedInAccountId_date: {
            linkedInAccountId,
            date: today,
          },
        },
        create: {
          linkedInAccountId,
          date: today,
          connectionsSent: 1,
          inMailsSent: 0,
          messagesSent: 0,
        },
        update: {
          connectionsSent: { increment: 1 },
        },
      });

      // Log usage
      await this.logUsage(tenantId, 'CONNECTION');

      return {
        success: true,
        prospectId,
        invitationId: result.invitation_id,
        usage: result.usage,
        unipileResult: result,
      };
    } catch (error: any) {
      console.error('[executeConnectionRequest] ❌ Connection request failed:', error.message);
      
      // Handle specific Unipile API errors
      if (error.response) {
        const status = error.response.status;
        const errorData = error.response.data;
        
        console.error(`[executeConnectionRequest] Unipile API error: ${status}`);
        console.error(`[executeConnectionRequest] Error details:`, errorData);

        let errorMessage = 'Failed to send connection request';
        
        switch (status) {
          case 400:
            errorMessage = errorData?.message || 'Bad request - check invitation message length (max 300 chars)';
            break;
          case 401:
            errorMessage = 'Unauthorized - LinkedIn account appears to be disconnected';
            break;
          case 403:
            errorMessage = 'Forbidden - Feature not subscribed or not authenticated properly';
            break;
          case 404:
            errorMessage = 'Account not found in Unipile';
            break;
          case 422:
            errorMessage = 'Invalid account - account is not designed for this feature';
            break;
          case 429:
            errorMessage = 'Too many requests - provider cannot accept more requests. Please try again later.';
            break;
          case 500:
            errorMessage = errorData?.type === 'errors/provider_error' 
              ? 'Provider error - LinkedIn is experiencing operational problems'
              : 'Internal server error';
            break;
          case 501:
            errorMessage = 'Feature not implemented yet';
            break;
          case 503:
            errorMessage = 'Service unavailable - no client session or network issues';
            break;
          case 504:
            errorMessage = 'Request timeout - please try again';
            break;
          default:
            errorMessage = errorData?.message || error.message || 'Unknown error';
        }

        // Update prospect status to indicate failure
        await prisma.prospect.update({
          where: { id: prospectId },
          data: {
            notes: `Connection request failed: ${errorMessage}`,
          },
        });

        throw new Error(errorMessage);
      }

      // Update prospect status to indicate failure
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          notes: `Connection request failed: ${error.message}`,
        },
      });

      throw error;
    }
  }

  /**
   * Sync accepted connections from LinkedIn (Step 5: The Update Checker)
   * 
   * What It Does:
   * LinkedIn doesn't tell you instantly when someone accepts your connection request.
   * This method checks Unipile periodically to find newly accepted connections and updates their status.
   * 
   * How It Works:
   * 1. Get Relations List - Calls Unipile API: GET /api/v1/users/relations
   * 2. Match Against Database - Search by member_id (LinkedIn URN), public_identifier (username), or LinkedIn URL
   * 3. Update Status - Set status to "ACCEPTED_REQUEST" and save connection timestamp
   * 4. Trigger Enrichment - Prospects will be picked up by enrichment flow
   * 
   * NOTE: Uses /users/relations endpoint instead of /users/chats because:
   * - Chats only returns connections with message history
   * - Relations returns ALL connections including newly accepted ones without messages
   */
  async syncAcceptedConnections(tenantId: string, linkedInAccountId: string) {
    if (!unipileConfig.enabled) {
      throw new Error('Unipile is not configured');
    }

    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        id: linkedInAccountId,
        tenantId,
        isActive: true,
      },
      select: {
        id: true,
        unipileId: true,
        profileName: true,
        connectionSyncCursor: true,
        connectionSyncPage: true,
        connectionSyncTotalPages: true,
        lastConnectionSyncAt: true,
      },
    });

    if (!linkedInAccount) {
      throw new Error('LinkedIn account not found');
    }

    if (!linkedInAccount.unipileId) {
      throw new Error('LinkedIn account is not connected to Unipile');
    }

    try {
      console.log(`[Step 5] 🔄 Starting connection sync for account: ${linkedInAccount.profileName || linkedInAccountId}`);

      // Step 1: Incremental sync - only fetch new connections since last sync
      const lastSyncCursor = linkedInAccount.connectionSyncCursor;
      const lastSyncPage = linkedInAccount.connectionSyncPage || 0;
      const lastSyncTotalPages = linkedInAccount.connectionSyncTotalPages || 0;

      console.log(`[Step 5] 📊 Last sync state for account ${linkedInAccountId}:`, {
        lastSyncPage,
        lastSyncTotalPages,
        hasCursor: !!lastSyncCursor,
        cursorPreview: lastSyncCursor ? lastSyncCursor.substring(0, 50) + '...' : null,
        lastSyncAt: linkedInAccount.lastConnectionSyncAt?.toISOString() || 'never',
        rawFields: {
          connectionSyncCursor: linkedInAccount.connectionSyncCursor,
          connectionSyncPage: linkedInAccount.connectionSyncPage,
          connectionSyncTotalPages: linkedInAccount.connectionSyncTotalPages,
        },
      });

      let allConnections: any[] = [];
      let currentPage = lastSyncPage; // Start from last processed page
      let fetchCursor: string | null = lastSyncCursor;
      let pagesFetched = 0;
      
      // Configuration
      const isFirstSync = !lastSyncCursor && lastSyncTotalPages === 0;
      const MAX_PAGES_PER_INCREMENTAL_SYNC = 10; // Limit for incremental syncs
      const MAX_PAGES_FIRST_SYNC = 1000; // Very high limit for first sync (safety net)
      const DELAY_BETWEEN_PAGES_MS = 3000; // 3 seconds delay between page fetches to avoid rate limits
      const SAVE_STATE_EVERY_N_PAGES = 5; // Save state every N pages for resumability (reduced for better persistence)
      
      let currentTotalPages = lastSyncTotalPages;
      const maxPagesForThisSync = isFirstSync ? MAX_PAGES_FIRST_SYNC : MAX_PAGES_PER_INCREMENTAL_SYNC;

      // Helper function to add delay between requests
      const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

      // Helper function to save state periodically
      const saveStatePeriodically = async (page: number, cursor: string | null, totalPages: number) => {
        try {
          const updateResult = await prisma.linkedInAccount.update({
            where: { id: linkedInAccountId },
            data: {
              connectionSyncCursor: cursor,
              connectionSyncPage: page,
              connectionSyncTotalPages: totalPages,
              lastConnectionSyncAt: new Date(),
            },
            select: {
              connectionSyncCursor: true,
              connectionSyncPage: true,
              connectionSyncTotalPages: true,
            },
          });
          console.log(`[Step 5] 💾 Progress saved: page ${page}/${totalPages || '?'}, cursor: ${cursor ? 'exists' : 'none'}`);
          console.log(`[Step 5] ✅ Verified saved state:`, {
            savedPage: updateResult.connectionSyncPage,
            savedTotalPages: updateResult.connectionSyncTotalPages,
            savedCursor: updateResult.connectionSyncCursor ? 'exists' : 'none',
          });
        } catch (error: any) {
          console.error(`[Step 5] ❌ Failed to save progress state:`, error.message);
          console.error(`[Step 5] ❌ Error details:`, error);
          // Don't throw - continue syncing even if state save fails
        }
      };

      // Step 1: Fetch new connections starting from last cursor
      // If we have a last cursor, start from there (incremental)
      // Otherwise, start from beginning (first sync)
      if (lastSyncCursor) {
        // Incremental sync - start from next page after last processed
        console.log(`[Step 5] 🔄 Incremental sync - starting from page ${lastSyncPage + 1} (cursor exists)`);
        console.log(`[Step 5] ⏱️ Will fetch up to ${maxPagesForThisSync} pages`);
      } else {
        // First sync or no cursor - start from beginning
        console.log(`[Step 5] 🔄 First sync detected - will sync all connections until the end`);
        console.log(`[Step 5] ⏱️ Will fetch up to ${maxPagesForThisSync} pages with ${DELAY_BETWEEN_PAGES_MS}ms delay between pages`);
        currentPage = 0; // Will be incremented to 1 on first fetch
      }

      while (pagesFetched < maxPagesForThisSync) {
        // Add delay before fetching (except for first page)
        if (pagesFetched > 0) {
          console.log(`[Step 5] ⏳ Waiting ${DELAY_BETWEEN_PAGES_MS / 1000}s before fetching next page...`);
          await delay(DELAY_BETWEEN_PAGES_MS);
        }

        const relationsResult = await linkedinService.getRelations({
          tenantId,
          accountId: linkedInAccount.unipileId,
          limit: 100,
          cursor: fetchCursor || undefined,
        });

        if (!relationsResult.success || !relationsResult.available) {
          console.log(`[Step 5] ⚠️ Relations endpoint not available: ${relationsResult.message}`);
          break;
        }

        const items = relationsResult.items || [];
        currentPage++; // Increment to current page number
        pagesFetched++;

        console.log(`[Step 5] 📥 Got ${items.length} connections on page ${currentPage} (${pagesFetched}/${maxPagesForThisSync} pages fetched)`);
        allConnections = [...allConnections, ...items];

        // Update cursor for next iteration
        fetchCursor = relationsResult.cursor || null;

        // If no more cursor, we've reached the end
        if (!fetchCursor) {
          currentTotalPages = currentPage;
          console.log(`[Step 5] 📊 Reached end - total pages: ${currentTotalPages}`);
          break;
        }

        // Save state periodically during first sync for resumability
        // Also save after every page if we're close to the limit or if it's been a while
        if (isFirstSync) {
          if (pagesFetched % SAVE_STATE_EVERY_N_PAGES === 0 || pagesFetched === maxPagesForThisSync - 1) {
            await saveStatePeriodically(currentPage, fetchCursor, currentTotalPages);
          }
        } else {
          // For incremental syncs, save state every few pages too
          if (pagesFetched % 5 === 0) {
            await saveStatePeriodically(currentPage, fetchCursor, currentTotalPages);
          }
        }
      }

      // If we stopped due to limit but still have cursor, we know there are more pages
      if (fetchCursor && pagesFetched >= maxPagesForThisSync) {
        // We don't know exact total, but we know we haven't reached the end
        // Update total pages to at least current page (we know there are more)
        if (currentPage > currentTotalPages) {
          currentTotalPages = currentPage;
        }
        if (isFirstSync) {
          console.log(`[Step 5] ⚠️ Reached safety limit (${maxPagesForThisSync} pages) - more pages exist`);
          console.log(`[Step 5] 💡 Next sync will continue from page ${currentPage + 1}`);
        } else {
          console.log(`[Step 5] ⚠️ Reached sync limit (${maxPagesForThisSync} pages) - more pages may exist`);
        }
      }

      console.log(`[Step 5] 📥 Fetched ${allConnections.length} total connections from ${pagesFetched} page(s)`);

      let updatedCount = 0;
      let skippedCount = 0;
      let notFoundCount = 0;

      // Step 2: Loop through each connection and match against database
      for (const connection of allConnections) {
        // Extract identifiers from the relation object
        const memberId = connection.member_id;  // LinkedIn URN like ACoAAAxxx
        const publicIdentifier = connection.public_identifier; // LinkedIn username
        const firstName = connection.first_name;
        const lastName = connection.last_name;
        const fullName = `${firstName || ''} ${lastName || ''}`.trim();
        const connectedAt = connection.created_at ? new Date(connection.created_at) : new Date();
        
        // Build search URL patterns
        const linkedInUrlPattern = publicIdentifier ? `/in/${publicIdentifier}` : null;

        // Step 2a: Check database - Search for matching prospect by multiple criteria
        const prospect = await prisma.prospect.findFirst({
          where: {
            tenantId,
            linkedInAccountId,
            OR: [
              // Match by member_id (most reliable - the LinkedIn URN)
              ...(memberId ? [{ linkedInId: memberId }] : []),
              ...(memberId ? [{ attendeeProviderId: memberId }] : []),
              // Match by public_identifier (LinkedIn username) in URL
              ...(linkedInUrlPattern ? [{ linkedInUrl: { contains: linkedInUrlPattern } }] : []),
              // Match by public_identifier directly
              ...(publicIdentifier ? [{ linkedInId: publicIdentifier }] : []),
            ],
          },
        });

        // Step 2b: If NOT in database - Skip (they're not in your pipeline)
        if (!prospect) {
          notFoundCount++;
          continue;
        }

        // Skip if already processed (not in pending status)
        const pendingStatuses = ['CONNECTION_PENDING', 'SCRAPED', 'ENRICHED', 'IN_PIPELINE', 'REQUEST_IN_QUEUE'];
        if (!pendingStatuses.includes(prospect.status)) {
          skippedCount++;
          continue;
        }

        // Step 2c: If Found in Database - Update to ACCEPTED_REQUEST
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            // Update Status = "Accepted request"
            status: 'ACCEPTED_REQUEST' as ProspectStatus,
            // Use the actual connection timestamp from LinkedIn
            connectionAcceptedAt: connectedAt,
            
            // Save LinkedIn identifiers:
            ...(memberId && !prospect.linkedInId && { linkedInId: memberId }),
            ...(memberId && { attendeeProviderId: memberId }),
            ...(publicIdentifier && !prospect.linkedInId && { linkedInId: publicIdentifier }),
            
            // Set enrichment flag
            getRequest: 'Enriched after accepted',
          },
        });

        // Track daily stats for SearchAutomation
        if (prospect.searchAutomationId) {
          await updateDailyStats(prospect.searchAutomationId, {
            connectionsAccepted: 1,
          });
        }

        updatedCount++;
        console.log(`[Step 5] ✅ Updated ${prospect.fullName || fullName} to ACCEPTED_REQUEST`, {
          memberId,
          publicIdentifier,
          connectedAt: connectedAt.toISOString(),
        });

        // CRITICAL: Check if this connection should go through Soul Scan review first
        // Soul Scan cutoff date: January 13, 2026 at 16:00 UTC
        // Connections accepted after this date should use Soul Scan (requires review before sending)
        const SOUL_SCAN_CUTOFF_DATE = new Date('2026-01-13T16:00:00.000Z');
        const shouldUseSoulScan = connectedAt >= SOUL_SCAN_CUTOFF_DATE;

        if (shouldUseSoulScan) {
          console.log(`[Step 5] 🔮 Connection accepted after Soul Scan cutoff date - skipping immediate automation`);
          console.log(`[Step 5] 📋 Soul Scan cron will generate message for review (runs every 15 minutes)`);
          console.log(`[Step 5] ⚠️ Message will NOT be sent automatically - requires user approval via review interface`);
        } else {
          // Trigger automatic message automation for newly accepted connection (only for connections before cutoff date)
          try {
            const { connectionMessageAutomationService } = await import('../../services/connection-message-automation.service.js');
            // Trigger in background (don't await to avoid blocking sync)
            connectionMessageAutomationService.handleConnectionAccepted({
              prospectId: prospect.id,
              tenantId,
              linkedInAccountId: linkedInAccountId,
            }).catch((error: any) => {
              console.error(`[Step 5] Error triggering message automation for prospect ${prospect.id}:`, error.message);
            });
            console.log(`[Step 5] 🚀 Triggered message automation for prospect ${prospect.id}`);
          } catch (error: any) {
            console.error(`[Step 5] Failed to trigger message automation:`, error.message);
            // Don't fail the sync if automation trigger fails
          }
        }
      }

      console.log(`[Step 5] 📊 Sync complete:`, {
        totalConnectionsFetched: allConnections.length,
        updated: updatedCount,
        skipped: skippedCount,
        notFound: notFoundCount,
      });

      // Step 3: Update cursor state after successful sync
      // Save the last cursor and page information for next incremental sync
      try {
        const updateResult = await prisma.linkedInAccount.update({
          where: { id: linkedInAccountId },
          data: {
            connectionSyncCursor: fetchCursor, // Save cursor for next page (null if reached end)
            connectionSyncPage: currentPage, // Last page we processed
            connectionSyncTotalPages: currentTotalPages, // Total pages we know about
            lastConnectionSyncAt: new Date(),
          },
          select: {
            id: true,
            connectionSyncCursor: true,
            connectionSyncPage: true,
            connectionSyncTotalPages: true,
          },
        });

        console.log(`[Step 5] 💾 Saved sync state:`, {
          accountId: linkedInAccountId,
          page: currentPage,
          totalPages: currentTotalPages,
          hasCursor: !!fetchCursor,
          pagesFetched,
          savedState: {
            cursor: updateResult.connectionSyncCursor,
            page: updateResult.connectionSyncPage,
            totalPages: updateResult.connectionSyncTotalPages,
          },
        });
      } catch (updateError: any) {
        // If update fails (e.g., fields don't exist), log warning but don't fail the sync
        console.warn(`[Step 5] ⚠️ Failed to save sync state (migration may not be applied):`, updateError.message);
        console.warn(`[Step 5] ⚠️ Please run migration: npm run prisma:migrate:deploy`);
        // Log basic state info even if save failed
        console.log(`[Step 5] 💾 Sync state (not saved):`, {
          accountId: linkedInAccountId,
          page: currentPage,
          totalPages: currentTotalPages,
          hasCursor: !!fetchCursor,
          pagesFetched,
        });
      }

      return {
        success: true,
        totalConnections: allConnections.length,
        updatedProspects: updatedCount,
        skippedProspects: skippedCount,
        notFoundProspects: notFoundCount,
        pagesFetched,
        currentTotalPages,
      };
    } catch (error: any) {
      console.error('[Step 5] ❌ Sync connections error:', error);
      throw new Error(`Failed to sync connections: ${error.message}`);
    }
  }

  /**
   * Get connection status for tenant and account
   */
  async getConnectionStats(tenantId: string, linkedInAccountId?: string) {
    // Validate account exists and belongs to tenant if accountId is provided
    if (linkedInAccountId) {
      const account = await prisma.linkedInAccount.findFirst({
        where: {
          id: linkedInAccountId,
          tenantId,
        },
        select: { id: true, accountType: true },
      });

      if (!account) {
        throw new Error(`LinkedIn account not found or does not belong to tenant`);
      }
    }

    // Get daily limit for the account
    let dailyLimit = 15; // Default to BASIC
    if (linkedInAccountId) {
      try {
        dailyLimit = await this.getDailyLimit(linkedInAccountId);
      } catch (error: any) {
        // If getDailyLimit fails, log but use default
        console.warn(`Failed to get daily limit for account ${linkedInAccountId}:`, error.message);
        dailyLimit = 15; // Default to BASIC
      }
    }

    // Get daily usage from DailyAccountUsage table
    let sentToday = 0;
    if (linkedInAccountId) {
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      
      // Use findFirst with date range to avoid timezone/precision issues
      const dailyUsage = await prisma.dailyAccountUsage.findFirst({
        where: {
          linkedInAccountId,
          date: {
            gte: today,
            lt: tomorrow,
          },
        },
      });
      sentToday = dailyUsage?.connectionsSent || 0;
    } else {
      // Fallback to counting prospects if no accountId provided
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      sentToday = await prisma.prospect.count({
        where: {
          tenantId,
          connectionSentAt: { gte: today },
        },
      });
    }

    // Get total pending connections
    const pending = await prisma.prospect.count({
      where: {
        tenantId,
        ...(linkedInAccountId && { linkedInAccountId }),
        status: 'CONNECTION_PENDING',
      },
    });

    // Get acceptance rate
    const totalSent = await prisma.prospect.count({
      where: {
        tenantId,
        ...(linkedInAccountId && { linkedInAccountId }),
        connectionSentAt: { not: null },
      },
    });

    const accepted = await prisma.prospect.count({
      where: {
        tenantId,
        ...(linkedInAccountId && { linkedInAccountId }),
        status: 'CONNECTED',
      },
    });

    const acceptanceRate = totalSent > 0 ? (accepted / totalSent) * 100 : 0;

    return {
      dailyLimit,
      sentToday,
      pending,
      totalSent,
      accepted,
      acceptanceRate: Math.round(acceptanceRate),
      remainingToday: Math.max(0, dailyLimit - sentToday),
    };
  }

  /**
   * Get connection status for tenant (legacy method)
   */
  async getConnectionStatus(tenantId: string) {
    return this.getConnectionStats(tenantId);
  }

  /**
   * Get or create daily usage record for an account
   */
  private async getOrCreateDailyUsage(linkedInAccountId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return await prisma.dailyAccountUsage.upsert({
      where: {
        linkedInAccountId_date: {
          linkedInAccountId,
          date: today,
        },
      },
      create: {
        linkedInAccountId,
        date: today,
        connectionsSent: 0,
        inMailsSent: 0,
        messagesSent: 0,
      },
      update: {},
    });
  }

  /**
   * Check rate limits
   */
  private async checkRateLimits(tenantId: string, linkedInAccountId: string) {
    // Get dynamic daily limit based on account type
    const dailyLimit = await this.getDailyLimit(linkedInAccountId);

    // Get or create daily usage record
    const dailyUsage = await this.getOrCreateDailyUsage(linkedInAccountId);

    if (dailyUsage.connectionsSent >= dailyLimit) {
      throw new Error(`Daily connection limit reached (${dailyLimit}/${dailyLimit})`);
    }

    // Check tenant monthly limits
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    });

    if (tenant) {
      const currentMonth = new Date().toISOString().slice(0, 7); // YYYY-MM
      const usage = await prisma.usageLog.findUnique({
        where: {
          tenantId_resourceType_month: {
            tenantId,
            resourceType: 'CONNECTION',
            month: currentMonth,
          },
        },
      });

      if (usage && usage.count >= tenant.monthlyConnectionLimit) {
        throw new Error('Monthly connection limit reached for tenant');
      }
    }
  }

  /**
   * Calculate random delay between min and max
   */
  private calculateRandomDelay(): number {
    return (
      Math.floor(Math.random() * (this.MAX_DELAY_MS - this.MIN_DELAY_MS + 1)) +
      this.MIN_DELAY_MS
    );
  }

  /**
   * Log usage for tenant
   */
  private async logUsage(tenantId: string, resourceType: string) {
    const currentMonth = new Date().toISOString().slice(0, 7);

    await prisma.usageLog.upsert({
      where: {
        tenantId_resourceType_month: {
          tenantId,
          resourceType,
          month: currentMonth,
        },
      },
      update: {
        count: { increment: 1 },
      },
      create: {
        tenantId,
        resourceType,
        month: currentMonth,
        count: 1,
      },
    });
  }

  /**
   * Generate AI-powered connection request message
   */
  async generateConnectionRequestMessage(tenantId: string, prospectId: string): Promise<{
    message: string;
    analysis?: string;
  }> {
    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    // Generate profile analysis if not available
    let analysis = prospect.profileSummary;
    if (!analysis) {
      try {
        const analysisResult = await aiService.analyzeProfile(prospectId, tenantId);
        analysis = analysisResult.summary;
      } catch (error) {
        console.warn('Failed to generate profile analysis:', error);
        // Continue without analysis
      }
    }

    // Build prospect context for AI
    const prospectContext = this.buildProspectContext(prospect, analysis);

    // Generate connection request message using AI
    const systemPrompt = `You are an expert LinkedIn connection specialist. Your task is to generate a personalized connection request message that gets accepted.

CRITICAL REQUIREMENTS:
1. The message MUST be EXACTLY 280 characters or less (LinkedIn limit is 300, but we need buffer)
2. Count your characters carefully - this is non-negotiable
3. Be genuine and personable
4. Reference something specific from their profile (title, company, or industry)
5. Explain why you want to connect briefly
6. Don't be salesy or pushy
7. Don't use emojis
8. Keep it professional but warm
9. Make it feel personal, not templated
10. End naturally - don't cut off mid-sentence

Tone: Professional, warm, genuine

IMPORTANT: Your response must be under 280 characters. If you exceed this, the message will be rejected.`;

    try {
      const completion = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: systemPrompt,
          },
          {
            role: 'user',
            content: `Generate a personalized connection request message (MAX 280 characters) for:\n\n${prospectContext}\n\nRemember: Keep it under 280 characters total.`,
          },
        ],
        temperature: 0.8,
        max_tokens: 150, // Reduced to ensure shorter messages (approx 1 token = 4 chars)
      });

      let message = completion.choices[0]?.message?.content?.trim() || '';

      // Ensure message is within 300 character limit with smart truncation
      if (message.length > 300) {
        // Truncate at the last complete word before 297 characters
        const maxLength = 297;
        let truncated = message.substring(0, maxLength);
        const lastSpace = truncated.lastIndexOf(' ');
        if (lastSpace > 250) { // Only truncate at word boundary if we're not too close to start
          truncated = truncated.substring(0, lastSpace);
        }
        message = truncated;
      }

      // Store the generated message (temporarily using notes field or we can add a dedicated field)
      // For now, we'll return it and let the update endpoint handle storing
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          // Store in notes temporarily if needed, or add connectionRequestMessage field
          // For now, we'll just return it and update separately via updateConnectionRequestMessage
        },
      });

      return {
        message,
        analysis: analysis || undefined,
      };
    } catch (error: any) {
      console.error('Error generating connection request message:', error);
      // Fallback to simple message
      const firstName = prospect.firstName || prospect.fullName.split(' ')[0];
      const fallbackMessage = `Hi ${firstName}, I'd like to connect with you.`;
      
      return {
        message: fallbackMessage,
        analysis: analysis || undefined,
      };
    }
  }

  /**
   * Update connection request message
   */
  async updateConnectionRequestMessage(
    tenantId: string,
    prospectId: string,
    message: string
  ): Promise<{ success: boolean }> {
    // Verify prospect belongs to tenant
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      throw new Error('Prospect not found');
    }

    if (message.length > 300) {
      throw new Error('Connection request message cannot exceed 300 characters');
    }

    // Store message in notes field for now (or we can add a dedicated field)
    // Using notes to store JSON with connectionRequestMessage
    const currentNotes = prospect.notes || '';
    let notesData: any = {};
    
    try {
      if (currentNotes) {
        notesData = JSON.parse(currentNotes);
      }
    } catch {
      // If notes is not JSON, treat it as regular text and preserve it
      if (currentNotes) {
        notesData._originalNotes = currentNotes;
      }
    }

    notesData.connectionRequestMessage = message;

    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        notes: JSON.stringify(notesData),
      },
    });

    return { success: true };
  }

  /**
   * Build prospect context for AI message generation
   */
  private buildProspectContext(prospect: any, analysis?: string | null): string {
    const parts: string[] = [];

    parts.push(`Name: ${prospect.fullName}`);
    
    if (prospect.headline) {
      parts.push(`Headline: ${prospect.headline}`);
    }
    
    if (prospect.position) {
      parts.push(`Position: ${prospect.position}`);
    }
    
    if (prospect.company) {
      parts.push(`Company: ${prospect.company}`);
    }
    
    if (prospect.location) {
      parts.push(`Location: ${prospect.location}`);
    }

    if (analysis) {
      parts.push(`\nProfile Analysis:\n${analysis}`);
    }

    return parts.join('\n');
  }
}

export const connectionService = new ConnectionService();
