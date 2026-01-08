import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { linkedInBrowserMessengerService } from '../linkedin/linkedin-browser-messenger.service.js';
import { welcomeMessageGeneratorService } from '../linkedin/welcome-message-generator.service.js';
import { prisma } from '../../db/prisma/client.js';

/**
 * POST /api/v1/messages/send-browser
 * Send a first-time message using browser automation (Playwright)
 * 
 * Use this endpoint when:
 * - Sending a message to a new connection (first message)
 * - Unipile API returns 404 (no existing conversation)
 * - Starting a new conversation
 */
export async function sendBrowserMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const { profileUrl, profileId, message, generateAI } = req.body;

    // Validation
    if (!profileUrl && !profileId) {
      return res.status(400).json({
        success: false,
        error: 'profileUrl or profileId is required',
      });
    }

    if (!message && !generateAI) {
      return res.status(400).json({
        success: false,
        error: 'message is required (or set generateAI=true to generate automatically)',
      });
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
      return res.status(404).json({
        success: false,
        error: 'No active LinkedIn account found. Please connect your LinkedIn account first.',
      });
    }

    // If profileId provided, try to get prospect details (optional - not required)
    let finalProfileUrl = profileUrl;
    let finalMessage = message;
    let prospectName = 'there'; // Default name for AI messages if prospect not found

    // Check if this is a Sales Navigator URL
    const isSalesNavUrl = profileUrl?.includes('/sales/lead/') || profileUrl?.includes('/sales/');
    
    // Extract Sales Navigator ID from URL if present
    let salesNavId: string | null = null;
    if (isSalesNavUrl && profileUrl) {
      const match = profileUrl.match(/\/sales\/lead\/([^\/\?]+)/);
      salesNavId = match ? match[1] : null;
      console.log(`🎯 [Browser Message] Detected Sales Navigator URL with ID: ${salesNavId}`);
    }

    if (profileId || salesNavId) {
      // Try to find prospect in database by multiple criteria
      // Match by: LinkedIn ID, Sales Nav ID, or URL
      const searchId = salesNavId || profileId;
      
      const prospect = await prisma.prospect.findFirst({
        where: {
          tenantId,
          OR: [
            { linkedInId: searchId },
            { linkedInId: profileId }, // Also try profileId if different
            { linkedInUrl: { contains: searchId || '' } },
            { linkedInUrl: { contains: profileId || '' } },
            // If we have Sales Nav URL, also try matching by URL
            ...(profileUrl ? [{ linkedInUrl: profileUrl }] : []),
          ],
        },
      });

      if (prospect) {
        // Prospect found - use their data for AI message generation ONLY
        // IMPORTANT: Do NOT override finalProfileUrl - always use the one from request
        prospectName = prospect.fullName || prospectName;

        // Generate AI message if requested
        if (generateAI) {
          console.log(`🤖 Generating AI welcome message for: ${prospect.fullName}`);
          finalMessage = await welcomeMessageGeneratorService.generateWelcomeMessage({
            prospectName: prospect.fullName,
            prospectHeadline: prospect.headline || undefined,
            prospectCompany: prospect.company || undefined,
            prospectLocation: prospect.location || undefined,
            profileSummary: prospect.profileSummary || undefined,
          });
          console.log(`✅ AI message generated: ${finalMessage}`);
        }
      } else {
        // Prospect not found - still allow sending, but construct profile URL from profileId
        console.log(`⚠️ Prospect not found for profileId: ${profileId}, but continuing with browser automation`);
        
        // If no profileUrl provided, try to construct it from profileId
        if (!finalProfileUrl && profileId) {
          // LinkedIn profile IDs (ACo...) can be used to construct URL
          // But we need the public identifier, so we'll need profileUrl from frontend
          // For now, log a warning
          console.warn(`⚠️ No profileUrl provided and prospect not found. Cannot construct URL from profileId alone.`);
        }

        // Generate AI message if requested (with limited info)
        if (generateAI) {
          console.log(`🤖 Generating AI welcome message (prospect not in database)`);
          // Use a generic message since we don't have prospect details
          finalMessage = await welcomeMessageGeneratorService.generateWelcomeMessage({
            prospectName: 'there', // Generic greeting
          });
          console.log(`✅ AI message generated: ${finalMessage}`);
        }
      }
    } else if (generateAI && !message) {
      // profileId not provided but AI requested - generate generic message
      finalMessage = await welcomeMessageGeneratorService.generateWelcomeMessage({
        prospectName: 'there',
      });
    }

    // Validate we have what we need
    if (!finalProfileUrl) {
      return res.status(400).json({
        success: false,
        error: 'profileUrl is required. Please provide profileUrl in the request, or ensure the prospect exists in the database.',
        hint: 'If you have profileId but no profileUrl, please also send profileUrl in the request body.',
      });
    }

    if (!finalMessage) {
      return res.status(400).json({
        success: false,
        error: 'Could not generate or find message to send',
      });
    }

    // Send message using browser automation
    // IMPORTANT: Use the exact profileUrl from the request
    console.log('🌐 Sending message via browser automation...');
    console.log(`📍 Target profile URL: ${finalProfileUrl}`);
    console.log(`💬 Message: ${finalMessage?.substring(0, 50)}...`);
    
    const result = await linkedInBrowserMessengerService.sendMessage({
      tenantId,
      linkedInAccountId: linkedInAccount.id,
      profileUrl: finalProfileUrl, // Use exact URL from request
      message: finalMessage!,
    });

    // Update prospect if found (optional - don't fail if not found)
    if (profileId) {
      try {
        const prospect = await prisma.prospect.findFirst({
          where: {
            tenantId,
            OR: [
              { linkedInId: profileId },
              { linkedInUrl: { contains: profileId } },
            ],
          },
        });
        
        if (prospect) {
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: { lastMessageAt: new Date() },
          });
          console.log(`✅ Updated prospect lastMessageAt for: ${prospect.fullName}`);
        } else {
          console.log(`ℹ️ Prospect not found for profileId: ${profileId}, skipping database update`);
        }
      } catch (updateError) {
        console.warn('Could not update prospect lastMessageAt:', updateError);
        // Don't fail the request if update fails
      }
    }

    return res.json({
      success: true,
      data: {
        method: 'browser',
        messageId: result.messageId,
        profileUrl: finalProfileUrl,
        message: finalMessage,
        generatedByAI: !!generateAI,
      },
      message: 'Message sent successfully via browser automation',
    });
  } catch (error: any) {
    console.error('❌ Browser message send error:', error);
    
    // Check for specific errors
    const errorMessage = error?.message || 'Failed to send message';
    const errorString = String(errorMessage).toLowerCase();

    if (errorString.includes('no linkedin session found') || 
        errorString.includes('session expired') || 
        errorString.includes('session invalid') ||
        errorString.includes('redirected to login') ||
        errorString.includes('li_at cookie not found')) {
      return res.status(401).json({
        success: false,
        error: 'LinkedIn session expired or not found',
        message: 'Your LinkedIn session has expired or was not found. Please setup your session again.',
        solution: {
          endpoint: 'POST /api/v1/unipile/linkedin/setup-session',
          description: 'This will open a browser window for you to log in to LinkedIn. Your session will be saved for future use.',
          steps: [
            '1. Call POST /api/v1/unipile/linkedin/setup-session with your linkedInAccountId',
            '2. A browser window will open',
            '3. Log in to LinkedIn manually',
            '4. Your session will be saved automatically',
            '5. Try sending the message again',
          ],
        },
      });
    }

    if (errorString.includes('message button not found')) {
      return res.status(400).json({
        success: false,
        error: 'Cannot send message to this profile',
        message: 'The user might not be a connection, or messaging is disabled for their profile.',
      });
    }

    return res.status(500).json({
      success: false,
      error: errorMessage,
    });
  }
}

/**
 * POST /api/v1/messages/send-welcome-batch
 * Send AI-generated welcome messages to multiple new connections
 */
export async function sendWelcomeBatch(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
    }

    const { profileIds, customPrompt } = req.body;

    if (!Array.isArray(profileIds) || profileIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'profileIds array is required',
      });
    }

    // Get LinkedIn account
    const linkedInAccount = await prisma.linkedInAccount.findFirst({
      where: {
        tenantId,
        isActive: true,
        status: 'OK',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!linkedInAccount) {
      return res.status(404).json({
        success: false,
        error: 'No active LinkedIn account found.',
      });
    }

    // Get prospects
    const prospects = await prisma.prospect.findMany({
      where: {
        tenantId,
        OR: profileIds.map((id: string) => ({
          OR: [
            { linkedInId: id },
            { linkedInUrl: { contains: id } },
          ],
        })),
      },
    });

    if (prospects.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No prospects found for provided profileIds',
      });
    }

    const results = [];

    for (const prospect of prospects) {
      try {
        // Generate AI message
        const message = await welcomeMessageGeneratorService.generateWelcomeMessage({
          prospectName: prospect.fullName,
          prospectHeadline: prospect.headline || undefined,
          prospectCompany: prospect.company || undefined,
          prospectLocation: prospect.location || undefined,
          profileSummary: prospect.profileSummary || undefined,
          customPrompt,
        });

        // Send via browser
        await linkedInBrowserMessengerService.sendMessage({
          tenantId,
          linkedInAccountId: linkedInAccount.id,
          profileUrl: prospect.linkedInUrl,
          message,
        });

        // Update prospect
        await prisma.prospect.update({
          where: { id: prospect.id },
          data: { lastMessageAt: new Date() },
        });

        results.push({
          profileId: prospect.linkedInId || prospect.id,
          name: prospect.fullName,
          success: true,
          message,
        });

        // Delay between messages (1-3 seconds)
        await new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 2000));
      } catch (error: any) {
        console.error(`❌ Failed to send to ${prospect.fullName}:`, error.message);
        results.push({
          profileId: prospect.linkedInId || prospect.id,
          name: prospect.fullName,
          success: false,
          error: error.message,
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    const failedCount = results.length - successCount;

    return res.json({
      success: true,
      data: {
        total: results.length,
        successful: successCount,
        failed: failedCount,
        results,
      },
      message: `Sent ${successCount} messages successfully, ${failedCount} failed`,
    });
  } catch (error: any) {
    console.error('❌ Batch welcome message error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to send batch messages',
    });
  }
}

/**
 * GET /api/v1/messages/browser-session-status
 * Check if LinkedIn browser session is available
 */
export async function checkBrowserSessionStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Tenant not found in token',
      });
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
      return res.status(404).json({
        success: false,
        error: 'No active LinkedIn account found',
        hasSession: false,
      });
    }

    // Check if cookies exist
    const cookieRow = await prisma.linkedInCookies.findFirst({
      where: { 
        linkedInAccountId: linkedInAccount.id, 
        isActive: true 
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!cookieRow?.cookies) {
      return res.json({
        success: true,
        hasSession: false,
        message: 'No LinkedIn session found. Please setup session using POST /api/v1/unipile/linkedin/setup-session',
        setupEndpoint: '/api/v1/unipile/linkedin/setup-session',
      });
    }

    const cookies = Array.isArray(cookieRow.cookies) ? cookieRow.cookies : [];
    const hasLiAt = cookies.some((cookie: any) => cookie.name === 'li_at');
    const cookieCount = cookies.length;

    return res.json({
      success: true,
      hasSession: hasLiAt,
      sessionDetails: {
        linkedInAccountId: linkedInAccount.id,
        cookieCount,
        hasLiAtCookie: hasLiAt,
        lastUpdated: cookieRow.updatedAt || cookieRow.createdAt,
      },
      message: hasLiAt 
        ? 'LinkedIn session is active and ready to use'
        : 'LinkedIn session found but li_at cookie is missing. Please setup session again.',
      setupEndpoint: hasLiAt ? null : '/api/v1/unipile/linkedin/setup-session',
    });
  } catch (error: any) {
    console.error('❌ Check browser session status error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to check session status',
    });
  }
}
