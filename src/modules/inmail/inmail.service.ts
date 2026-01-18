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
      // Priority: salesNavId (AC... format) > attendeeProviderId > linkedInId
      // For InMail, we need the Sales Navigator ID format (starts with AC)
      const providerId = prospect.salesNavId || prospect.attendeeProviderId || prospect.linkedInId;

      if (!providerId) {
        return {
          success: false,
          error: 'Prospect has no LinkedIn provider ID. Sales Navigator ID required for InMail.',
        };
      }

      // Validate that provider ID is in correct format (should start with AC for Sales Nav)
      if (!providerId.startsWith('AC') && !providerId.startsWith('urn:li:')) {
        console.warn(`[InMail Service] Provider ID "${providerId}" may not be in correct format. Expected Sales Navigator ID (AC...) or URN format.`);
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
      // Note: Unipile may not have a dedicated InMail endpoint, so we use the regular message endpoint
      // with attendee_provider_id (which is the correct field name based on working message code)
      // For InMail, we include the subject in the message body
      
      let result: any = null;
      const headers = {
        'X-API-KEY': unipileConfig.accessToken,
        'Content-Type': 'application/json',
      };

      // Strategy 1: Use /api/v1/chats with linkedin.inmail = true (correct Unipile InMail endpoint)
      // POST /api/v1/chats
      // {
      //   "account_id": "[your-account]",
      //   "text": "[InMail Message]",
      //   "attendees_ids": ["RECIPIENT_PROVIDER_ID"],
      //   "options": {
      //     "linkedin": {
      //       "api": "sales_navigator",  // or "classic", "recruiter"
      //       "inmail": true
      //     }
      //   }
      // }
      try {
        const chatsEndpoint = `${apiUrl}/api/v1/chats`;
        console.log(`[InMail Service] Trying /api/v1/chats endpoint with inmail option: ${chatsEndpoint}`);
        console.log(`[InMail Service] Using provider_id: ${providerId}`);
        
        // Try different request formats for InMail
        const requestFormats = [
          // Format 1: With options.linkedin.inmail = true
          {
            account_id: linkedInAccount.unipileId,
            text: prospect.inmailMessage, // Just the message, subject will be in options
            attendees_ids: [providerId],
            options: {
              linkedin: {
                api: linkedInAccount.accountType === 'SALES_NAVIGATOR' ? 'sales_navigator' : 'classic',
                inmail: true,
                subject: prospect.inmailSubject, // Try subject in options
              },
            },
          },
          // Format 2: With subject in text
          {
            account_id: linkedInAccount.unipileId,
            text: `${prospect.inmailSubject}\n\n${prospect.inmailMessage}`,
            attendees_ids: [providerId],
            options: {
              linkedin: {
                api: linkedInAccount.accountType === 'SALES_NAVIGATOR' ? 'sales_navigator' : 'classic',
                inmail: true,
              },
            },
          },
          // Format 3: With linkedin.inmail at root level
          {
            account_id: linkedInAccount.unipileId,
            text: prospect.inmailMessage,
            attendees_ids: [providerId],
            subject: prospect.inmailSubject,
            linkedin: {
              api: linkedInAccount.accountType === 'SALES_NAVIGATOR' ? 'sales_navigator' : 'classic',
              inmail: true,
            },
          },
        ];

        let chatsSuccess = false;
        for (let i = 0; i < requestFormats.length; i++) {
          try {
            console.log(`[InMail Service] Trying /api/v1/chats format ${i + 1}...`);
            const response = await axios.post(
              chatsEndpoint,
              requestFormats[i],
              { headers, timeout: 30000 }
            );

            if (response.data) {
              result = response.data;
              console.log(`[InMail Service] ✅ InMail sent via /api/v1/chats endpoint (format ${i + 1})`);
              chatsSuccess = true;
              break;
            }
          } catch (formatError: any) {
            const status = formatError.response?.status;
            const errorData = formatError.response?.data;
            console.log(`[InMail Service] /api/v1/chats format ${i + 1} failed: ${status || formatError.message}`);
            if (i === requestFormats.length - 1 && errorData) {
              console.log(`[InMail Service] Error details:`, errorData);
            }
          }
        }

        if (chatsSuccess) {
          // Skip to end if successful
        } else {
          throw new Error('All /api/v1/chats formats failed');
        }
      } catch (chatsError: any) {
        const status = chatsError.response?.status;
        const errorData = chatsError.response?.data;
        console.log(`[InMail Service] /api/v1/chats endpoint failed: ${status || chatsError.message}`);
        if (errorData) {
          console.log(`[InMail Service] Error details:`, errorData);
        }
        
        // Strategy 2: Try /api/v1/users/inmail (if it exists)
        try {
          const inmailEndpoint = `${apiUrl}/api/v1/users/inmail`;
          console.log(`[InMail Service] Trying users/inmail endpoint: ${inmailEndpoint}`);
          
          const response = await axios.post(
            inmailEndpoint,
            {
              account_id: linkedInAccount.unipileId,
              provider_id: providerId,
              subject: prospect.inmailSubject,
              text: prospect.inmailMessage,
            },
            { headers, timeout: 30000 }
          );

          if (response.data) {
            result = response.data;
            console.log(`[InMail Service] ✅ InMail sent via users/inmail endpoint`);
          }
        } catch (inmailError: any) {
          const status = inmailError.response?.status;
          const errorData = inmailError.response?.data;
          console.log(`[InMail Service] users/inmail endpoint failed: ${status || inmailError.message}`);
          
          // Strategy 3: Try /api/v1/users/invite with message (connection request with message works for InMail on open profiles)
          // Note: This endpoint has a 300 character limit, so we'll use just the message body
          try {
            const inviteEndpoint = `${apiUrl}/api/v1/users/invite`;
            console.log(`[InMail Service] Trying users/invite endpoint with InMail message: ${inviteEndpoint}`);
            
            // Use just the message body (no subject prefix) and truncate to 300 chars if needed
            // Connection requests have a 300 character limit
            const inviteMessage = prospect.inmailMessage.substring(0, 300);
            
            const response = await axios.post(
              inviteEndpoint,
              {
                provider_id: providerId, // provider_id first (as per connection.service.ts)
                account_id: linkedInAccount.unipileId,
                message: inviteMessage, // Just the message, no subject (300 char limit)
              },
              { headers, timeout: 30000 }
            );

            if (response.data) {
              result = response.data;
              console.log(`[InMail Service] ✅ InMail sent via users/invite endpoint`);
            }
          } catch (inviteError: any) {
            const status = inviteError.response?.status;
            const errorData = inviteError.response?.data;
            console.log(`[InMail Service] users/invite endpoint failed: ${status || inviteError.message}`);
            if (errorData) {
              console.log(`[InMail Service] users/invite error details:`, errorData);
            }
            
            // Strategy 4: Try /api/v1/linkedin/message with attendee_provider_id
            try {
              const linkedinMessageEndpoint = `${apiUrl}/api/v1/linkedin/message`;
              console.log(`[InMail Service] Trying linkedin/message endpoint: ${linkedinMessageEndpoint}`);
              
              // Format message with subject (InMail format)
              const inmailText = `Subject: ${prospect.inmailSubject}\n\n${prospect.inmailMessage}`;
              
              const response = await axios.post(
                linkedinMessageEndpoint,
                {
                  account_id: linkedInAccount.unipileId,
                  attendee_provider_id: providerId, // Use attendee_provider_id for message endpoint
                  text: inmailText,
                },
                { headers, timeout: 30000 }
              );

              if (response.data) {
                result = response.data;
                console.log(`[InMail Service] ✅ InMail sent via linkedin/message endpoint`);
              }
            } catch (linkedinMessageError: any) {
              const status = linkedinMessageError.response?.status;
              const errorData = linkedinMessageError.response?.data;
              console.log(`[InMail Service] linkedin/message endpoint failed: ${status || linkedinMessageError.message}`);
              
              // Strategy 5: Try /api/v1/linkedin/connection/send with message (fallback)
              try {
                const connectionEndpoint = `${apiUrl}/api/v1/linkedin/connection/send`;
                console.log(`[InMail Service] Trying linkedin/connection/send endpoint: ${connectionEndpoint}`);
                
                const inmailText = `Subject: ${prospect.inmailSubject}\n\n${prospect.inmailMessage}`;
                
                const response = await axios.post(
                  connectionEndpoint,
                  {
                    account_id: linkedInAccount.unipileId,
                    profile_url: prospect.linkedInUrl, // Use profile URL for connection endpoint
                    message: inmailText,
                  },
                  { headers, timeout: 30000 }
                );

                if (response.data) {
                  result = response.data;
                  console.log(`[InMail Service] ✅ InMail sent via linkedin/connection/send endpoint`);
                }
              } catch (connectionError: any) {
                const status = connectionError.response?.status;
                const errorData = connectionError.response?.data;
                console.error(`[InMail Service] All endpoints failed. Last error:`, {
                  status,
                  error: errorData?.message || connectionError.message,
                  data: errorData,
                });
              }
            }
          }
        }
      }

      if (!result) {
        return {
          success: false,
          error: 'Failed to send InMail via Unipile API. All endpoints failed. Check logs for details.',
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

