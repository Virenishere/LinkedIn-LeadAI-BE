import { prisma } from '../../db/prisma/client.js';
import { connectionQueue } from '../../queues/connection.queue.js';
import type { AutomationStatus } from '../../types/prisma.js';

interface CreateAutomationData {
  tenantId: string;
  linkedInAccountId: string;
  startDate: Date;
  endDate: Date;
  requestsPerDay: number;
  locations?: string;
  industries?: string;
  keywords?: string;
  jobTitles?: string;
}

interface UpdateAutomationData {
  status?: AutomationStatus;
  requestsPerDay?: number;
  startDate?: Date;
  endDate?: Date;
  locations?: string;
  industries?: string;
  keywords?: string;
  jobTitles?: string;
}

class AutomationService {
  /**
   * Create a new connection automation
   */
  async createAutomation(data: CreateAutomationData) {
    // Check if Prisma client has the connectionAutomation model
    if (!prisma.connectionAutomation) {
      console.error('Prisma client missing connectionAutomation model');
      console.error('Available models:', Object.keys(prisma).filter(key => !key.startsWith('$') && !key.startsWith('_')));
      throw new Error(
        'ConnectionAutomation model not found in Prisma client. Please run: npm run prisma:generate and npm run prisma:migrate'
      );
    }

    console.log('Creating automation with data:', {
      tenantId: data.tenantId,
      linkedInAccountId: data.linkedInAccountId,
      startDate: data.startDate,
      endDate: data.endDate,
      requestsPerDay: data.requestsPerDay,
    });

    // Verify LinkedIn account belongs to tenant
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        id: data.linkedInAccountId,
        tenantId: data.tenantId,
      },
    });

    if (!account) {
      console.error('LinkedIn account not found:', {
        linkedInAccountId: data.linkedInAccountId,
        tenantId: data.tenantId,
      });
      throw new Error('LinkedIn account not found or does not belong to tenant');
    }

    console.log('LinkedIn account found:', account.id, account.profileName);

    // Validate dates
    if (data.startDate >= data.endDate) {
      throw new Error('End date must be after start date');
    }

    // Allow start date to be today or in the future (remove the past check for now)
    // if (data.startDate < new Date()) {
    //   throw new Error('Start date cannot be in the past');
    // }

    // Validate requests per day (max 20 for LinkedIn)
    if (data.requestsPerDay < 1 || data.requestsPerDay > 20) {
      throw new Error('Requests per day must be between 1 and 20');
    }

    console.log('Attempting to create automation in database...');
    const automation = await prisma.connectionAutomation.create({
      data: {
        tenantId: data.tenantId,
        linkedInAccountId: data.linkedInAccountId,
        startDate: data.startDate,
        endDate: data.endDate,
        requestsPerDay: data.requestsPerDay,
        locations: data.locations,
        industries: data.industries,
        keywords: data.keywords,
        jobTitles: data.jobTitles,
        status: 'RUNNING',
      },
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    console.log('Automation created successfully with ID:', automation.id);
    return automation;
  }

  /**
   * Get all automations for a tenant
   */
  async getAutomations(tenantId: string, status?: AutomationStatus) {
    const where: any = { tenantId };
    if (status) {
      where.status = status;
    }

    const automations = await prisma.connectionAutomation.findMany({
      where,
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return automations;
  }

  /**
   * Get a single automation by ID
   */
  async getAutomationById(automationId: string, tenantId: string) {
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    return automation;
  }

  /**
   * Update an automation
   */
  async updateAutomation(
    automationId: string,
    tenantId: string,
    data: UpdateAutomationData
  ) {
    // Verify automation belongs to tenant
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    // Validate dates if provided
    if (data.startDate && data.endDate && data.startDate >= data.endDate) {
      throw new Error('End date must be after start date');
    }

    if (data.requestsPerDay && (data.requestsPerDay < 1 || data.requestsPerDay > 20)) {
      throw new Error('Requests per day must be between 1 and 20');
    }

    const updateData: any = { ...data };
    if (data.status === 'STOPPED' && automation.status !== 'STOPPED') {
      updateData.stoppedAt = new Date();
    }

    const updated = await prisma.connectionAutomation.update({
      where: { id: automationId },
      data: updateData,
      include: {
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
            avatarUrl: true,
          },
        },
      },
    });

    return updated;
  }

  /**
   * Stop an automation
   */
  async stopAutomation(automationId: string, tenantId: string) {
    return this.updateAutomation(automationId, tenantId, {
      status: 'STOPPED',
    });
  }

  /**
   * Delete an automation
   */
  async deleteAutomation(automationId: string, tenantId: string) {
    const automation = await prisma.connectionAutomation.findFirst({
      where: {
        id: automationId,
        tenantId,
      },
    });

    if (!automation) {
      throw new Error('Automation not found');
    }

    await prisma.connectionAutomation.delete({
      where: { id: automationId },
    });

    return { success: true };
  }

  /**
   * Get automation statistics for a tenant
   */
  async getAutomationStats(tenantId: string) {
    const automations = await prisma.connectionAutomation.findMany({
      where: { tenantId },
      select: {
        status: true,
        totalRequests: true,
        sentRequests: true,
        acceptedRequests: true,
      },
    });

    const stats = {
      totalAutomations: automations.length,
      activeAutomations: automations.filter((a) => a.status === 'RUNNING').length,
      totalSent: automations.reduce((sum, a) => sum + a.sentRequests, 0),
      totalAccepted: automations.reduce((sum, a) => sum + a.acceptedRequests, 0),
      averageAcceptanceRate: 0,
    };

    if (stats.totalSent > 0) {
      stats.averageAcceptanceRate = Math.round(
        (stats.totalAccepted / stats.totalSent) * 100
      );
    }

    return stats;
  }

  /**
   * Update automation statistics (called by worker)
   */
  async updateAutomationStats(
    automationId: string,
    stats: {
      sentRequests?: number;
      acceptedRequests?: number;
      pendingRequests?: number;
    }
  ) {
    const updateData: any = {};
    if (stats.sentRequests !== undefined) {
      updateData.sentRequests = { increment: stats.sentRequests };
    }
    if (stats.acceptedRequests !== undefined) {
      updateData.acceptedRequests = { increment: stats.acceptedRequests };
    }
    if (stats.pendingRequests !== undefined) {
      updateData.pendingRequests = { increment: stats.pendingRequests };
    }

    await prisma.connectionAutomation.update({
      where: { id: automationId },
      data: updateData,
    });
  }
}

export const automationService = new AutomationService();
