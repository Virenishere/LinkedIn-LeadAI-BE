import { Request, Response } from 'express';
import { aiService } from './ai.service.js';
import { AuthRequest } from '../../middlewares/auth.middleware.js';

/**
 * AI Controller
 * Handles AI-powered operations for LinkedIn messaging and prospect analysis
 */

/**
 * POST /api/v1/ai/analyze-profile
 * Analyze prospect profile with AI
 */
export async function analyzeProfile(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { prospectId } = req.body;

    if (!prospectId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectId is required',
      });
    }

    const analysis = await aiService.analyzeProfile(prospectId, tenantId);

    res.json({
      success: true,
      data: analysis,
    });
  } catch (error: any) {
    console.error('Analyze profile error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to analyze profile',
    });
  }
}

/**
 * POST /api/v1/ai/generate-message
 * Generate personalized message with AI
 */
export async function generateMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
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

    // Get prospect data
    const { prisma } = await import('../../db/prisma/client.js');
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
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

    res.json({
      success: true,
      data: { message },
    });
  } catch (error: any) {
    console.error('Generate message error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to generate message',
    });
  }
}

/**
 * POST /api/v1/ai/analyze-reply
 * Analyze prospect reply sentiment
 */
export async function analyzeReply(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { replyText } = req.body;

    if (!replyText) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'replyText is required',
      });
    }

    const analysis = await aiService.analyzeReply(replyText, tenantId);

    res.json({
      success: true,
      data: analysis,
    });
  } catch (error: any) {
    console.error('Analyze reply error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to analyze reply',
    });
  }
}

/**
 * POST /api/v1/ai/batch-analyze
 * Batch analyze multiple prospects
 */
export async function batchAnalyze(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { prospectIds } = req.body;

    if (!prospectIds || !Array.isArray(prospectIds)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'prospectIds (array) is required',
      });
    }

    const results = await aiService.batchAnalyzeProfiles(prospectIds, tenantId);

    res.json({
      success: true,
      data: results,
    });
  } catch (error: any) {
    console.error('Batch analyze error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to batch analyze',
    });
  }
}

/**
 * POST /api/v1/ai/analyze-conversation
 * Analyze entire conversation history and provide insights
 */
export async function analyzeConversation(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { chatId } = req.body;

    if (!chatId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatId is required',
      });
    }

    const analysis = await aiService.analyzeConversation(chatId, tenantId);

    res.json({
      success: true,
      data: analysis,
    });
  } catch (error: any) {
    console.error('Analyze conversation error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to analyze conversation',
    });
  }
}

/**
 * POST /api/v1/ai/generate-reply
 * Generate AI reply based on conversation context
 */
export const generateReply = async (req: Request, res: Response) => {
  try {
    // ✅ SAFE GUARD
    if (!req.body) {
      return res.status(400).json({
        success: false,
        error: 'Request body is missing',
      });
    }

    const { chatId, tone, additionalContext } = req.body;
    const tenantId = req.user?.tenantId;

    if (!chatId) {
      return res.status(400).json({
        success: false,
        error: 'chatId is required',
      });
    }

    if (!tenantId) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized',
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
};
/**
 * POST /api/v1/ai/scrape-all-conversations
 * Scrape and analyze all conversations for a user
 */
export async function scrapeAllConversations(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { limit = 100 } = req.body;

    // Validate limit
    if (typeof limit !== 'number' || limit < 1 || limit > 500) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'limit must be a number between 1 and 500',
      });
    }

    const result = await aiService.scrapeAndAnalyzeAllConversations(tenantId, limit);

    res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Scrape all conversations error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to scrape conversations',
    });
  }
}

/**
 * POST /api/v1/ai/batch-generate-replies
 * Generate AI replies for multiple conversations
 */
export async function batchGenerateReplies(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { chatIds, tone = 'PROFESSIONAL' } = req.body;

    if (!chatIds || !Array.isArray(chatIds)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatIds (array) is required',
      });
    }

    if (chatIds.length === 0) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatIds array must not be empty',
      });
    }

    if (chatIds.length > 50) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Maximum 50 conversations can be processed at once',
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

        results.push({
          chatId,
          success: true,
          reply,
        });

        // Small delay to avoid rate limits
        await new Promise((resolve) => setTimeout(resolve, 500));
      } catch (error: any) {
        results.push({
          chatId,
          success: false,
          error: error.message,
        });
      }
    }

    res.json({
      success: true,
      data: {
        total: chatIds.length,
        successful: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
        results,
      },
    });
  } catch (error: any) {
    console.error('Batch generate replies error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to batch generate replies',
    });
  }
}

/**
 * GET /api/v1/ai/conversation-insights/:chatId
 * Get cached conversation insights if available
 */
export async function getConversationInsights(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { chatId } = req.params;

    if (!chatId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatId is required',
      });
    }

    // Check if we have cached insights
    const { prisma } = await import('../../db/prisma/client.js');

    // This assumes you have a conversationInsights table - optional
    // If not, just return 404 and let frontend request analysis
    const cachedInsights = await prisma.conversationInsight
      ?.findFirst({
        where: {
          chatId,
          tenantId,
        },
        orderBy: {
          createdAt: 'desc',
        },
      })
      .catch(() => null);

    if (cachedInsights) {
      res.json({
        success: true,
        data: {
          cached: true,
          insights: cachedInsights,
        },
      });
    } else {
      res.status(404).json({
        success: false,
        message: 'No cached insights found. Request analysis first.',
      });
    }
  } catch (error: any) {
    console.error('Get conversation insights error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get conversation insights',
    });
  }
}

/**
 * POST /api/v1/ai/suggest-followup
 * Get AI suggestions for follow-up timing and content
 */
export async function suggestFollowup(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { chatId } = req.body;

    if (!chatId) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'chatId is required',
      });
    }

    const suggestion = await aiService.suggestFollowup(chatId, tenantId);

    res.json({
      success: true,
      data: suggestion,
    });
  } catch (error: any) {
    console.error('Suggest followup error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to suggest followup',
    });
  }
}

/**
 * POST /api/v1/ai/optimize-message
 * Optimize/improve an existing message draft
 */
export async function optimizeMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { message, tone = 'PROFESSIONAL', context } = req.body;

    if (!message) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'message is required',
      });
    }

    if (message.length > 2000) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'message must be under 2000 characters',
      });
    }

    const optimized = await aiService.optimizeMessage({
      message,
      tone,
      context,
      tenantId,
    });

    res.json({
      success: true,
      data: {
        original: message,
        optimized,
      },
    });
  } catch (error: any) {
    console.error('Optimize message error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to optimize message',
    });
  }
}

/**
 * GET /api/v1/ai/stats
 * Get AI usage statistics for the tenant
 */
export async function getAIStats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user!.tenantId;
    const { month } = req.query;

    const { prisma } = await import('../../db/prisma/client.js');

    const currentMonth = month
      ? new Date(month as string).toISOString().slice(0, 7)
      : new Date().toISOString().slice(0, 7);

    const usageLog = await prisma.usageLog.findUnique({
      where: {
        tenantId_resourceType_month: {
          tenantId,
          resourceType: 'AI_REQUEST',
          month: currentMonth,
        },
      },
    });

    res.json({
      success: true,
      data: {
        month: currentMonth,
        requests: usageLog?.count || 0,
        // Add more stats as needed
      },
    });
  } catch (error: any) {
    console.error('Get AI stats error:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to get AI stats',
    });
  }
}
