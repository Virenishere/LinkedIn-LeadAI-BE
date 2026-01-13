/**
 * Step 9: InMail Service
 * 
 * Handles all InMail-related business logic:
 * - Generating InMail content via AI
 * - Sending InMails via Unipile API
 * - Tracking InMail status and follow-ups
 * 
 * InMails are special messages for Open Profile prospects (not connected)
 */

import { prisma } from '../../db/prisma/client.js';
import { openai, aiConfig } from '../../config/openai.js';
import { unipileConfig } from '../../config/unipile.js';
import { updateDailyStats } from '../linkedin/linkedin-scraping.controller.js';
import axios from 'axios';
import type { ProspectStatus, Prisma } from '../../generated/prisma/index.js';
import {
  step9InmailSubjectPrompt,
  step9InmailMessagePrompt,
  step9InmailFollowUpSubjectPrompt,
  step9InmailFollowUpMessagePrompt,
  STEP9_SYSTEM_PROMPT,
  type Step9ProspectData,
} from '../ai/prompts/step9-inmails.js';

// Constants
const MAX_RETRIES = 3;
const INMAIL_FOLLOWUP_DAYS = 7; // Days to wait before follow-up

export interface GenerateInmailResult {
  success: boolean;
  subject?: string;
  message?: string;
  error?: string;
}

export interface SendInmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

class InmailService {
  /**
   * Generate InMail content (subject + message) for a prospect
   */
  async generateInmailContent(prospectId: string, tenantId: string): Promise<GenerateInmailResult> {
    try {
      // Check AI availability
      if (!aiConfig.enabled || !openai) {
        return {
          success: false,
          error: 'AI features not configured',
        };
      }

      // Get the prospect
      const prospect = await prisma.prospect.findFirst({
        where: {
          id: prospectId,
          tenantId,
        },
      });

      if (!prospect) {
        return {
          success: false,
          error: 'Prospect not found',
        };
      }

      // Verify this is an Open Profile prospect
      if (!prospect.isOpenProfile) {
        return {
          success: false,
          error: 'Prospect is not an Open Profile - cannot send InMail',
        };
      }

      // Check if InMail already generated
      if (prospect.inmailSubject && prospect.inmailMessage) {
        return {
          success: true,
          subject: prospect.inmailSubject,
          message: prospect.inmailMessage,
        };
      }

      // Prepare prospect data for AI
      // Handle JSON fields properly
      const painPointsArray = Array.isArray(prospect.painPoints)
        ? (prospect.painPoints as unknown as string[])
        : prospect.painPoints
        ? [String(prospect.painPoints)]
        : undefined;
      
      const interestsArray = Array.isArray(prospect.interests)
        ? (prospect.interests as unknown as string[])
        : prospect.interests
        ? [String(prospect.interests)]
        : undefined;

      const prospectData: Step9ProspectData = {
        firstName: prospect.firstName,
        lastName: prospect.lastName,
        fullName: prospect.fullName,
        headline: prospect.headline || undefined,
        company: prospect.company || undefined,
        position: prospect.position || undefined,
        location: prospect.location || undefined,
        profileSummary: prospect.profileSummary || undefined,
        summary: prospect.summary || undefined,
        jobDescription: prospect.jobDescription || undefined,
        painPoints: painPointsArray,
        interests: interestsArray,
      };

      console.log(`[InMail Service] Generating InMail for ${prospect.fullName}...`);

      // Generate subject and message in parallel
      const [subject, message] = await Promise.all([
        this.generateSingleContent(step9InmailSubjectPrompt(prospectData), 'Subject'),
        this.generateSingleContent(step9InmailMessagePrompt(prospectData), 'Message'),
      ]);

      if (!subject || !message) {
        return {
          success: false,
          error: 'Failed to generate InMail content',
        };
      }

      // Save to prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          inmailSubject: subject,
          inmailMessage: message,
          inmailGeneratedAt: new Date(),
          status: 'INMAIL_READY_TO_REVIEW',
        },
      });

      console.log(`[InMail Service] ✅ Generated InMail for ${prospect.fullName}`);

      return {
        success: true,
        subject,
        message,
      };
    } catch (error: any) {
      console.error(`[InMail Service] Error generating InMail:`, error.message);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Generate follow-up InMail content for prospects who didn't respond
   */
  async generateFollowUpInmail(prospectId: string, tenantId: string): Promise<GenerateInmailResult> {
    try {
      if (!aiConfig.enabled || !openai) {
        return { success: false, error: 'AI features not configured' };
      }

      const prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
      });

      if (!prospect) {
        return { success: false, error: 'Prospect not found' };
      }

      const prospectData: Step9ProspectData = {
        firstName: prospect.firstName,
        lastName: prospect.lastName,
        fullName: prospect.fullName,
        headline: prospect.headline || undefined,
        company: prospect.company || undefined,
        position: prospect.position || undefined,
        location: prospect.location || undefined,
        profileSummary: prospect.profileSummary || undefined,
      };

      const [subject, message] = await Promise.all([
        this.generateSingleContent(step9InmailFollowUpSubjectPrompt(prospectData), 'Follow-up Subject'),
        this.generateSingleContent(step9InmailFollowUpMessagePrompt(prospectData), 'Follow-up Message'),
      ]);

      if (!subject || !message) {
        return { success: false, error: 'Failed to generate follow-up InMail' };
      }

      // Update prospect with new InMail content (overwrite previous)
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          inmailSubject: subject,
          inmailMessage: message,
          inmailGeneratedAt: new Date(),
          inmailSent: false, // Reset sent status for follow-up
          status: 'READY_TO_SEND_INMAIL',
        },
      });

      return { success: true, subject, message };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Send InMail via Unipile API
   */
  async sendInmail(prospectId: string, tenantId: string): Promise<SendInmailResult> {
    try {
      // Validate Unipile config
      if (!unipileConfig.enabled) {
        return {
          success: false,
          error: 'Unipile not configured',
        };
      }

      // Get prospect with InMail content
      const prospect = await prisma.prospect.findFirst({
        where: {
          id: prospectId,
          tenantId,
        },
      });

      if (!prospect) {
        return { success: false, error: 'Prospect not found' };
      }

      if (!prospect.inmailSubject || !prospect.inmailMessage) {
        return { success: false, error: 'InMail content not generated yet' };
      }

      if (prospect.inmailSent) {
        return { success: false, error: 'InMail already sent to this prospect' };
      }

      // Get LinkedIn account for this tenant
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: {
          tenantId,
          isActive: true,
          status: 'OK',
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!linkedInAccount) {
        return {
          success: false,
          error: 'No active LinkedIn account found',
        };
      }

      // Get provider_id for the prospect
      const providerId = prospect.attendeeProviderId || prospect.linkedInId || prospect.salesNavId;

      if (!providerId) {
        return {
          success: false,
          error: 'Prospect has no LinkedIn provider ID',
        };
      }

      // Build API URL
      let apiUrl = unipileConfig.dsn;
      if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
        apiUrl = `https://${apiUrl}`;
      }
      apiUrl = apiUrl.replace(/\/$/, '');

      console.log(`[InMail Service] Sending InMail to ${prospect.fullName}...`);
      console.log(`[InMail Service] Provider ID: ${providerId}`);
      console.log(`[InMail Service] Account ID: ${linkedInAccount.unipileId}`);

      // Send InMail via Unipile API
      // Note: The exact endpoint may vary - trying common patterns
      const requestBody = {
        account_id: linkedInAccount.unipileId,
        provider_id: providerId,
        subject: prospect.inmailSubject,
        text: prospect.inmailMessage,
      };

      let result: any = null;
      const endpointsToTry = [
        `${apiUrl}/api/v1/users/inmail`,
        `${apiUrl}/api/v1/linkedin/inmail`,
        `${apiUrl}/api/v1/messages/inmail`,
      ];

      for (const endpoint of endpointsToTry) {
        try {
          console.log(`[InMail Service] Trying endpoint: ${endpoint}`);
          
          const response = await axios.post(endpoint, requestBody, {
            headers: {
              'X-API-KEY': unipileConfig.accessToken,
              'Content-Type': 'application/json',
            },
            timeout: 30000,
          });

          if (response.data) {
            result = response.data;
            console.log(`[InMail Service] ✅ InMail sent via ${endpoint}`);
            break;
          }
        } catch (endpointError: any) {
          console.log(`[InMail Service] Endpoint ${endpoint} failed:`, endpointError.response?.status || endpointError.message);
          continue;
        }
      }

      if (!result) {
        // If InMail endpoints don't work, try starting a new conversation
        // This is a fallback for Open Profiles that might work differently
        try {
          const fallbackEndpoint = `${apiUrl}/api/v1/linkedin/message/start_or_send`;
          console.log(`[InMail Service] Trying fallback: ${fallbackEndpoint}`);
          
          const fallbackResponse = await axios.post(
            fallbackEndpoint,
            {
              account_id: linkedInAccount.unipileId,
              attendee_provider_id: providerId,
              text: `Subject: ${prospect.inmailSubject}\n\n${prospect.inmailMessage}`,
            },
            {
              headers: {
                'X-API-KEY': unipileConfig.accessToken,
                'Content-Type': 'application/json',
              },
              timeout: 30000,
            }
          );

          if (fallbackResponse.data) {
            result = fallbackResponse.data;
            console.log(`[InMail Service] ✅ Message sent via fallback endpoint`);
          }
        } catch (fallbackError: any) {
          console.error(`[InMail Service] Fallback also failed:`, fallbackError.response?.data || fallbackError.message);
        }
      }

      if (!result) {
        return {
          success: false,
          error: 'Failed to send InMail via Unipile API - all endpoints failed',
        };
      }

      // Update prospect status
      const nextFollowUp = new Date();
      nextFollowUp.setDate(nextFollowUp.getDate() + INMAIL_FOLLOWUP_DAYS);

      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          inmailSent: true,
          inmailSentAt: new Date(),
          status: 'INMAIL_SENT',
          lastMessageAt: new Date(),
          nextFollowUpDate: nextFollowUp,
          linkedInAccountId: linkedInAccount.id,
        },
      });

      // Track daily stats for SearchAutomation
      if (prospect.searchAutomationId) {
        await updateDailyStats(prospect.searchAutomationId, {
          inmailsSent: 1,
        });
      }

      // Update daily usage
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      await prisma.dailyAccountUsage.upsert({
        where: {
          linkedInAccountId_date: {
            linkedInAccountId: linkedInAccount.id,
            date: today,
          },
        },
        create: {
          linkedInAccountId: linkedInAccount.id,
          date: today,
          connectionsSent: 0,
          inMailsSent: 1,
          messagesSent: 0,
        },
        update: {
          inMailsSent: { increment: 1 },
        },
      });

      // Log usage
      await this.logInmailUsage(tenantId);

      console.log(`[InMail Service] ✅ InMail sent successfully to ${prospect.fullName}`);

      return {
        success: true,
        messageId: result.message_id || result.id,
      };
    } catch (error: any) {
      console.error(`[InMail Service] Error sending InMail:`, error.message);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Approve InMail and mark ready to send
   */
  async approveInmail(prospectId: string, tenantId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
      });

      if (!prospect) {
        return { success: false, error: 'Prospect not found' };
      }

      if (!prospect.inmailSubject || !prospect.inmailMessage) {
        return { success: false, error: 'InMail content not generated' };
      }

      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          status: 'READY_TO_SEND_INMAIL',
        },
      });

      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Update InMail content (for manual edits)
   */
  async updateInmailContent(
    prospectId: string,
    tenantId: string,
    subject: string,
    message: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      await prisma.prospect.update({
        where: {
          id: prospectId,
          tenantId,
        },
        data: {
          inmailSubject: subject,
          inmailMessage: message,
        },
      });

      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Get Open Profile prospects pending InMail generation
   */
  async getProspectsPendingInmailGeneration(
    tenantId: string,
    limit: number = 50
  ): Promise<{
    total: number;
    prospects: Array<{
      id: string;
      fullName: string;
      headline: string | null;
      company: string | null;
      status: string;
      hasProfileAnalysis: boolean;
    }>;
  }> {
    const whereClause: Prisma.ProspectWhereInput = {
      tenantId,
      isOpenProfile: true,
      status: 'OPEN_PROFILE' as ProspectStatus,
      linkedInUrl: { not: '' },
      profileSummary: { not: null },
      inmailSubject: null,
    };

    const [total, prospects] = await Promise.all([
      prisma.prospect.count({ where: whereClause }),
      prisma.prospect.findMany({
        where: whereClause,
        select: {
          id: true,
          fullName: true,
          headline: true,
          company: true,
          status: true,
          profileSummary: true,
        },
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      total,
      prospects: prospects.map((p) => ({
        id: p.id,
        fullName: p.fullName,
        headline: p.headline,
        company: p.company,
        status: p.status,
        hasProfileAnalysis: !!p.profileSummary,
      })),
    };
  }

  /**
   * Get prospects with InMails ready to review
   */
  async getInmailsToReview(
    tenantId: string,
    limit: number = 50
  ): Promise<{
    total: number;
    prospects: Array<{
      id: string;
      fullName: string;
      headline: string | null;
      company: string | null;
      inmailSubject: string | null;
      inmailMessage: string | null;
      inmailGeneratedAt: Date | null;
    }>;
  }> {
    const whereClause: Prisma.ProspectWhereInput = {
      tenantId,
      status: 'INMAIL_READY_TO_REVIEW' as ProspectStatus,
      inmailSubject: { not: null },
      inmailMessage: { not: null },
    };

    const [total, prospects] = await Promise.all([
      prisma.prospect.count({ where: whereClause }),
      prisma.prospect.findMany({
        where: whereClause,
        select: {
          id: true,
          fullName: true,
          headline: true,
          company: true,
          inmailSubject: true,
          inmailMessage: true,
          inmailGeneratedAt: true,
        },
        take: limit,
        orderBy: { inmailGeneratedAt: 'desc' },
      }),
    ]);

    return { total, prospects };
  }

  /**
   * Get prospects ready to send InMail
   */
  async getProspectsReadyToSendInmail(
    tenantId: string,
    limit: number = 50
  ): Promise<{
    total: number;
    prospects: Array<{
      id: string;
      fullName: string;
      company: string | null;
      inmailSubject: string | null;
      inmailSent: boolean;
    }>;
  }> {
    const whereClause: Prisma.ProspectWhereInput = {
      tenantId,
      status: 'READY_TO_SEND_INMAIL' as ProspectStatus,
      inmailSubject: { not: null },
      inmailMessage: { not: null },
      inmailSent: false,
    };

    const [total, prospects] = await Promise.all([
      prisma.prospect.count({ where: whereClause }),
      prisma.prospect.findMany({
        where: whereClause,
        select: {
          id: true,
          fullName: true,
          company: true,
          inmailSubject: true,
          inmailSent: true,
        },
        take: limit,
        orderBy: { inmailGeneratedAt: 'desc' },
      }),
    ]);

    return { total, prospects };
  }

  /**
   * Get InMails needing follow-up (sent > 7 days ago, no reply)
   */
  async getInmailsNeedingFollowUp(tenantId: string, limit: number = 50) {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - INMAIL_FOLLOWUP_DAYS);

    const whereClause: Prisma.ProspectWhereInput = {
      tenantId,
      status: 'INMAIL_SENT' as ProspectStatus,
      inmailSent: true,
      inmailSentAt: { lt: sevenDaysAgo },
      hasReplied: false,
    };

    const [total, prospects] = await Promise.all([
      prisma.prospect.count({ where: whereClause }),
      prisma.prospect.findMany({
        where: whereClause,
        select: {
          id: true,
          fullName: true,
          company: true,
          inmailSubject: true,
          inmailSentAt: true,
        },
        take: limit,
        orderBy: { inmailSentAt: 'asc' },
      }),
    ]);

    return { total, prospects };
  }

  /**
   * Generate a single piece of content (subject or message)
   */
  private async generateSingleContent(prompt: string, type: string): Promise<string | null> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const response = await openai!.chat.completions.create({
          model: aiConfig.model,
          messages: [
            {
              role: 'system',
              content: STEP9_SYSTEM_PROMPT,
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.8,
          max_tokens: type === 'Subject' || type === 'Follow-up Subject' ? 50 : 500,
        });

        const content = response.choices[0]?.message?.content?.trim();

        if (!content) {
          throw new Error(`No content received for ${type}`);
        }

        return content;
      } catch (error: any) {
        lastError = error;
        console.warn(`[InMail Service] ${type} generation attempt ${attempt} failed:`, error.message);

        if (attempt < MAX_RETRIES) {
          await this.delay(1000 * attempt);
        }
      }
    }

    console.error(`[InMail Service] Failed to generate ${type} after ${MAX_RETRIES} attempts:`, lastError?.message);
    return null;
  }

  /**
   * Log InMail usage for billing
   */
  private async logInmailUsage(tenantId: string, count: number = 1) {
    const currentMonth = new Date().toISOString().slice(0, 7);

    await prisma.usageLog.upsert({
      where: {
        tenantId_resourceType_month: {
          tenantId,
          resourceType: 'INMAIL',
          month: currentMonth,
        },
      },
      update: {
        count: { increment: count },
      },
      create: {
        tenantId,
        resourceType: 'INMAIL',
        month: currentMonth,
        count,
      },
    });
  }

  /**
   * Helper delay function
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const inmailService = new InmailService();
export default inmailService;

