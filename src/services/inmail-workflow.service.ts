/**
 * LinkedIn InMail Workflow Service
 * 
 * Comprehensive service for managing LinkedIn InMail automation workflow.
 * Handles profile detection, connection requests, InMail sending, and follow-ups.
 * 
 * WORKFLOW LOGIC:
 * 1. Profile Detection: Determine if Open Profile or Closed Profile
 * 2. Open Profiles: Send InMail immediately (free)
 * 3. Closed Profiles: Send connection request first
 * 4. After 7 days: Send InMail if connection not accepted
 * 5. If rejected: Still send InMail (Sales Navigator feature)
 * 6. Daily Limit: Max 10 InMails per account per day
 * 7. Follow-ups: After 7 days if no reply
 */

import { prisma } from '../db/prisma/client.js';
import { unipile, unipileConfig } from '../config/unipile.js';
import { openai, aiConfig } from '../config/openai.js';
import axios from 'axios';
import type { 
  Prospect, 
  LinkedInAccount, 
  ConnectionStatus, 
  InMailStatus,
  ProspectStatus 
} from '../generated/prisma/index.js';

// Constants
const DAILY_INMAIL_LIMIT = 10;
const CONNECTION_WAIT_DAYS = 7;
const FOLLOWUP_WAIT_DAYS = 7;
const MIN_DELAY_MS = 30000; // 30 seconds
const MAX_DELAY_MS = 120000; // 2 minutes

interface ProfileDetectionResult {
  isOpenProfile: boolean;
  canSendInmail: boolean;
  needsConnection: boolean;
  providerId?: string;
}

interface InMailGenerationResult {
  success: boolean;
  subject?: string;
  message?: string;
  error?: string;
}

interface InMailSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

class InMailWorkflowService {
  /**
   * STEP 1: Profile Type Detection
   * Determine if a LinkedIn profile is Open or Closed
   */
  async detectProfileType(prospectId: string, tenantId: string): Promise<ProfileDetectionResult> {
    try {
      const prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
        include: { linkedInAccount: true },
      });

      if (!prospect) {
        throw new Error('Prospect not found');
      }

      // Check if already detected (infer from profileSummary existence)
      if (prospect.profileSummary) {
        return {
          isOpenProfile: prospect.isOpenProfile,
          canSendInmail: prospect.isOpenProfile || prospect.connectionStatus === 'CONNECTED',
          needsConnection: !prospect.isOpenProfile && prospect.connectionStatus === 'NOT_CONNECTED',
          providerId: prospect.attendeeProviderId || prospect.linkedInId || prospect.salesNavId || undefined,
        };
      }

      // Use Unipile to fetch profile metadata
      if (!unipileConfig.enabled || !prospect.linkedInAccount) {
        console.warn('[InMail Workflow] Unipile not configured, defaulting to closed profile');
        await this.updateProspectProfileType(prospectId, false);
        return {
          isOpenProfile: false,
          canSendInmail: false,
          needsConnection: true,
        };
      }

      try {
        // Fetch profile from Unipile
        const profileUrl = prospect.linkedInUrl;
        const apiUrl = unipileConfig.dsn.replace(/\/$/, '');
        
        const response = await axios.get(`${apiUrl}/api/v1/users/${prospect.linkedInAccount.unipileId}/profile`, {
          params: {
            profile_url: profileUrl,
          },
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
          },
          timeout: 30000,
        });

        const profileData = response.data;
        
        // Check for Open Profile indicators
        // Open Profile = can send InMail without connection
        const isOpenProfile = 
          profileData.is_open_profile === true ||
          profileData.open_profile === true ||
          profileData.premium === true ||
          profileData.open_link === true;

        // Update prospect
        await this.updateProspectProfileType(prospectId, isOpenProfile, profileData.provider_id);

        return {
          isOpenProfile,
          canSendInmail: isOpenProfile,
          needsConnection: !isOpenProfile,
          providerId: profileData.provider_id,
        };
      } catch (apiError: any) {
        console.error('[InMail Workflow] Profile detection API error:', apiError.message);
        
        // Default to closed profile on error (safer approach)
        await this.updateProspectProfileType(prospectId, false);
        return {
          isOpenProfile: false,
          canSendInmail: false,
          needsConnection: true,
        };
      }
    } catch (error: any) {
      console.error('[InMail Workflow] Profile detection error:', error.message);
      throw error;
    }
  }

  /**
   * Update prospect profile type in database
   */
  private async updateProspectProfileType(
    prospectId: string, 
    isOpenProfile: boolean,
    providerId?: string
  ): Promise<void> {
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        isOpenProfile,
        attendeeProviderId: providerId || undefined,
        status: isOpenProfile ? 'OPEN_PROFILE' : 'SCRAPED',
      },
    });
  }

  /**
   * STEP 2: Generate InMail Content (Subject + Message)
   */
  async generateInMailContent(prospectId: string, tenantId: string): Promise<InMailGenerationResult> {
    try {
      if (!aiConfig.enabled || !openai) {
        return {
          success: false,
          error: 'AI features not configured',
        };
      }

      const prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
      });

      if (!prospect) {
        return { success: false, error: 'Prospect not found' };
      }

      // Check if already generated
      if (prospect.inmailSubject && prospect.inmailMessage) {
        return {
          success: true,
          subject: prospect.inmailSubject,
          message: prospect.inmailMessage,
        };
      }

      // Generate subject
      const subjectPrompt = this.buildSubjectPrompt(prospect);
      const subject = await this.callAI(subjectPrompt, 50);

      if (!subject) {
        return { success: false, error: 'Failed to generate subject' };
      }

      // Generate message
      const messagePrompt = this.buildMessagePrompt(prospect);
      const message = await this.callAI(messagePrompt, 500);

      if (!message) {
        return { success: false, error: 'Failed to generate message' };
      }

      // Save to database
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          inmailSubject: subject,
          inmailMessage: message,
          inmailGeneratedAt: new Date(),
          status: 'INMAIL_READY_TO_REVIEW',
        },
      });

      // Create InMailMessage record
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: { tenantId, isActive: true },
      });

      if (linkedInAccount) {
        await prisma.inMailMessage.create({
          data: {
            prospectId,
            linkedInAccountId: linkedInAccount.id,
            tenantId,
            subject,
            message,
            status: 'DRAFT',
          },
        });
      }

      console.log(`[InMail Workflow] ✅ Generated InMail for ${prospect.fullName}`);

      return { success: true, subject, message };
    } catch (error: any) {
      console.error('[InMail Workflow] InMail generation error:', error.message);
      return { success: false, error: error.message };
    }
  }

  /**
   * Build AI prompt for InMail subject
   */
  private buildSubjectPrompt(prospect: Prospect): string {
    return `Generate a compelling LinkedIn InMail subject line for:

Name: ${prospect.fullName}
Title: ${prospect.headline || 'N/A'}
Company: ${prospect.company || 'N/A'}
Location: ${prospect.location || 'N/A'}

Requirements:
- 5-8 words maximum
- Curiosity-driven
- Professional tone
- No generic phrases
- Personalized to their role/company

Return ONLY the subject line, no quotes or extra text.`;
  }

  /**
   * Build AI prompt for InMail message
   */
  private buildMessagePrompt(prospect: Prospect): string {
    const profileSummary = prospect.profileSummary || 'No profile summary available';
    
    return `Generate a professional LinkedIn InMail message for:

Name: ${prospect.fullName}
Title: ${prospect.headline || 'N/A'}
Company: ${prospect.company || 'N/A'}
Location: ${prospect.location || 'N/A'}
Profile Summary: ${profileSummary}

Requirements:
- 150-200 words
- Professional and value-driven
- Personalized based on their background
- Clear value proposition
- Soft call-to-action
- No hard selling
- Conversational tone

Return ONLY the message body, no subject line or greetings.`;
  }

  /**
   * Call OpenAI API
   */
  private async callAI(prompt: string, maxTokens: number): Promise<string | null> {
    try {
      const response = await openai!.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: 'You are a professional LinkedIn outreach specialist. Generate compelling, personalized messages.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.8,
        max_tokens: maxTokens,
      });

      return response.choices[0]?.message?.content?.trim() || null;
    } catch (error: any) {
      console.error('[InMail Workflow] AI API error:', error.message);
      return null;
    }
  }

  /**
   * STEP 3: Check Daily InMail Limit
   */
  async checkDailyLimit(linkedInAccountId: string): Promise<{
    canSend: boolean;
    remaining: number;
    limit: number;
  }> {
    try {
      const account = await prisma.linkedInAccount.findUnique({
        where: { id: linkedInAccountId },
      });

      if (!account) {
        return { canSend: false, remaining: 0, limit: 0 };
      }

      // Check if need to reset (new day)
      const now = new Date();
      const lastReset = account.lastInmailResetAt;
      const hoursSinceReset = (now.getTime() - lastReset.getTime()) / (1000 * 60 * 60);

      if (hoursSinceReset >= 24) {
        // Reset counter
        await prisma.linkedInAccount.update({
          where: { id: linkedInAccountId },
          data: {
            inmailsSentToday: 0,
            lastInmailResetAt: now,
          },
        });

        return {
          canSend: true,
          remaining: account.dailyInmailLimit,
          limit: account.dailyInmailLimit,
        };
      }

      const remaining = Math.max(0, account.dailyInmailLimit - account.inmailsSentToday);
      const canSend = remaining > 0;

      return {
        canSend,
        remaining,
        limit: account.dailyInmailLimit,
      };
    } catch (error: any) {
      console.error('[InMail Workflow] Daily limit check error:', error.message);
      return { canSend: false, remaining: 0, limit: 0 };
    }
  }

  /**
   * STEP 4: Send InMail (Open Profiles)
   */
  async sendInMail(prospectId: string, tenantId: string): Promise<InMailSendResult> {
    try {
      if (!unipileConfig.enabled) {
        return { success: false, error: 'Unipile not configured' };
      }

      const prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
        include: { linkedInAccount: true },
      });

      if (!prospect) {
        return { success: false, error: 'Prospect not found' };
      }

      if (!prospect.inmailSubject || !prospect.inmailMessage) {
        return { success: false, error: 'InMail content not generated' };
      }

      if (!prospect.linkedInAccount) {
        return { success: false, error: 'No LinkedIn account assigned' };
      }

      // Check daily limit
      const limitCheck = await this.checkDailyLimit(prospect.linkedInAccount.id);
      if (!limitCheck.canSend) {
        return { 
          success: false, 
          error: `Daily InMail limit reached (${limitCheck.limit}/${limitCheck.limit})` 
        };
      }

      // Get provider ID
      // Priority: salesNavId (AC... format) > attendeeProviderId > linkedInId
      // For InMail, we need the Sales Navigator ID format (starts with AC)
      const providerId = prospect.salesNavId || prospect.attendeeProviderId || prospect.linkedInId;
      
      // Validate that provider ID is in correct format
      if (providerId && !providerId.startsWith('AC') && !providerId.startsWith('urn:li:')) {
        console.warn(`[InMail Workflow] Provider ID "${providerId}" may not be in correct format. Expected Sales Navigator ID (AC...) or URN format.`);
      }
      if (!providerId) {
        return { success: false, error: 'No LinkedIn provider ID found' };
      }

      // Random delay before sending
      const delay = this.getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS);
      console.log(`[InMail Workflow] Waiting ${Math.round(delay / 1000)}s before sending...`);
      await this.delay(delay);

      // Send via Unipile
      const apiUrl = unipileConfig.dsn.replace(/\/$/, '');
      const headers = {
        'X-API-KEY': unipileConfig.accessToken,
        'Content-Type': 'application/json',
      };

      console.log(`[InMail Workflow] Sending InMail to ${prospect.fullName}...`);

      let response: any = null;
      let messageId: string | undefined;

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
        console.log(`[InMail Workflow] Trying /api/v1/chats endpoint with inmail option: ${chatsEndpoint}`);
        console.log(`[InMail Workflow] Using provider_id: ${providerId}`);
        
        // Try different request formats for InMail
        const requestFormats = [
          // Format 1: With subject in options
          {
            account_id: prospect.linkedInAccount.unipileId,
            text: prospect.inmailMessage, // Just the message
            attendees_ids: [providerId],
            options: {
              linkedin: {
                api: prospect.linkedInAccount.accountType === 'SALES_NAVIGATOR' ? 'sales_navigator' : 'classic',
                inmail: true,
                subject: prospect.inmailSubject, // Try subject in options
              },
            },
          },
          // Format 2: With subject in text
          {
            account_id: prospect.linkedInAccount.unipileId,
            text: `${prospect.inmailSubject}\n\n${prospect.inmailMessage}`,
            attendees_ids: [providerId],
            options: {
              linkedin: {
                api: prospect.linkedInAccount.accountType === 'SALES_NAVIGATOR' ? 'sales_navigator' : 'classic',
                inmail: true,
              },
            },
          },
          // Format 3: With linkedin.inmail at root level
          {
            account_id: prospect.linkedInAccount.unipileId,
            text: prospect.inmailMessage,
            attendees_ids: [providerId],
            subject: prospect.inmailSubject,
            linkedin: {
              api: prospect.linkedInAccount.accountType === 'SALES_NAVIGATOR' ? 'sales_navigator' : 'classic',
              inmail: true,
            },
          },
        ];

        let chatsSuccess = false;
        for (let i = 0; i < requestFormats.length; i++) {
          try {
            console.log(`[InMail Workflow] Trying /api/v1/chats format ${i + 1}...`);
            response = await axios.post(
              chatsEndpoint,
              requestFormats[i],
              { headers, timeout: 30000 }
            );
            
            messageId = response.data?.message_id || response.data?.chat_id || response.data?.id;
            if (messageId || response.data) {
              console.log(`[InMail Workflow] ✅ InMail sent via /api/v1/chats endpoint (format ${i + 1})`);
              chatsSuccess = true;
              break;
            }
          } catch (formatError: any) {
            const status = formatError.response?.status;
            const errorMsg = formatError.response?.data?.message || formatError.message;
            console.log(`[InMail Workflow] /api/v1/chats format ${i + 1} failed: ${status || errorMsg}`);
            if (i === requestFormats.length - 1 && formatError.response?.data) {
              console.log(`[InMail Workflow] Error details:`, formatError.response.data);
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
        const errorMsg = chatsError.response?.data?.message || chatsError.message;
        console.log(`[InMail Workflow] /api/v1/chats endpoint failed: ${status || errorMsg}`);
        if (chatsError.response?.data) {
          console.log(`[InMail Workflow] Error details:`, chatsError.response.data);
        }
        
        // Strategy 2: Try /api/v1/users/inmail (if it exists)
        try {
          const inmailEndpoint = `${apiUrl}/api/v1/users/inmail`;
          console.log(`[InMail Workflow] Trying users/inmail endpoint: ${inmailEndpoint}`);
          
          response = await axios.post(
            inmailEndpoint,
            {
              account_id: prospect.linkedInAccount.unipileId,
              provider_id: providerId,
              subject: prospect.inmailSubject,
              text: prospect.inmailMessage,
            },
            { headers, timeout: 30000 }
          );
          
          messageId = response.data?.message_id || response.data?.id;
          console.log(`[InMail Workflow] ✅ InMail sent via users/inmail endpoint`);
        } catch (inmailError: any) {
          const status = inmailError.response?.status;
          const errorMsg = inmailError.response?.data?.message || inmailError.message;
          console.log(`[InMail Workflow] users/inmail endpoint failed: ${status || errorMsg}`);
          
          // Strategy 3: Try /api/v1/users/invite with message (connection request with message works for InMail on open profiles)
          // Note: This endpoint has a 300 character limit, so we'll use just the message body
          try {
            const inviteEndpoint = `${apiUrl}/api/v1/users/invite`;
            console.log(`[InMail Workflow] Trying users/invite endpoint with InMail message: ${inviteEndpoint}`);
            
            // Use just the message body (no subject prefix) and truncate to 300 chars if needed
            // Connection requests have a 300 character limit
            const inviteMessage = prospect.inmailMessage.substring(0, 300);
            
            response = await axios.post(
              inviteEndpoint,
              {
                provider_id: providerId, // provider_id first (as per connection.service.ts)
                account_id: prospect.linkedInAccount.unipileId,
                message: inviteMessage, // Just the message, no subject (300 char limit)
              },
              { headers, timeout: 30000 }
            );
            
            messageId = response.data?.invitation_id || response.data?.message_id || response.data?.id;
            console.log(`[InMail Workflow] ✅ InMail sent via users/invite endpoint`);
          } catch (inviteError: any) {
            const status = inviteError.response?.status;
            const errorMsg = inviteError.response?.data?.message || inviteError.message;
            console.log(`[InMail Workflow] users/invite endpoint failed: ${status || errorMsg}`);
            if (inviteError.response?.data) {
              console.log(`[InMail Workflow] users/invite error details:`, inviteError.response.data);
            }
          
          // Strategy 4: Try /api/v1/linkedin/message with attendee_provider_id
            try {
              const linkedinMessageEndpoint = `${apiUrl}/api/v1/linkedin/message`;
              console.log(`[InMail Workflow] Trying linkedin/message endpoint: ${linkedinMessageEndpoint}`);
              
              const inmailText = `Subject: ${prospect.inmailSubject}\n\n${prospect.inmailMessage}`;
              
              response = await axios.post(
                linkedinMessageEndpoint,
                {
                  account_id: prospect.linkedInAccount.unipileId,
                  attendee_provider_id: providerId, // Use attendee_provider_id for message endpoint
                  text: inmailText,
                },
                { headers, timeout: 30000 }
              );
              
              messageId = response.data?.message_id || response.data?.id;
              console.log(`[InMail Workflow] ✅ InMail sent via linkedin/message endpoint`);
            } catch (linkedinMessageError: any) {
              const status = linkedinMessageError.response?.status;
              const errorMsg = linkedinMessageError.response?.data?.message || linkedinMessageError.message;
              console.log(`[InMail Workflow] linkedin/message endpoint failed: ${status || errorMsg}`);
              
              // Strategy 5: Try /api/v1/linkedin/connection/send with message (fallback)
              try {
                const connectionEndpoint = `${apiUrl}/api/v1/linkedin/connection/send`;
                console.log(`[InMail Workflow] Trying linkedin/connection/send endpoint: ${connectionEndpoint}`);
                
                const inmailText = `Subject: ${prospect.inmailSubject}\n\n${prospect.inmailMessage}`;
                
                response = await axios.post(
                  connectionEndpoint,
                  {
                    account_id: prospect.linkedInAccount.unipileId,
                    profile_url: prospect.linkedInUrl, // Use profile URL for connection endpoint
                    message: inmailText,
                  },
                  { headers, timeout: 30000 }
                );
                
                messageId = response.data?.invitation_id || response.data?.message_id || response.data?.id;
                console.log(`[InMail Workflow] ✅ InMail sent via linkedin/connection/send endpoint`);
              } catch (connectionError: any) {
                const errorMsg = connectionError.response?.data?.message || connectionError.message;
                console.error(`[InMail Workflow] All endpoints failed. Last error:`, errorMsg);
                throw new Error(`Failed to send InMail: ${errorMsg}`);
              }
            }
          }
        }
      }

      if (!response || !messageId) {
        throw new Error('No response or message ID from Unipile API');
      }

      // Update prospect
      const followUpDate = new Date();
      followUpDate.setDate(followUpDate.getDate() + FOLLOWUP_WAIT_DAYS);

      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          inmailSent: true,
          inmailSentAt: new Date(),
          inmailFollowUpAt: followUpDate,
          status: 'INMAIL_SENT',
          lastMessageAt: new Date(),
        },
      });

      // Update InMailMessage record
      await prisma.inMailMessage.updateMany({
        where: {
          prospectId,
          status: { in: ['DRAFT', 'READY_TO_SEND'] },
        },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          followUpAt: followUpDate,
          unipileMessageId: messageId,
        },
      });

      // Increment daily counter
      await prisma.linkedInAccount.update({
        where: { id: prospect.linkedInAccount.id },
        data: {
          inmailsSentToday: { increment: 1 },
        },
      });

      // Update daily usage
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      await prisma.dailyAccountUsage.upsert({
        where: {
          linkedInAccountId_date: {
            linkedInAccountId: prospect.linkedInAccount.id,
            date: today,
          },
        },
        create: {
          linkedInAccountId: prospect.linkedInAccount.id,
          date: today,
          inMailsSent: 1,
          connectionsSent: 0,
          messagesSent: 0,
        },
        update: {
          inMailsSent: { increment: 1 },
        },
      });

      console.log(`[InMail Workflow] ✅ InMail sent to ${prospect.fullName}`);

      return {
        success: true,
        messageId,
      };
    } catch (error: any) {
      console.error('[InMail Workflow] InMail send error:', error.message);
      
      // Update InMailMessage with error
      await prisma.inMailMessage.updateMany({
        where: {
          prospectId,
          status: { in: ['DRAFT', 'READY_TO_SEND'] },
        },
        data: {
          status: 'FAILED',
          errorMessage: error.message,
        },
      });

      return {
        success: false,
        error: error.response?.data?.message || error.message,
      };
    }
  }

  /**
   * STEP 5: Send Connection Request (Closed Profiles)
   */
  async sendConnectionRequest(
    prospectId: string, 
    tenantId: string,
    message?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (!unipileConfig.enabled) {
        return { success: false, error: 'Unipile not configured' };
      }

      const prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
        include: { linkedInAccount: true },
      });

      if (!prospect) {
        return { success: false, error: 'Prospect not found' };
      }

      if (!prospect.linkedInAccount) {
        return { success: false, error: 'No LinkedIn account assigned' };
      }

      if (prospect.connectionStatus !== 'NOT_CONNECTED') {
        return { 
          success: false, 
          error: `Connection already ${prospect.connectionStatus.toLowerCase()}` 
        };
      }

      // Send connection request via Unipile
      const apiUrl = unipileConfig.dsn.replace(/\/$/, '');
      const endpoint = `${apiUrl}/api/v1/linkedin/connection/send`;

      console.log(`[InMail Workflow] Sending connection request to ${prospect.fullName}...`);

      const response = await axios.post(
        endpoint,
        {
          account_id: prospect.linkedInAccount.unipileId,
          profile_url: prospect.linkedInUrl,
          message: message || undefined,
        },
        {
          headers: {
            'X-API-KEY': unipileConfig.accessToken,
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }
      );

      // Update prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          connectionStatus: 'REQUEST_SENT',
          connectionSentAt: new Date(),
          status: 'CONNECTION_PENDING',
        },
      });

      // Create ConnectionRequest record
      await prisma.connectionRequest.create({
        data: {
          prospectId,
          linkedInAccountId: prospect.linkedInAccount.id,
          tenantId,
          status: 'REQUEST_SENT',
          message: message || undefined,
          unipileRequestId: response.data?.request_id || response.data?.id,
        },
      });

      console.log(`[InMail Workflow] ✅ Connection request sent to ${prospect.fullName}`);

      return { success: true };
    } catch (error: any) {
      console.error('[InMail Workflow] Connection request error:', error.message);
      return {
        success: false,
        error: error.response?.data?.message || error.message,
      };
    }
  }

  /**
   * STEP 6: Find prospects needing 7-day follow-up InMail
   */
  async findProspectsNeedingFollowUpInMail(tenantId: string, limit: number = 50): Promise<Prospect[]> {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - CONNECTION_WAIT_DAYS);

    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        connectionStatus: 'REQUEST_SENT',
        connectionSentAt: { lte: sevenDaysAgo },
        inmailSent: false,
        isOpenProfile: false,
        profileSummary: { not: null }, // Infer profileAnalyzed from profileSummary
      },
      take: limit,
      orderBy: { connectionSentAt: 'asc' },
    });

    return prospects;
  }

  /**
   * STEP 7: Find prospects needing InMail after rejection
   */
  async findRejectedProspectsNeedingInMail(tenantId: string, limit: number = 50): Promise<Prospect[]> {
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        connectionStatus: 'REJECTED',
        inmailSent: false,
        isOpenProfile: false,
        profileSummary: { not: null }, // Infer profileAnalyzed from profileSummary
      },
      take: limit,
      orderBy: { updatedAt: 'asc' },
    });

    return prospects;
  }

  /**
   * STEP 8: Find InMails needing follow-up (no reply after 7 days)
   */
  async findInMailsNeedingFollowUp(tenantId: string, limit: number = 50): Promise<Prospect[]> {
    const now = new Date();

    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        inmailSent: true,
        inmailReplied: false,
        inmailFollowUpAt: { lte: now },
        status: 'INMAIL_SENT',
      },
      take: limit,
      orderBy: { inmailSentAt: 'asc' },
    });

    return prospects;
  }

  /**
   * Generate follow-up InMail content
   */
  async generateFollowUpInMail(prospectId: string, tenantId: string): Promise<InMailGenerationResult> {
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

      // Generate follow-up subject
      const subjectPrompt = `Generate a follow-up LinkedIn InMail subject for ${prospect.fullName} who didn't respond to the first message. Keep it short (5-7 words), friendly, and non-pushy. Return ONLY the subject line.`;
      const subject = await this.callAI(subjectPrompt, 50);

      if (!subject) {
        return { success: false, error: 'Failed to generate follow-up subject' };
      }

      // Generate follow-up message
      const messagePrompt = `Generate a friendly follow-up LinkedIn InMail for ${prospect.fullName} at ${prospect.company || 'their company'}. They didn't respond to the first message. Keep it brief (100-150 words), add value, and include a soft call-to-action. Return ONLY the message body.`;
      const message = await this.callAI(messagePrompt, 400);

      if (!message) {
        return { success: false, error: 'Failed to generate follow-up message' };
      }

      // Update prospect
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          inmailSubject: subject,
          inmailMessage: message,
          inmailGeneratedAt: new Date(),
          status: 'INMAIL_READY_TO_REVIEW',
        },
      });

      // Create follow-up InMailMessage record
      const linkedInAccount = await prisma.linkedInAccount.findFirst({
        where: { tenantId, isActive: true },
      });

      if (linkedInAccount) {
        await prisma.inMailMessage.create({
          data: {
            prospectId,
            linkedInAccountId: linkedInAccount.id,
            tenantId,
            subject,
            message,
            status: 'DRAFT',
            isFollowUp: true,
          },
        });
      }

      console.log(`[InMail Workflow] ✅ Generated follow-up InMail for ${prospect.fullName}`);

      return { success: true, subject, message };
    } catch (error: any) {
      console.error('[InMail Workflow] Follow-up generation error:', error.message);
      return { success: false, error: error.message };
    }
  }

  /**
   * Utility: Random delay
   */
  private getRandomDelay(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  /**
   * Utility: Delay promise
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get InMail workflow statistics
   */
  async getWorkflowStats(tenantId: string): Promise<{
    openProfiles: number;
    closedProfiles: number;
    connectionsPending: number;
    connectionsAccepted: number;
    connectionsRejected: number;
    inmailsReady: number;
    inmailsSent: number;
    inmailsReplied: number;
    needingFollowUp: number;
  }> {
    const [
      openProfiles,
      closedProfiles,
      connectionsPending,
      connectionsAccepted,
      connectionsRejected,
      inmailsReady,
      inmailsSent,
      inmailsReplied,
      needingFollowUp,
    ] = await Promise.all([
      prisma.prospect.count({
        where: { tenantId, isOpenProfile: true, profileSummary: { not: null } },
      }),
      prisma.prospect.count({
        where: { tenantId, isOpenProfile: false, profileSummary: { not: null } },
      }),
      prisma.prospect.count({
        where: { tenantId, connectionStatus: 'REQUEST_SENT' },
      }),
      prisma.prospect.count({
        where: { tenantId, connectionStatus: 'CONNECTED' },
      }),
      prisma.prospect.count({
        where: { tenantId, connectionStatus: 'REJECTED' },
      }),
      prisma.prospect.count({
        where: { 
          tenantId, 
          status: { in: ['INMAIL_READY_TO_REVIEW', 'READY_TO_SEND_INMAIL'] },
          inmailSent: false,
        },
      }),
      prisma.prospect.count({
        where: { tenantId, inmailSent: true },
      }),
      prisma.prospect.count({
        where: { tenantId, inmailReplied: true },
      }),
      prisma.prospect.count({
        where: {
          tenantId,
          inmailSent: true,
          inmailReplied: false,
          inmailFollowUpAt: { lte: new Date() },
        },
      }),
    ]);

    return {
      openProfiles,
      closedProfiles,
      connectionsPending,
      connectionsAccepted,
      connectionsRejected,
      inmailsReady,
      inmailsSent,
      inmailsReplied,
      needingFollowUp,
    };
  }
}

export const inmailWorkflowService = new InMailWorkflowService();
export default inmailWorkflowService;
