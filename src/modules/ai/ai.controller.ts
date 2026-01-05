import { Request, Response } from 'express';
import { aiService } from './ai.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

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
