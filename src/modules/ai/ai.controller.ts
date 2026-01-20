import { Request, Response } from 'express';
import { aiService } from './ai.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import {
  triggerMessageGeneration,
  generateMessagesForProspect,
  getProspectsPendingMessageGeneration,
  getProspectsReadyToSend,
} from '../../crons/process-ai-message-generation.js';

/**
 * AI Controller
 * Handles AI-powered operations for LinkedIn messaging and prospect analysis
 */

/**
 * POST /api/v1/ai/analyze-profile
 */
export async function analyzeProfile(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { prospectId } = req.body;

    if (!prospectId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectId is required',
      });
    }

    const analysis = await aiService.analyzeProfile(prospectId, tenantId);

    return res.json({
      success: true,
      data: analysis,
    });
  } catch (error: any) {
    console.error('Analyze profile error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to analyze profile',
    });
  }
}

/**
 * POST /api/v1/ai/generate-message
 */
export async function generateMessage(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { prospectId, sequence, tone, previousMessages } = req.body;

    if (!prospectId || !sequence) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectId and sequence are required',
      });
    }

    if (![1, 2, 3].includes(sequence)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'sequence must be 1, 2, or 3',
      });
    }

    const { prisma } = await import('../../db/prisma/client.js');

    const prospect = await prisma.prospect.findFirst({
      where: {
        id: prospectId,
        tenantId,
      },
    });

    if (!prospect) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Prospect not found',
      });
    }

    const message = await aiService.generateMessage(
      {
        sequence,
        prospectData: {
          firstName: prospect.firstName,
          lastName: prospect.lastName,
          fullName: prospect.fullName,
          company: prospect.company ?? undefined,
          position: prospect.position ?? undefined,
        },
        tone: tone || 'PROFESSIONAL',
        previousMessages,
      },
      tenantId,
    );

    return res.json({
      success: true,
      data: { message },
    });
  } catch (error: any) {
    console.error('Generate message error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to generate message',
    });
  }
}

/**
 * POST /api/v1/ai/analyze-reply
 */
export async function analyzeReply(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { replyText } = req.body;

    if (!replyText) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'replyText is required',
      });
    }

    const analysis = await aiService.analyzeReply(replyText, tenantId);

    return res.json({
      success: true,
      data: analysis,
    });
  } catch (error: any) {
    console.error('Analyze reply error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to analyze reply',
    });
  }
}

/**
 * POST /api/v1/ai/batch-analyze
 */
export async function batchAnalyze(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { prospectIds } = req.body;

    if (!Array.isArray(prospectIds)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectIds (array) is required',
      });
    }

    const results = await aiService.batchAnalyzeProfiles(prospectIds, tenantId);

    return res.json({
      success: true,
      data: results,
    });
  } catch (error: any) {
    console.error('Batch analyze error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to batch analyze',
    });
  }
}

/**
 * POST /api/v1/ai/analyze-conversation
 */
export async function analyzeConversation(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { chatId } = req.body;

    if (!chatId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatId is required',
      });
    }

    const analysis = await aiService.analyzeConversation(chatId, tenantId);

    return res.json({
      success: true,
      data: analysis,
    });
  } catch (error: any) {
    console.error('Analyze conversation error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to analyze conversation',
    });
  }
}

/**
 * POST /api/v1/ai/generate-reply
 */
export async function generateReply(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const { chatId, tone, additionalContext } = req.body;

    if (!chatId) {
      return res.status(400).json({
        success: false,
        error: 'chatId is required',
      });
    }

    const reply = await aiService.generateReply({
      chatId,
      tenantId,
      tone,
      additionalContext,
    });

    return res.status(200).json({
      success: true,
      data: reply,
    });
  } catch (error: any) {
    console.error('Generate reply error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to generate AI reply',
    });
  }
}

/**
 * POST /api/v1/ai/scrape-all-conversations
 */
export async function scrapeAllConversations(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { limit = 100 } = req.body;

    if (typeof limit !== 'number' || limit < 1 || limit > 500) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'limit must be between 1 and 500',
      });
    }

    const result = await aiService.scrapeAndAnalyzeAllConversations(
      tenantId,
      limit,
    );

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Scrape all conversations error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to scrape conversations',
    });
  }
}

/**
 * POST /api/v1/ai/batch-generate-replies
 */
export async function batchGenerateReplies(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { chatIds, tone = 'PROFESSIONAL' } = req.body;

    if (!Array.isArray(chatIds) || chatIds.length === 0) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatIds must be a non-empty array',
      });
    }

    const results = [];

    for (const chatId of chatIds) {
      try {
        const reply = await aiService.generateReply({
          chatId,
          tenantId,
          tone,
        });

        results.push({ chatId, success: true, reply });
        await new Promise((r) => setTimeout(r, 500));
      } catch (error: any) {
        results.push({ chatId, success: false, error: error.message });
      }
    }

    return res.json({
      success: true,
      data: results,
    });
  } catch (error: any) {
    console.error('Batch generate replies error:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to batch generate replies',
    });
  }
}

// ============================================================================
// STEP 7: AI Message Generation Endpoints
// ============================================================================

/**
 * POST /api/v1/ai/step7/trigger
 * Manually trigger Step 7 message generation for all pending prospects
 */
export async function triggerStep7MessageGeneration(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    console.log('[Step 7 API] Manual trigger requested');
    const result = await triggerMessageGeneration();

    return res.json({
      success: result.success,
      message: result.message,
      data: result.results,
    });
  } catch (error: any) {
    console.error('Step 7 trigger error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to trigger message generation',
    });
  }
}

/**
 * POST /api/v1/ai/step7/generate/:prospectId
 * Generate messages for a single prospect
 */
export async function generateStep7MessagesForProspect(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const { prospectId } = req.params;

    if (!prospectId) {
      return res.status(400).json({
        success: false,
        error: 'prospectId is required',
      });
    }

    const result = await generateMessagesForProspect(prospectId, tenantId);

    if (!result.success) {
      return res.status(400).json(result);
    }

    return res.json(result);
  } catch (error: any) {
    console.error('Step 7 generate error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to generate messages',
    });
  }
}

/**
 * GET /api/v1/ai/step7/pending
 * Get prospects pending message generation (Step 7)
 */
export async function getStep7PendingProspects(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await getProspectsPendingMessageGeneration(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Step 7 pending error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to get pending prospects',
    });
  }
}

/**
 * GET /api/v1/ai/step7/ready-to-send
 * Get prospects with generated messages ready to send
 */
export async function getStep7ReadyToSend(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const result = await getProspectsReadyToSend(tenantId, limit);

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Step 7 ready-to-send error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to get ready-to-send prospects',
    });
  }
}

/**
 * POST /api/v1/ai/generate-keywords
 * Generate AI keywords based on partner types for LinkedIn targeting
 *
 * Body: {
 *   partnerTypes: string[]
 * }
 *
 * Returns: { success: true, data: { keywords: string[] } }
 */
export async function generateKeywords(req: Request, res: Response) {
  try {
    const authReq = req as AuthRequest;
    const tenantId = authReq.user?.tenantId;

    if (!tenantId) {
      return res.status(401).json({ 
        success: false,
        error: 'Unauthorized' 
      });
    }

    const { partnerTypes } = req.body;

    if (!partnerTypes || !Array.isArray(partnerTypes) || partnerTypes.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Bad Request',
        message: 'partnerTypes must be a non-empty array',
      });
    }

    const { keywords, industries } = await aiService.generateKeywords(partnerTypes, tenantId);

    return res.json({
      success: true,
      data: {
        keywords,
        industries,
      },
    });
  } catch (error: any) {
    console.error('Generate keywords error:', error);
    return res.status(500).json({
      success: false,
      error: 'Internal Server Error',
      message: error.message || 'Failed to generate keywords',
    });
  }
}
