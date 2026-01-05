// import { Request, Response } from 'express';
// import { sequencerService } from './sequencer.service.js';
// import { AuthRequest } from '../../middlewares/auth.middleware.js';

// /**
//  * Sequencer Controller
//  */

// /**
//  * POST /api/v1/sequencer/start
//  */
// export async function startSequence(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectId, campaignId, useAI, tone } = req.body;

//     if (!prospectId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'prospectId is required',
//       });
//     }

//     const result = await sequencerService.startSequence(prospectId, tenantId, {
//       campaignId,
//       useAI,
//       tone,
//     });

//     res.status(201).json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Start sequence error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to start sequence',
//     });
//   }
// }

// /**
//  * POST /api/v1/sequencer/pause
//  */
// export async function pauseSequence(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectId } = req.body;

//     if (!prospectId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'prospectId is required',
//       });
//     }

//     const result = await sequencerService.pauseSequence(prospectId, tenantId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Pause sequence error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to pause sequence',
//     });
//   }
// }

// /**
//  * POST /api/v1/sequencer/resume
//  */
// export async function resumeSequence(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectId } = req.body;

//     if (!prospectId) {
//       return res.status(400).json({
//         error: 'Bad Request',
//         message: 'prospectId is required',
//       });
//     }

//     const result = await sequencerService.resumeSequence(prospectId, tenantId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Resume sequence error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to resume sequence',
//     });
//   }
// }

// /**
//  * GET /api/v1/sequencer/status/:prospectId
//  */
// export async function getSequenceStatus(req: Request, res: Response) {
//   try {
//     const tenantId = (req as AuthRequest).user!.tenantId;
//     const { prospectId } = req.params;
    
//     if (!prospectId) {
//       return res.status(400).json({ error: 'Bad Request', message: 'Prospect ID is required' });
//     }

//     const result = await sequencerService.getSequenceStatus(prospectId, tenantId);

//     res.json({
//       success: true,
//       data: result,
//     });
//   } catch (error: any) {
//     console.error('Get sequence status error:', error);
//     res.status(500).json({
//       error: 'Internal Server Error',
//       message: error.message || 'Failed to get sequence status',
//     });
//   }
// }
