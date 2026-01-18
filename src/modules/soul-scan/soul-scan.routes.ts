import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware.js';
import { prisma, withRetry } from '../../db/prisma/client.js';
import { linkedinService } from '../linkedin/linkedin.service.js';
import { updateDailyStats } from '../linkedin/linkedin-scraping.controller.js';
import type { ProspectStatus } from '../../types/prisma.js';
import { openai, aiConfig } from '../../config/openai.js';
import { 
  welcomeMessagePrompt, 
  WELCOME_MESSAGE_SYSTEM_PROMPT,
  type WelcomeMessageProspectData 
} from '../ai/prompts/welcome-message.js';
import { profileAnalysisPrompt } from '../ai/prompts/profile-analysis.js';

const router = Router();

// All routes require authentication
router.use(authMiddleware());

/**
 * GET /api/v1/soul-scan/prospect/:prospectId
 * Get soul scan data (analysis + message) for a single prospect
 * 
 * Params: prospectId
 * 
 * Returns: Prospect soul scan data including profile analysis and generated message
 */
router.get('/prospect/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Get prospect with soul scan data
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        position: true,
        location: true,
        avatarUrl: true,
        linkedInUrl: true,
        profileSummary: true,
        adjustedMessage1: true,
        status: true,
        connectionAcceptedAt: true,
        messagesGeneratedAt: true,
        sentFirstMessage: true,
        firstMessageSentAt: true,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found',
      });
    }

    return res.json({
      success: true,
      data: {
        prospect: {
          id: prospect.id,
          fullName: prospect.fullName,
          headline: prospect.headline,
          company: prospect.company,
          position: prospect.position,
          location: prospect.location,
          avatarUrl: prospect.avatarUrl,
          linkedInUrl: prospect.linkedInUrl,
          status: prospect.status,
          connectionAcceptedAt: prospect.connectionAcceptedAt,
          messagesGeneratedAt: prospect.messagesGeneratedAt,
          sentFirstMessage: prospect.sentFirstMessage,
          firstMessageSentAt: prospect.firstMessageSentAt,
        },
        analysis: prospect.profileSummary,
        message: prospect.adjustedMessage1,
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan] Error getting prospect soul scan data:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get soul scan data: ${error.message}`,
    });
  }
});

/**
 * GET /api/v1/soul-scan/pending
 * Get list of prospects with pending soul scan messages awaiting review
 * 
 * Query params:
 *   limit?: number (default: 50)
 *   offset?: number (default: 0)
 * 
 * Returns: Array of prospects with generated messages pending review
 */
router.get('/pending', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const offset = parseInt(req.query.offset as string) || 0;

    // Find prospects with generated messages pending review
    // Use withRetry to handle transient connection errors (e.g., SocketTimeout)
    const [prospects, total] = await Promise.all([
      withRetry(() => prisma.prospect.findMany({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
          reviewRequired: true,
          adjustedMessage1: { not: null },
          sentFirstMessage: false,
          firstMessageSentAt: null,
          hasReplied: false,
        },
        select: {
          id: true,
          fullName: true,
          headline: true,
          company: true,
          position: true,
          location: true,
          avatarUrl: true,
          adjustedMessage1: true,
          profileSummary: true,
          connectionAcceptedAt: true,
          messagesGeneratedAt: true,
          linkedInUrl: true,
        },
        orderBy: {
          messagesGeneratedAt: 'asc', // Oldest first
        },
        take: limit,
        skip: offset,
      })),
      withRetry(() => prisma.prospect.count({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
          reviewRequired: true,
          adjustedMessage1: { not: null },
          sentFirstMessage: false,
          firstMessageSentAt: null,
          hasReplied: false,
        },
      })),
    ]);

    return res.json({
      success: true,
      data: {
        prospects,
        total,
        limit,
        offset,
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error getting pending messages:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get pending messages: ${error.message}`,
    });
  }
});

/**
 * PUT /api/v1/soul-scan/message/:prospectId
 * Update the message for a prospect before sending
 * 
 * Params: prospectId
 * Body: { message: string }
 * 
 * Returns: Success confirmation with updated message
 */
router.put('/message/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    const { message } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Message is required and must be a non-empty string',
      });
    }

    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
        reviewRequired: true,
        sentFirstMessage: false,
        firstMessageSentAt: null,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found or already processed',
      });
    }

    // Update the message
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        adjustedMessage1: message.trim(),
      },
    });

    return res.json({
      success: true,
      message: 'Message updated successfully',
      data: {
        prospect: {
          id: prospect.id,
          fullName: prospect.fullName,
        },
        message: message.trim(),
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error updating message:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to update message: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/approve/:prospectId
 * Approve and send a pending soul scan message
 * 
 * Params: prospectId
 * Body (optional): { message?: string } - Custom message to send instead of stored one
 * 
 * Returns: Success confirmation with sent message details
 */
router.post('/approve/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    const { message: customMessage } = req.body; // Optional custom message
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Get prospect with all necessary data
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId, // Ensure tenant ownership
        reviewRequired: true,
        adjustedMessage1: { not: null },
        sentFirstMessage: false,
        firstMessageSentAt: null,
      },
      include: {
        linkedInAccount: true,
        connectionAutomation: {
          select: {
            id: true,
            tenantId: true,
          },
        },
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found or message already sent',
      });
    }

    // Use custom message if provided, otherwise use stored message
    const messageToSend = customMessage?.trim() || prospect.adjustedMessage1;
    
    if (!messageToSend) {
      return res.status(400).json({
        success: false,
        message: 'No message available to send',
      });
    }

    // Update stored message if custom message provided
    if (customMessage?.trim() && customMessage.trim() !== prospect.adjustedMessage1) {
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          adjustedMessage1: customMessage.trim(),
        },
      });
    }

    const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
    if (!attendeeId) {
      return res.status(400).json({
        success: false,
        message: 'No attendee ID found - cannot send message',
      });
    }

    if (!prospect.linkedInAccount?.unipileId) {
      return res.status(400).json({
        success: false,
        message: 'No active LinkedIn account',
      });
    }

    // Send the message via LinkedIn API
    console.log(`[Soul Scan Review] 📤 Sending approved message to ${prospect.fullName}...`);
    
    try {
      await linkedinService.sendMessageToConnectedUser({
        tenantId: prospect.tenantId,
        linkedinProfileId: attendeeId,
        message: messageToSend,
      });

      // Update prospect status - use updateMany to prevent race conditions
      const updateResult = await prisma.prospect.updateMany({
        where: { 
          id: prospect.id,
          sentFirstMessage: false, // Only update if not already sent
          firstMessageSentAt: null,
        },
        data: {
          status: 'MESSAGE_1_SENT' as ProspectStatus,
          sentFirstMessage: true,
          firstMessageSentAt: new Date(),
          lastMessageAt: new Date(),
          reviewRequired: false, // Clear review flag
          messagesSentCount: { increment: 1 },
          totalMessageCount: { increment: 1 },
        },
      });
      
      if (updateResult.count === 0) {
        return res.status(409).json({
          success: false,
          message: 'Message was already sent (race condition prevented)',
        });
      }

      // Update automation stats
      if (prospect.connectionAutomationId) {
        await prisma.connectionAutomation.update({
          where: { id: prospect.connectionAutomationId },
          data: {
            welcomeMessagesSent: { increment: 1 },
          },
        });
      }

      // Track daily stats
      if (prospect.searchAutomationId) {
        await updateDailyStats(prospect.searchAutomationId, {
          firstMessagesSent: 1,
        });
      }

      console.log(`[Soul Scan Review] ✅ Message sent to ${prospect.fullName} 💫`);

      return res.json({
        success: true,
        message: 'Message sent successfully',
        data: {
          prospect: {
            id: prospect.id,
            fullName: prospect.fullName,
            headline: prospect.headline,
          },
          message: {
            content: messageToSend,
            sentAt: new Date().toISOString(),
          },
        },
      });
    } catch (sendError: any) {
      // Check if this is a "not connected" error
      const errorMessage = sendError.message || '';
      const isNotConnected = errorMessage.includes('not to be first degree') || 
                             errorMessage.includes('no_connection_with_recipient') ||
                             errorMessage.includes('422');
      
      if (isNotConnected) {
        // Mark as not connected so we don't retry
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: {
            status: 'CONNECTION_PENDING' as ProspectStatus,
            getRequest: 'Not actually connected - sync false positive',
            reviewRequired: false, // Clear review flag
          },
        });
      }

      throw sendError;
    }
  } catch (error: any) {
    console.error('[Soul Scan Review] Error approving message:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to send message: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/reject/:prospectId
 * Reject/skip a pending soul scan message
 * 
 * Params: prospectId
 * Body (optional): { reason?: string }
 * 
 * Returns: Success confirmation
 */
router.post('/reject/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    const { reason } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId, // Ensure tenant ownership
        reviewRequired: true,
        sentFirstMessage: false,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found or already processed',
      });
    }

    // Clear the review flag and optionally clear the generated message
    // This allows the cron to regenerate if needed, or user can manually send later
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        reviewRequired: false,
        // Optionally clear the message to allow regeneration
        // adjustedMessage1: null,
        // Or keep it for reference but mark as rejected
        notes: reason 
          ? `${prospect.notes || ''}\n[Soul Scan Rejected] ${reason}`.trim()
          : prospect.notes,
      },
    });

    console.log(`[Soul Scan Review] ❌ Message rejected for ${prospect.fullName}`);

    return res.json({
      success: true,
      message: 'Message rejected successfully',
      data: {
        prospect: {
          id: prospect.id,
          fullName: prospect.fullName,
        },
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error rejecting message:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to reject message: ${error.message}`,
    });
  }
});

/**
 * GET /api/v1/soul-scan/stats
 * Get statistics about pending soul scan messages
 * 
 * Returns: Statistics about pending, sent, and rejected messages
 */
router.get('/stats', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Use withRetry to handle transient connection errors (e.g., SocketTimeout)
    const [pending, sent, totalAccepted] = await Promise.all([
      // Pending review
      withRetry(() => prisma.prospect.count({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
          reviewRequired: true,
          adjustedMessage1: { not: null },
          sentFirstMessage: false,
          firstMessageSentAt: null,
        },
      })),
      // Already sent
      withRetry(() => prisma.prospect.count({
        where: {
          tenantId,
          sentFirstMessage: true,
          firstMessageSentAt: { not: null },
        },
      })),
      // Total accepted connections
      withRetry(() => prisma.prospect.count({
        where: {
          tenantId,
          status: 'ACCEPTED_REQUEST',
        },
      })),
    ]);

    return res.json({
      success: true,
      data: {
        pendingReview: pending,
        sent: sent,
        totalAccepted: totalAccepted,
      },
    });
  } catch (error: any) {
    console.error('[Soul Scan Review] Error getting stats:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to get stats: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/generate
 * Manually trigger soul scan message generation for eligible prospects
 * 
 * Query params:
 *   limit?: number (default: 10, max: 20)
 * 
 * Returns: Summary of prospects processed and messages generated
 */
router.post('/generate', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Check if AI is available
    if (!aiConfig.enabled || !openai) {
      return res.status(400).json({
        success: false,
        message: 'AI features not configured',
      });
    }

    const limit = Math.min(parseInt(req.query.limit as string) || 10, 20);

    // Find eligible prospects that need soul scan messages
    const eligibleProspects = await prisma.prospect.findMany({
      where: {
        tenantId,
        status: 'ACCEPTED_REQUEST',
        sentFirstMessage: false,
        hasReplied: false,
        firstMessageSentAt: null,
        reviewRequired: false,
        adjustedMessage1: null, // Only process if message not already generated
        linkedInAccountId: { not: null },
        OR: [
          { attendeeId: { not: null } },
          { attendeeProviderId: { not: null } },
          { linkedInId: { not: null } },
        ],
      },
      include: {
        linkedInAccount: {
          where: {
            isActive: true,
            status: 'OK',
          },
        },
        connectionAutomation: {
          select: {
            id: true,
            welcomeMessagePrompt: true,
          },
        },
      },
      orderBy: {
        connectionAcceptedAt: 'desc', // Process most recent first
      },
      take: limit,
    });

    if (eligibleProspects.length === 0) {
      return res.json({
        success: true,
        message: 'No eligible prospects found for soul scan message generation',
        data: {
          processed: 0,
          analyzed: 0,
          messagesGenerated: 0,
          failed: 0,
        },
      });
    }

    const results = {
      processed: 0,
      analyzed: 0,
      messagesGenerated: 0,
      failed: 0,
      errors: [] as string[],
    };

    // Process each prospect
    for (const prospect of eligibleProspects) {
      if (!prospect.linkedInAccount) {
        results.failed++;
        results.errors.push(`${prospect.fullName}: No active LinkedIn account`);
        continue;
      }

      results.processed++;

      try {
        // Step 1: Analyze profile if not already analyzed
        if (!prospect.profileSummary) {
          const profileData = {
            firstName: prospect.firstName,
            lastName: prospect.lastName,
            fullName: prospect.fullName,
            headline: prospect.headline ?? undefined,
            location: prospect.location ?? undefined,
            company: prospect.company ?? undefined,
            position: prospect.position ?? undefined,
            summary: prospect.summary ?? undefined,
            jobDescription: prospect.jobDescription ?? undefined,
          };

          const analysisPrompt = profileAnalysisPrompt(profileData);
          
          const analysisResponse = await openai.chat.completions.create({
            model: aiConfig.model,
            messages: [
              {
                role: 'system',
                content: 'You are an expert at analyzing LinkedIn profiles to understand a person\'s essence, communication style, and what makes them unique.',
              },
              {
                role: 'user',
                content: analysisPrompt,
              },
            ],
            temperature: 0.7,
            max_tokens: 800,
          });

          const analysisContent = analysisResponse.choices[0]?.message?.content?.trim() || '';
          
          if (analysisContent) {
            results.analyzed++;
            
            // Parse analysis (simplified - you may want to use the full parser from the cron)
            let fullSummary = analysisContent;
            
            // Update prospect with analysis
            await prisma.prospect.update({
              where: { id: prospect.id },
              data: {
                profileSummary: fullSummary,
                enrichedAt: new Date(),
              },
            });

            // Update prospect object for message generation
            prospect.profileSummary = fullSummary;
          }
        }

        // Step 2: Generate soul scan message
        const customPrompt = prospect.connectionAutomation?.welcomeMessagePrompt || undefined;
        
        // Helper to convert JsonArray to string[]
        const toStringArray = (value: any): string[] | undefined => {
          if (!value) return undefined;
          if (Array.isArray(value)) {
            return value.filter((item): item is string => typeof item === 'string');
          }
          if (typeof value === 'string') {
            return [value];
          }
          return undefined;
        };

        const prospectData: WelcomeMessageProspectData = {
          firstName: prospect.firstName,
          lastName: prospect.lastName,
          fullName: prospect.fullName,
          headline: prospect.headline || undefined,
          company: prospect.company || undefined,
          position: prospect.position || undefined,
          location: prospect.location || undefined,
          summary: prospect.summary || undefined,
          profileSummary: prospect.profileSummary || undefined,
          painPoints: toStringArray(prospect.painPoints),
          interests: toStringArray(prospect.interests),
        };

        const prompt = welcomeMessagePrompt(prospectData, customPrompt);

        const messageResponse = await openai.chat.completions.create({
          model: aiConfig.model,
          messages: [
            {
              role: 'system',
              content: WELCOME_MESSAGE_SYSTEM_PROMPT,
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.8,
          max_tokens: 300,
        });

        const generatedMessage = messageResponse.choices[0]?.message?.content?.trim() || '';

        if (!generatedMessage) {
          results.failed++;
          results.errors.push(`${prospect.fullName}: Failed to generate message`);
          continue;
        }

        // Step 3: Store message and mark as pending review
        const updateResult = await prisma.prospect.updateMany({
          where: { 
            id: prospect.id,
            sentFirstMessage: false,
            firstMessageSentAt: null,
            adjustedMessage1: null,
          },
          data: {
            adjustedMessage1: generatedMessage,
            reviewRequired: true, // Mark as pending review
            messagesGeneratedAt: new Date(),
          },
        });

        if (updateResult.count > 0) {
          results.messagesGenerated++;
        } else {
          results.failed++;
          results.errors.push(`${prospect.fullName}: Message already generated or sent`);
        }

      } catch (error: any) {
        console.error(`[Soul Scan Generate] Error processing ${prospect.fullName}:`, error.message);
        results.failed++;
        results.errors.push(`${prospect.fullName}: ${error.message}`);
      }
    }

    return res.json({
      success: true,
      message: `Processed ${results.processed} prospects: ${results.messagesGenerated} messages generated, ${results.failed} failed`,
      data: results,
    });

  } catch (error: any) {
    console.error('[Soul Scan Generate] Error:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to generate messages: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/regenerate/:prospectId
 * Regenerate soul scan message for a specific prospect
 * 
 * Params: prospectId
 * 
 * Returns: Success confirmation with regenerated message
 */
router.post('/regenerate/:prospectId', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    // Check if AI is available
    if (!aiConfig.enabled || !openai) {
      return res.status(400).json({
        success: false,
        message: 'AI features not configured',
      });
    }

    // Get prospect
    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
        status: 'ACCEPTED_REQUEST',
        sentFirstMessage: false,
        firstMessageSentAt: null,
      },
      include: {
        linkedInAccount: {
          where: {
            isActive: true,
            status: 'OK',
          },
        },
        connectionAutomation: {
          select: {
            id: true,
            welcomeMessagePrompt: true,
          },
        },
      },
    });

    if (!prospect) {
      return res.status(404).json({
        success: false,
        message: 'Prospect not found or already sent message',
      });
    }

    if (!prospect.linkedInAccount) {
      return res.status(400).json({
        success: false,
        message: 'No active LinkedIn account',
      });
    }

    try {
      // Step 1: Analyze profile if not already analyzed (or regenerate analysis)
      const profileData = {
        firstName: prospect.firstName,
        lastName: prospect.lastName,
        fullName: prospect.fullName,
        headline: prospect.headline ?? undefined,
        location: prospect.location ?? undefined,
        company: prospect.company ?? undefined,
        position: prospect.position ?? undefined,
        summary: prospect.summary ?? undefined,
        jobDescription: prospect.jobDescription ?? undefined,
      };

      const analysisPrompt = profileAnalysisPrompt(profileData);
      
      const analysisResponse = await openai.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: 'You are an expert at analyzing LinkedIn profiles to understand a person\'s essence, communication style, and what makes them unique.',
          },
          {
            role: 'user',
            content: analysisPrompt,
          },
        ],
        temperature: 0.7,
        max_tokens: 800,
      });

      const analysisContent = analysisResponse.choices[0]?.message?.content?.trim() || '';
      const fullSummary = analysisContent;

      // Step 2: Generate new soul scan message
      const customPrompt = prospect.connectionAutomation?.welcomeMessagePrompt || undefined;
      
      // Helper to convert JsonArray to string[]
      const toStringArray = (value: any): string[] | undefined => {
        if (!value) return undefined;
        if (Array.isArray(value)) {
          return value.filter((item): item is string => typeof item === 'string');
        }
        if (typeof value === 'string') {
          return [value];
        }
        return undefined;
      };

      const prospectData: WelcomeMessageProspectData = {
        firstName: prospect.firstName,
        lastName: prospect.lastName,
        fullName: prospect.fullName,
        headline: prospect.headline || undefined,
        company: prospect.company || undefined,
        position: prospect.position || undefined,
        location: prospect.location || undefined,
        summary: prospect.summary || undefined,
        profileSummary: fullSummary || undefined,
        painPoints: toStringArray(prospect.painPoints),
        interests: toStringArray(prospect.interests),
      };

      const prompt = welcomeMessagePrompt(prospectData, customPrompt);

      const messageResponse = await openai.chat.completions.create({
        model: aiConfig.model,
        messages: [
          {
            role: 'system',
            content: WELCOME_MESSAGE_SYSTEM_PROMPT,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.8,
        max_tokens: 300,
      });

      const generatedMessage = messageResponse.choices[0]?.message?.content?.trim() || '';

      if (!generatedMessage) {
        return res.status(500).json({
          success: false,
          message: 'Failed to generate message',
        });
      }

      // Step 3: Update prospect with new analysis and message
      await prisma.prospect.update({
        where: { id: prospect.id },
        data: {
          profileSummary: fullSummary,
          adjustedMessage1: generatedMessage,
          reviewRequired: true,
          messagesGeneratedAt: new Date(),
        },
      });

      return res.json({
        success: true,
        message: 'Message regenerated successfully',
        data: {
          prospect: {
            id: prospect.id,
            fullName: prospect.fullName,
          },
          analysis: fullSummary,
          message: generatedMessage,
        },
      });

    } catch (error: any) {
      console.error(`[Soul Scan Regenerate] Error processing ${prospect.fullName}:`, error.message);
      return res.status(500).json({
        success: false,
        message: `Failed to regenerate message: ${error.message}`,
      });
    }
  } catch (error: any) {
    console.error('[Soul Scan Regenerate] Error:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to regenerate message: ${error.message}`,
    });
  }
});

/**
 * POST /api/v1/soul-scan/bulk-approve
 * Approve and send multiple pending soul scan messages at once
 * 
 * Body: { prospectIds: string[], messages?: { [prospectId: string]: string } }
 * 
 * Returns: Summary of sent messages
 */
router.post('/bulk-approve', async (req, res) => {
  try {
    const tenantId = (req as any).user?.tenantId;
    const { prospectIds, messages } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({
        success: false,
        message: 'Tenant ID not found',
      });
    }

    if (!prospectIds || !Array.isArray(prospectIds) || prospectIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'prospectIds array is required and must not be empty',
      });
    }

    // Limit bulk operations for safety
    if (prospectIds.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Cannot process more than 50 prospects at once',
      });
    }

    const results = {
      sent: 0,
      failed: 0,
      errors: [] as string[],
      details: [] as Array<{ prospectId: string; success: boolean; prospectName?: string; error?: string }>,
    };

    // Process each prospect
    for (const prospectId of prospectIds) {
      try {
        // Get prospect
        const prospect = await prisma.prospect.findFirst({
          where: {
            id: prospectId,
            tenantId,
            reviewRequired: true,
            adjustedMessage1: { not: null },
            sentFirstMessage: false,
            firstMessageSentAt: null,
          },
          include: {
            linkedInAccount: true,
            connectionAutomation: {
              select: {
                id: true,
                tenantId: true,
              },
            },
          },
        });

        if (!prospect) {
          results.failed++;
          results.errors.push(`${prospectId}: Prospect not found or already processed`);
          results.details.push({
            prospectId,
            success: false,
            error: 'Prospect not found or already processed',
          });
          continue;
        }

        // Use custom message if provided, otherwise use stored message
        const messageToSend = (messages && messages[prospectId]?.trim()) || prospect.adjustedMessage1;
        
        if (!messageToSend) {
          results.failed++;
          results.errors.push(`${prospect.fullName}: No message available`);
          results.details.push({
            prospectId,
            success: false,
            prospectName: prospect.fullName,
            error: 'No message available',
          });
          continue;
        }

        // Update stored message if custom message provided
        if (messages && messages[prospectId]?.trim() && messages[prospectId].trim() !== prospect.adjustedMessage1) {
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              adjustedMessage1: messages[prospectId].trim(),
            },
          });
        }

        const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
        if (!attendeeId) {
          results.failed++;
          results.errors.push(`${prospect.fullName}: No attendee ID found`);
          results.details.push({
            prospectId,
            success: false,
            prospectName: prospect.fullName,
            error: 'No attendee ID found',
          });
          continue;
        }

        if (!prospect.linkedInAccount?.unipileId) {
          results.failed++;
          results.errors.push(`${prospect.fullName}: No active LinkedIn account`);
          results.details.push({
            prospectId,
            success: false,
            prospectName: prospect.fullName,
            error: 'No active LinkedIn account',
          });
          continue;
        }

        // Send the message
        await linkedinService.sendMessageToConnectedUser({
          tenantId: prospect.tenantId,
          linkedinProfileId: attendeeId,
          message: messageToSend,
        });

        // Update prospect status
        const updateResult = await prisma.prospect.updateMany({
          where: { 
            id: prospect.id,
            sentFirstMessage: false,
            firstMessageSentAt: null,
          },
          data: {
            status: 'MESSAGE_1_SENT' as ProspectStatus,
            sentFirstMessage: true,
            firstMessageSentAt: new Date(),
            lastMessageAt: new Date(),
            reviewRequired: false,
            messagesSentCount: { increment: 1 },
            totalMessageCount: { increment: 1 },
          },
        });

        if (updateResult.count === 0) {
          results.failed++;
          results.errors.push(`${prospect.fullName}: Message was already sent`);
          results.details.push({
            prospectId,
            success: false,
            prospectName: prospect.fullName,
            error: 'Message was already sent',
          });
          continue;
        }

        // Update automation stats
        if (prospect.connectionAutomationId) {
          await prisma.connectionAutomation.update({
            where: { id: prospect.connectionAutomationId },
            data: {
              welcomeMessagesSent: { increment: 1 },
            },
          });
        }

        // Track daily stats
        if (prospect.searchAutomationId) {
          await updateDailyStats(prospect.searchAutomationId, {
            firstMessagesSent: 1,
          });
        }

        results.sent++;
        results.details.push({
          prospectId,
          success: true,
          prospectName: prospect.fullName,
        });

      } catch (error: any) {
        results.failed++;
        const errorMessage = error.message || 'Unknown error';
        results.errors.push(`${prospectId}: ${errorMessage}`);
        results.details.push({
          prospectId,
          success: false,
          error: errorMessage,
        });
      }
    }

    return res.json({
      success: true,
      message: `Bulk send complete: ${results.sent} sent, ${results.failed} failed`,
      data: results,
    });

  } catch (error: any) {
    console.error('[Soul Scan Review] Error in bulk approve:', error.message);
    return res.status(500).json({
      success: false,
      message: `Failed to bulk approve: ${error.message}`,
    });
  }
});

export default router;

