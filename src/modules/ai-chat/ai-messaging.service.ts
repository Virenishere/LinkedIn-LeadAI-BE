import { prisma } from '../../db/prisma/client.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { aiService } from '../ai/ai.service.js';
import { aiChatService } from './ai-chat.service.js';

interface SendAIMessageToAllOptions {
  tenantId: string;
  customPrompt?: string;
  useOpenAI?: boolean;
}

class AIMessagingService {
  /**
   * Fetch all followers/connections and sync with database
   */
  async syncConnections(tenantId: string) {
    console.log(`[AIMessaging] Syncing connections for tenant ${tenantId}...`);

    // Get LinkedIn account
    const account = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId,
        isActive: true,
        status: 'OK',
      },
    });

    if (!account?.unipileId) {
      throw new Error('No active LinkedIn account found');
    }

    // Fetch followers
    const followersResult = await linkedinService.getFollowers({
      tenantId,
      limit: 1000, // Get as many as possible
    });

    if (!followersResult.available || !followersResult.items) {
      throw new Error('Failed to fetch followers or endpoint not available');
    }

    const followers = followersResult.items;
    console.log(`[AIMessaging] Found ${followers.length} followers`);

    // Sync followers to prospects table
    let synced = 0;
    let created = 0;
    let updated = 0;

    for (const follower of followers) {
      try {
        const linkedInUrl = follower.profile_url || follower.public_profile_url || follower.url;
        const linkedInId = follower.id || follower.linkedin_id || follower.member_urn;
        const firstName = follower.first_name || follower.firstName || '';
        const lastName = follower.last_name || follower.lastName || '';
        const fullName = follower.name || follower.full_name || `${firstName} ${lastName}`.trim() || 'Unknown';

        if (!linkedInUrl && !linkedInId) {
          console.warn(`[AIMessaging] Skipping follower without URL or ID:`, follower);
          continue;
        }

        // Find or create prospect
        const existingProspect = await prisma.prospect.findFirst({
          where: {
            tenantId,
            linkedInAccountId: account.id,
            OR: [
              ...(linkedInUrl ? [{ linkedInUrl }] : []),
              ...(linkedInId ? [{ linkedInId }] : []),
            ],
          },
        });

        if (existingProspect) {
          // Update status to CONNECTED if not already
          if (existingProspect.status !== 'CONNECTED') {
            await prisma.prospect.update({
              where: { id: existingProspect.id },
              data: {
                status: 'CONNECTED',
                connectionAcceptedAt: new Date(),
              },
            });
            updated++;
          }
        } else {
          // Create new prospect
          await prisma.prospect.create({
            data: {
              tenantId,
              linkedInAccountId: account.id,
              linkedInUrl: linkedInUrl || `https://www.linkedin.com/in/${linkedInId}`,
              linkedInId: linkedInId || null,
              firstName: firstName || fullName.split(' ')[0] || 'Unknown',
              lastName: lastName || fullName.split(' ').slice(1).join(' ') || '',
              fullName,
              headline: follower.headline || follower.title || null,
              location: follower.location || null,
              company: follower.company || follower.current_company || null,
              position: follower.position || follower.current_position || null,
              avatarUrl: follower.avatar_url || follower.profile_picture || null,
              status: 'CONNECTED',
              connectionAcceptedAt: new Date(),
              source: 'FOLLOWER_SYNC',
            },
          });
          created++;
        }
        synced++;
      } catch (error: any) {
        console.error(`[AIMessaging] Error syncing follower:`, error.message);
      }
    }

    console.log(`[AIMessaging] ✅ Synced ${synced} connections (${created} created, ${updated} updated)`);

    return {
      total: followers.length,
      synced,
      created,
      updated,
    };
  }

  /**
   * Send AI messages to all connected prospects
   */
  async sendAIMessagesToAll(options: SendAIMessageToAllOptions) {
    const { tenantId, customPrompt, useOpenAI = true } = options;

    console.log(`[AIMessaging] Starting AI message campaign for tenant ${tenantId}...`);

    // Get all connected prospects who haven't received an AI message yet
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        status: 'CONNECTED',
        aiChats: {
          none: {
            status: 'ACTIVE',
            initialMessageSentAt: { not: null },
          },
        },
      },
      include: {
        linkedInAccount: true,
      },
      take: 100, // Process in batches
    });

    console.log(`[AIMessaging] Found ${prospects.length} prospects to message`);

    const results = {
      total: prospects.length,
      sent: 0,
      failed: 0,
      skipped: 0,
      errors: [] as string[],
    };

    for (const prospect of prospects) {
      try {
        // Generate AI message using OpenAI if enabled
        let message = customPrompt || 'Hi, how are you doing?';

        if (useOpenAI && !customPrompt) {
          try {
            const aiMessage = await aiService.generateMessage(
              {
                sequence: 1,
                prospectData: {
                  firstName: prospect.firstName,
                  lastName: prospect.lastName,
                  fullName: prospect.fullName,
                  headline: prospect.headline || undefined,
                  location: prospect.location || undefined,
                  company: prospect.company || undefined,
                  position: prospect.position || undefined,
                },
                tone: 'FRIENDLY',
              },
              tenantId,
            );
            message = aiMessage;
            console.log(`[AIMessaging] Generated AI message for ${prospect.fullName}`);
          } catch (aiError: any) {
            console.warn(`[AIMessaging] OpenAI generation failed, using default:`, aiError.message);
            // Fall back to default message
          }
        }

        // Create AI chat and send message
        await aiChatService.createAIChat({
          prospectId: prospect.id,
          tenantId,
          linkedInAccountId: prospect.linkedInAccountId,
          initialPrompt: message,
          followUpDays: [3, 5, 7],
        });

        results.sent++;
        console.log(`[AIMessaging] ✅ Message sent to ${prospect.fullName}`);

        // Add delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay
      } catch (error: any) {
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);
        console.error(`[AIMessaging] ❌ Failed to send message to ${prospect.fullName}:`, error.message);
      }
    }

    console.log(`[AIMessaging] ✅ Campaign completed: ${results.sent} sent, ${results.failed} failed`);

    return results;
  }

  /**
   * Get all AI messages with status for dashboard
   */
  async getAIMessagesDashboard(tenantId: string) {
    const chats = await prisma.aIChat.findMany({
      where: {
        tenantId,
      },
      include: {
        prospect: {
          select: {
            id: true,
            fullName: true,
            linkedInUrl: true,
            company: true,
            position: true,
            avatarUrl: true,
            repliedAt: true,
            lastMessageAt: true,
          },
        },
        linkedInAccount: {
          select: {
            id: true,
            profileName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Format for dashboard
    const messages = chats.map(chat => ({
      id: chat.id,
      prospect: {
        id: chat.prospect.id,
        name: chat.prospect.fullName,
        url: chat.prospect.linkedInUrl,
        company: chat.prospect.company,
        position: chat.prospect.position,
        avatar: chat.prospect.avatarUrl,
      },
      initialMessage: chat.initialPrompt,
      status: chat.status,
      initialMessageSentAt: chat.initialMessageSentAt,
      lastFollowUpSentAt: chat.lastFollowUpSentAt,
      nextFollowUpDate: chat.nextFollowUpDate,
      prospectRepliedAt: chat.prospectRepliedAt || chat.prospect.repliedAt,
      meetingLink: chat.meetingLink,
      meetingLinkSentAt: chat.meetingLinkSentAt,
      totalMessagesSent: chat.totalMessagesSent,
      followUpSequence: chat.followUpSequence,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
    }));

    return {
      total: messages.length,
      active: messages.filter(m => m.status === 'ACTIVE').length,
      closed: messages.filter(m => m.status === 'CLOSED').length,
      replied: messages.filter(m => m.prospectRepliedAt).length,
      pendingFollowUp: messages.filter(m => m.status === 'ACTIVE' && !m.prospectRepliedAt && m.nextFollowUpDate).length,
      messages,
    };
  }
}

export const aiMessagingService = new AIMessagingService();
