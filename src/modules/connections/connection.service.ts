import { prisma } from '../../db/prisma/client.js';
import { unipile, unipileConfig } from '../../config/unipile.js';
import { connectionQueue } from '../../queues/connection.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';
import { getLimitsForAccount } from '../../config/linkedin-limits.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { updateDailyStats } from '../linkedin/linkedin-scraping.controller.js';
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
   * 1. Get Connection List - Calls Unipile API: GET /api/v1/users/chats
   * 2. Filter for Connections - Only keeps records where Type = "USER" and has attendee_id
   * 3. Match Against Database - Search by attendee_id, Sales Nav ID, or LinkedIn URL
   * 4. Update Status - Set status to "ACCEPTED_REQUEST" and save IDs
   * 5. Trigger Enrichment - Prospects will be picked up by enrichment flow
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
    });

    if (!linkedInAccount) {
      throw new Error('LinkedIn account not found');
    }

    if (!linkedInAccount.unipileId) {
      throw new Error('LinkedIn account is not connected to Unipile');
    }

    try {
      console.log(`[Step 5] 🔄 Starting connection sync for account: ${linkedInAccount.profileName || linkedInAccountId}`);

      // Step 1: Get connection list from Unipile using GET /api/v1/users/chats
      const chatsResult = await linkedinService.getChats({
        tenantId,
        accountId: linkedInAccount.unipileId,
        limit: 100,
      });

      if (!chatsResult.success || !chatsResult.available) {
        console.log(`[Step 5] ⚠️ Chats endpoint not available: ${chatsResult.message}`);
        return {
          success: false,
          message: chatsResult.message || 'Chats endpoint not available',
          totalConnections: 0,
          updatedProspects: 0,
        };
      }

      const allChats = chatsResult.items || [];
      console.log(`[Step 5] 📥 Fetched ${allChats.length} chats from Unipile`);

      // Step 2: Filter for connections - Only keep records where:
      // - Type = "USER" (not groups or pages)
      // - Has an attendee_id
      const userConnections = allChats.filter((chat: any) => {
        const chatType = (chat.type || '').toUpperCase();
        const hasAttendeeId = !!(chat.attendee_id || chat.attendees?.[0]?.attendee_id);
        
        // Filter for USER type and must have attendee_id
        return chatType === 'USER' && hasAttendeeId;
      });

      console.log(`[Step 5] 🔍 Filtered to ${userConnections.length} USER connections with attendee_id`);

      let updatedCount = 0;
      let skippedCount = 0;
      let notFoundCount = 0;

      // Step 3: Loop through each connection
      for (const connection of userConnections) {
        // Extract all possible identifiers
        const chatId = connection.id || connection.chat_id;
        const attendeeId = connection.attendee_id || connection.attendees?.[0]?.attendee_id;
        const attendeeProviderId = connection.attendee_provider_id || connection.attendees?.[0]?.attendee_provider_id;
        const profileUrl = connection.attendee_profile_url || connection.attendees?.[0]?.attendee_profile_url;
        const attendeeName = connection.attendee_name || connection.attendees?.[0]?.attendee_name;
        
        // Extract Sales Nav ID from profile URL if present
        let salesNavId: string | null = null;
        if (profileUrl?.includes('/sales/lead/')) {
          const match = profileUrl.match(/\/sales\/lead\/([^\/\?]+)/);
          salesNavId = match ? match[1] : null;
        }

        // Extract LinkedIn ID from URL
        let linkedInIdFromUrl: string | null = null;
        if (profileUrl?.includes('/in/')) {
          const match = profileUrl.match(/\/in\/([^\/\?]+)/);
          linkedInIdFromUrl = match ? match[1] : null;
        }

        // Step 3a: Check database - Search for matching record by multiple criteria
        const prospect = await prisma.prospect.findFirst({
          where: {
            tenantId,
            linkedInAccountId,
            OR: [
              // Match by attendee_id
              ...(attendeeId ? [{ attendeeId }] : []),
              // Match by attendee_provider_id
              ...(attendeeProviderId ? [{ attendeeProviderId }] : []),
              ...(attendeeProviderId ? [{ linkedInId: attendeeProviderId }] : []),
              // Match by Sales Nav ID
              ...(salesNavId ? [{ salesNavId }] : []),
              // Match by LinkedIn URL
              ...(profileUrl ? [{ linkedInUrl: profileUrl }] : []),
              // Match by extracted LinkedIn ID
              ...(linkedInIdFromUrl ? [{ linkedInId: linkedInIdFromUrl }] : []),
              // Match by LinkedIn URL containing the extracted ID
              ...(linkedInIdFromUrl ? [{ linkedInUrl: { contains: linkedInIdFromUrl } }] : []),
            ],
          },
        });

        // Step 3c: If NOT in database - Skip (they're not in your pipeline)
        if (!prospect) {
          notFoundCount++;
          continue;
        }

        // Skip if already processed (not in pending status)
        if (prospect.status !== 'CONNECTION_PENDING' && prospect.status !== 'SCRAPED' && prospect.status !== 'ENRICHED' && prospect.status !== 'IN_PIPELINE' && prospect.status !== 'REQUEST_IN_QUEUE') {
          skippedCount++;
          continue;
        }

        // Step 3b: If Found in Database - Update
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            // Update Status = "Accepted request"
            status: 'ACCEPTED_REQUEST' as ProspectStatus,
            connectionAcceptedAt: new Date(),
            
            // Save IDs:
            // - attendee_id
            ...(attendeeId && { attendeeId }),
            // - attendee_provider_id
            ...(attendeeProviderId && { attendeeProviderId }),
            // - Chat ID (for sending messages later)
            ...(chatId && { chatId }),
            // - LinkedIn ID if we extracted it
            ...(linkedInIdFromUrl && !prospect.linkedInId && { linkedInId: linkedInIdFromUrl }),
            // - Sales Nav ID if we extracted it
            ...(salesNavId && !prospect.salesNavId && { salesNavId }),
            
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
        console.log(`[Step 5] ✅ Updated ${prospect.fullName || attendeeName} to ACCEPTED_REQUEST`, {
          attendeeId,
          attendeeProviderId,
          chatId,
        });
      }

      console.log(`[Step 5] 📊 Sync complete:`, {
        totalChats: allChats.length,
        userConnections: userConnections.length,
        updated: updatedCount,
        skipped: skippedCount,
        notFound: notFoundCount,
      });

      return {
        success: true,
        totalConnections: userConnections.length,
        updatedProspects: updatedCount,
        skippedProspects: skippedCount,
        notFoundProspects: notFoundCount,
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
}

export const connectionService = new ConnectionService();
