// import { Request, Response } from 'express';
// import { aiService } from './ai.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * AI Controller
//  * Handles AI-powered operations
//  */

// /**
//  * POST /api/v1/ai/analyze-profile
//  * Analyze prospect profile with AI
//  */
// export async function analyzeProfile(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectId } = req.body;

//     if (!prospectId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'prospectId is required',
//       });
//     }

//     const analysis = await aiService.analyzeProfile(prospectId, tenantId);

//     res.json({
//       success: true,
//       data: analysis,
//     });
//   } catch (error: any) {
//     console.error('Analyze profile error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to analyze profile',
//     });
//   }
// }

// /**
//  * POST /api/v1/ai/generate-message
//  * Generate personalized message with AI
//  */
// export async function generateMessage(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectId, sequence, tone, previousMessages } = req.body;

//     if (!prospectId || !sequence) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'prospectId and sequence are required',
//       });
//     }

//     if (![1, 2, 3].includes(sequence)) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'sequence must be 1, 2, or 3',
//       });
//     }

//     // Get prospect data
//     const { prisma } = await import('../../db/prisma/client.js');
//     const prospect = await prisma.prospect.findFirst({
//       where: { id: prospectId, tenantId },
//     });

//     if (!prospect) {
//       return res.status(404).json({
//         error: 'Not Found',
//         message: 'Prospect not found',
//       });
//     }

//     const message = await aiService.generateMessage(
//       {
//         sequence,
//         prospectData: {
//           firstName: prospect.firstName,
//           lastName: prospect.lastName,
//           fullName: prospect.fullName,
//           company: prospect.company ?? undefined,
//           position: prospect.position ?? undefined,
//         },
//         tone: tone || 'PROFESSIONAL',
//         previousMessages,
//       },
//       tenantId
//     );

//     res.json({
//       success: true,
//       data: { message },
//     });
//   } catch (error: any) {
//     console.error('Generate message error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to generate message',
//     });
//   }
// }

// /**
//  * POST /api/v1/ai/analyze-reply
//  * Analyze prospect reply sentiment
//  */
// export async function analyzeReply(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { replyText } = req.body;

//     if (!replyText) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'replyText is required',
//       });
//     }

//     const analysis = await aiService.analyzeReply(replyText, tenantId);

//     res.json({
//       success: true,
//       data: analysis,
//     });
//   } catch (error: any) {
//     console.error('Analyze reply error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to analyze reply',
//     });
//   }
// }

// /**
//  * POST /api/v1/ai/batch-analyze
//  * Batch analyze multiple prospects
//  */
// export async function batchAnalyze(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectIds } = req.body;

//     if (!prospectIds || !Array.isArray(prospectIds)) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'prospectIds (array) is required',
//       });
//     }

//     const results = await aiService.batchAnalyzeProfiles(prospectIds, tenantId);

//     res.json({
//       success: true,
//       data: results,
//     });
//   } catch (error: any) {
//     console.error('Batch analyze error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to batch analyze',
//     });
//   }
// }
