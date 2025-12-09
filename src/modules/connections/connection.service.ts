import { prisma } from '../../db/prisma/client.js';
import { unipile } from '../../config/unipile.js';
import { connectionQueue } from '../../queues/connection.queue.js';
import type { ProspectStatus } from '../../types/prisma.js';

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
  // Rate limits per account per day
  private readonly DAILY_CONNECTION_LIMIT = 15;
  private readonly MIN_DELAY_MS = 180000; // 3 minutes
  private readonly MAX_DELAY_MS = 300000; // 5 minutes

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

    try {
      // Send connection request via Unipile
      // TODO: Replace with actual Unipile API call
      // Example: const result = await unipile.sendInvitation({ account_id: ..., recipient_id: ..., message: ... });
      const result: any = {
        success: true,
        invitation_id: `inv_${Date.now()}`,
      };

      // Update prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          status: 'CONNECTION_PENDING' as ProspectStatus,
          connectionSentAt: new Date(),
        },
      });

      // Log usage
      await this.logUsage(tenantId, 'CONNECTION');

      return {
        success: true,
        prospectId,
        unipileResult: result,
      };
    } catch (error: any) {
      console.error('Connection request failed:', error);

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
   * Sync accepted connections from LinkedIn
   */
  async syncAcceptedConnections(tenantId: string, linkedInAccountId: string) {
    if (!unipile) {
      throw new Error('Unipile client not configured');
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

    try {
      // Get connections from Unipile
      // TODO: Replace with actual Unipile API call
      // Example: const connections = await unipile.getConnections({ account_id: ... });
      const connections: any = {
        data: [], // Placeholder - replace with actual API call
      };

      let updatedCount = 0;

      // Update prospects that have been accepted
      for (const connection of connections.data || []) {
        const prospect = await prisma.prospect.findFirst({
          where: {
            tenantId,
            linkedInAccountId,
            OR: [
              { linkedInId: connection.linkedin_id },
              { linkedInUrl: connection.profile_url },
            ],
            status: 'CONNECTION_PENDING',
          },
        });

        if (prospect) {
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              status: 'CONNECTED' as ProspectStatus,
              connectionAcceptedAt: new Date(),
            },
          });
          updatedCount++;
        }
      }

      return {
        success: true,
        totalConnections: connections.data?.length || 0,
        updatedProspects: updatedCount,
      };
    } catch (error: any) {
      console.error('Sync connections error:', error);
      throw new Error(`Failed to sync connections: ${error.message}`);
    }
  }

  /**
   * Get connection status for tenant
   */
  async getConnectionStatus(tenantId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Count connections sent today
    const sentToday = await prisma.prospect.count({
      where: {
        tenantId,
        connectionSentAt: {
          gte: today,
        },
      },
    });

    // Get total pending connections
    const pending = await prisma.prospect.count({
      where: {
        tenantId,
        status: 'CONNECTION_PENDING',
      },
    });

    // Get acceptance rate
    const totalSent = await prisma.prospect.count({
      where: {
        tenantId,
        connectionSentAt: { not: null },
      },
    });

    const accepted = await prisma.prospect.count({
      where: {
        tenantId,
        status: 'CONNECTED',
      },
    });

    const acceptanceRate = totalSent > 0 ? (accepted / totalSent) * 100 : 0;

    return {
      sentToday,
      pending,
      totalSent,
      accepted,
      acceptanceRate: acceptanceRate.toFixed(2),
      remainingToday: Math.max(0, this.DAILY_CONNECTION_LIMIT - sentToday),
    };
  }

  /**
   * Check rate limits
   */
  private async checkRateLimits(tenantId: string, linkedInAccountId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const sentToday = await prisma.prospect.count({
      where: {
        tenantId,
        linkedInAccountId,
        connectionSentAt: {
          gte: today,
        },
      },
    });

    if (sentToday >= this.DAILY_CONNECTION_LIMIT) {
      throw new Error(`Daily connection limit reached (${this.DAILY_CONNECTION_LIMIT})`);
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
