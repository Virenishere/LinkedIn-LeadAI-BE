import { Request, Response } from 'express';
import { AuthRequest } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../db/prisma/client.js';
import { enqueueFollowUpSchedule } from '../../queues/follow-up-scheduler.queue.js';
import { enqueueSendMessage } from '../../queues/message-sender.queue.js';
import { enqueueStatusTransition } from '../../queues/status-transition.queue.js';
import { messageSenderQueue } from '../../queues/message-sender.queue.js';
import { LTFUCalculatorService } from '../../services/ltfu-calculator.service.js';

/**
 * GET /api/v1/prospects/:prospectId/automation-status
 * Get automation status for a prospect
 */
export async function getAutomationStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    // Try to fetch prospect - this will fail if migration wasn't run
    let prospect: any;
    try {
      prospect = await prisma.prospect.findFirst({
        where: { id: prospectId, tenantId },
        include: {
          linkedInAccount: true,
        },
      });
    } catch (error: any) {
      // P2022 = Column doesn't exist in database
      if (error.code === 'P2022' || error.message?.includes('does not exist')) {
        return res.status(503).json({
        success: false,
        error: 'Database migration required. The Prisma client was regenerated but the database migration was not applied.',
        migrationRequired: true,
        instructions: [
          'The Prisma client expects new columns that don\'t exist in the database yet.',
          '',
          'Run these commands:',
          '1. npm run prisma:migrate (when prompted, enter: add_automation_lifecycle)',
          '2. npx tsx scripts/migrate-prospect-automation-fields.ts',
          '3. Restart server: npm start',
          '',
          'Or run the automated script: npm run automation:migrate',
        ],
      });
      }
      // Re-throw other errors
      throw error;
    }
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Fetch automation events separately (in case relation isn't available yet)
    let automationEvents: any[] = [];
    try {
      // Check if LeadAutomationEvent model exists in Prisma client
      if (prisma.leadAutomationEvent) {
        automationEvents = await prisma.leadAutomationEvent.findMany({
          where: { prospectId },
          orderBy: { createdAt: 'desc' },
          take: 10,
        });
      }
    } catch (error: any) {
      // Model doesn't exist yet - migration not run
      console.warn('[getAutomationStatus] LeadAutomationEvent model not available. Run migration first.');
      automationEvents = [];
    }
    
    // Get scheduled job info
    let scheduledJob = null;
    if ((prospect as any).scheduledJobId) {
      try {
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        if (job) {
          const state = await job.getState();
        scheduledJob = {
          jobId: (prospect as any).scheduledJobId,
          scheduledFor: (prospect as any).nextFollowUpAt?.toISOString(),
          jobStatus: state,
          attemptsRemaining: (job.opts.attempts || 3) - (job.attemptsMade || 0),
        };
        }
      } catch (e) {
        // Job doesn't exist
      }
    }
    
    // Build message timeline
    const messageTimeline = [];
    if (prospect.sentFirstMessage && prospect.firstMessageSentAt) {
      messageTimeline.push({
        sequence: 1,
        status: 'SENT',
        sentAt: prospect.firstMessageSentAt.toISOString(),
        message: prospect.adjustedMessage1?.substring(0, 100) + '...',
        wasSuccessful: true,
      });
    }
    if (prospect.sentSecondMessage && prospect.secondMessageSentAt) {
      messageTimeline.push({
        sequence: 2,
        status: 'SENT',
        sentAt: prospect.secondMessageSentAt.toISOString(),
        message: prospect.adjustedMessage2?.substring(0, 100) + '...',
        wasSuccessful: true,
      });
    }
    if (prospect.sentThirdMessage && prospect.thirdMessageSentAt) {
      messageTimeline.push({
        sequence: 3,
        status: 'SENT',
        sentAt: prospect.thirdMessageSentAt.toISOString(),
        message: prospect.adjustedMessage3?.substring(0, 100) + '...',
        wasSuccessful: true,
      });
    }
    if ((prospect as any).nextFollowUpAt && (prospect as any).followUpStage !== 'REPLIED' && (prospect as any).followUpStage !== 'DISQUALIFIED') {
      const nextSequence = ((prospect as any).messageSequence || 0) + 1;
      messageTimeline.push({
        sequence: nextSequence > 3 ? 'LTFU' : nextSequence,
        status: 'SCHEDULED',
        scheduledFor: (prospect as any).nextFollowUpAt.toISOString(),
        message: nextSequence === 1 ? prospect.adjustedMessage1?.substring(0, 100) + '...' :
                 nextSequence === 2 ? prospect.adjustedMessage2?.substring(0, 100) + '...' :
                 nextSequence === 3 ? prospect.adjustedMessage3?.substring(0, 100) + '...' :
                 'LTFU message',
        wasSuccessful: null,
      });
    }
    
    // Calculate LTFU info
    const prospectAny = prospect as any;
    const ltfuCalc = LTFUCalculatorService.calculateLTFU((prospectAny.leadStatus || 'UNQUALIFIED') as any);
    const ltfuInfo = {
      isInLTFU: prospectAny.followUpStage === 'LTFU_ACTIVE',
      ltfuInterval: ltfuCalc.delayMs 
        ? `${Math.round(ltfuCalc.delayMs / (24 * 60 * 60 * 1000))} days`
        : null,
      recommendedAction: LTFUCalculatorService.getRecommendedAction((prospectAny.leadStatus || 'UNQUALIFIED') as any),
    };
    
    res.json({
      success: true,
      data: {
        prospectId: prospect.id,
        fullName: prospect.fullName,
        company: prospect.company,
        status: prospect.status,
        automationState: {
          isActive: !prospectAny.pausedAutomation && !prospectAny.reviewRequired,
          isPaused: prospectAny.pausedAutomation || false,
          needsReview: prospectAny.reviewRequired || false,
          followUpStage: prospectAny.followUpStage || 'NO_MESSAGE_SENT',
          messageSequence: prospectAny.messageSequence || 0,
          leadStatus: prospectAny.leadStatus || 'UNQUALIFIED',
          leadStatusLabel: prospectAny.leadStatus || 'UNQUALIFIED',
          nextFollowUpAt: prospectAny.nextFollowUpAt?.toISOString() || null,
          lastMessageSentAt: prospectAny.lastMessageSentAt?.toISOString() || null,
          failedAttempts: prospectAny.failedAttempts || 0,
          lastFailureReason: prospectAny.lastFailureReason || null,
        },
        messageTimeline,
        scheduledJob,
        ltfuInfo,
        recentEvents: automationEvents.map(e => ({
          id: e.id,
          eventType: e.eventType,
          timestamp: e.createdAt.toISOString(),
          success: e.success,
          details: e.eventData ? JSON.stringify(e.eventData) : null,
        })),
      },
    });
  } catch (error: any) {
    console.error('[getAutomationStatus] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/pause
 * Pause automation for a prospect
 */
export async function pauseAutomation(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { reason } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Cancel scheduled job if exists
    let cancelledJobId = null;
    if (prospect.scheduledJobId) {
      try {
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        if (job) {
          await job.remove();
          cancelledJobId = prospect.scheduledJobId;
        }
      } catch (e) {
        // Job doesn't exist
      }
    }
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        pausedAutomation: true,
        automationPausedAt: new Date(),
        automationPausedBy: userId || 'MANUAL',
        scheduledJobId: null,
      },
    });
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'AUTOMATION_PAUSED',
      triggeredBy: userId || 'MANUAL',
      metadata: { reason },
    });
    
    res.json({
      success: true,
      message: `Automation paused for ${prospect.fullName}`,
      data: {
        prospectId,
        pausedAutomation: true,
        automationPausedAt: new Date().toISOString(),
        automationPausedBy: userId,
        cancelledJobId,
      },
    });
  } catch (error: any) {
    console.error('[pauseAutomation] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/resume
 * Resume automation for a prospect
 */
export async function resumeAutomation(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        pausedAutomation: false,
        automationPausedAt: null,
        automationPausedBy: null,
      },
    });
    
    // Re-enqueue follow-up schedule
    const newJobId = await enqueueFollowUpSchedule({
      prospectId,
      tenantId,
      currentStage: prospect.followUpStage as any,
      leadStatus: prospect.leadStatus as any,
      triggeredBy: userId || 'MANUAL',
    });
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'AUTOMATION_RESUMED',
      triggeredBy: userId || 'MANUAL',
    });
    
    res.json({
      success: true,
      message: `Automation resumed for ${prospect.fullName}`,
      data: {
        prospectId,
        pausedAutomation: false,
        nextFollowUpAt: prospect.nextFollowUpAt?.toISOString(),
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[resumeAutomation] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/force-send
 * Force send a message immediately
 */
export async function forceSendMessage(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { messageStage } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Get message content
    let messageContent: string | null = null;
    if (messageStage === 1) {
      messageContent = prospect.adjustedMessage1;
    } else if (messageStage === 2) {
      messageContent = prospect.adjustedMessage2;
    } else if (messageStage === 3) {
      messageContent = prospect.adjustedMessage3;
    } else if (messageStage === 'LTFU') {
      messageContent = prospect.adjustedMessage3 || `Hi ${prospect.firstName || prospect.fullName}, just following up!`;
    }
    
    if (!messageContent) {
      return res.status(400).json({ success: false, error: 'No message content found for this stage' });
    }
    
    // Enqueue send-message job with 0 delay
    const jobId = await enqueueSendMessage(
      {
        prospectId,
        tenantId,
        messageStage: messageStage as any,
        messageContent,
        profileUrl: prospect.linkedInUrl,
        scheduledFor: new Date().toISOString(),
        triggeredBy: userId || 'MANUAL',
      },
      0 // Immediate
    );
    
    res.json({
      success: true,
      message: `Message ${messageStage} queued for immediate send to ${prospect.fullName}`,
      data: {
        prospectId,
        messageStage,
        jobId,
        sentAt: new Date().toISOString(),
      },
    });
  } catch (error: any) {
    console.error('[forceSendMessage] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * PUT /api/v1/prospects/:prospectId/lead-status
 * Change lead status
 */
export async function changeLeadStatus(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { leadStatus } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const validStatuses = ['HOT_LEAD', 'QUALIFIED', 'LTFU', 'REVIEW', 'DISQUALIFIED', 'UNQUALIFIED'];
    if (!validStatuses.includes(leadStatus)) {
      return res.status(400).json({ success: false, error: `Invalid leadStatus. Must be one of: ${validStatuses.join(', ')}` });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    const oldStatus = prospect.leadStatus;
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        leadStatus: leadStatus as any,
        leadStatusUpdatedAt: new Date(),
        leadStatusUpdatedBy: userId || 'MANUAL',
      },
    });
    
    // Calculate LTFU info
    const ltfuCalc = LTFUCalculatorService.calculateLTFU(leadStatus as any);
    
    // Cancel old scheduled job
    if (prospect.scheduledJobId) {
      try {
        const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
        if (job) await job.remove();
      } catch (e) {
        // Ignore
      }
    }
    
    // Re-enqueue if status allows auto-send
    let newJobId = null;
    if (ltfuCalc.canAutoSend && !prospect.pausedAutomation && !prospect.hasReplied) {
      newJobId = await enqueueFollowUpSchedule({
        prospectId,
        tenantId,
        currentStage: prospect.followUpStage as any,
        leadStatus: leadStatus as any,
        triggeredBy: userId || 'MANUAL',
      });
    }
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'STATUS_CHANGED',
      fromStatus: oldStatus,
      toStatus: leadStatus,
      triggeredBy: userId || 'MANUAL',
    });
    
    res.json({
      success: true,
      message: `Lead status updated to ${leadStatus}`,
      data: {
        prospectId,
        leadStatus,
        leadStatusUpdatedAt: new Date().toISOString(),
        leadStatusUpdatedBy: userId,
        ltfuInfo: {
          nextFollowUpAt: ltfuCalc.nextFollowUpAt.toISOString(),
          ltfuInterval: ltfuCalc.delayMs ? `${Math.round(ltfuCalc.delayMs / (24 * 60 * 60 * 1000))} days` : null,
          recommendedAction: LTFUCalculatorService.getRecommendedAction(leadStatus as any),
        },
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[changeLeadStatus] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/reschedule
 * Reschedule follow-up
 */
export async function rescheduleFollowUp(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { nextFollowUpAt } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    const newDate = new Date(nextFollowUpAt);
    if (isNaN(newDate.getTime())) {
      return res.status(400).json({ success: false, error: 'Invalid nextFollowUpAt date format' });
    }
    
    const delayMs = newDate.getTime() - Date.now();
    if (delayMs < 0) {
      return res.status(400).json({ success: false, error: 'nextFollowUpAt must be in the future' });
    }
    
    // Cancel old job
    const oldJobId = prospect.scheduledJobId;
    if (oldJobId) {
      try {
        const job = await messageSenderQueue.getJob(oldJobId);
        if (job) await job.remove();
      } catch (e) {
        // Ignore
      }
    }
    
    // Determine message stage and content
    const nextSequence = prospect.messageSequence + 1;
    let messageContent: string | null = null;
    let messageStage: 1 | 2 | 3 | 'LTFU' = 1;
    
    if (nextSequence === 1) {
      messageContent = prospect.adjustedMessage1;
      messageStage = 1;
    } else if (nextSequence === 2) {
      messageContent = prospect.adjustedMessage2;
      messageStage = 2;
    } else if (nextSequence === 3) {
      messageContent = prospect.adjustedMessage3;
      messageStage = 3;
    } else {
      messageContent = prospect.adjustedMessage3 || `Hi ${prospect.firstName || prospect.fullName}, just following up!`;
      messageStage = 'LTFU';
    }
    
    if (!messageContent) {
      return res.status(400).json({ success: false, error: 'No message content available for next sequence' });
    }
    
    // Enqueue new job
    const newJobId = await enqueueSendMessage(
      {
        prospectId,
        tenantId,
        messageStage,
        messageContent,
        profileUrl: prospect.linkedInUrl,
        scheduledFor: newDate.toISOString(),
        triggeredBy: userId || 'MANUAL',
      },
      delayMs
    );
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        nextFollowUpAt: newDate,
        scheduledJobId: newJobId,
      },
    });
    
    // Log event
    await prisma.leadAutomationEvent.create({
      data: {
        prospectId,
        eventType: 'MANUAL_RESCHEDULE',
        triggeredBy: userId || 'MANUAL',
        scheduledFor: newDate,
        nextFollowUpAt: newDate,
        jobId: newJobId,
        success: true,
        eventData: {
          oldJobId,
          newJobId,
          oldDate: prospect.nextFollowUpAt?.toISOString(),
          newDate: newDate.toISOString(),
        },
      },
    });
    
    res.json({
      success: true,
      message: `Follow-up rescheduled for ${newDate.toISOString()}`,
      data: {
        prospectId,
        nextFollowUpAt: newDate.toISOString(),
        oldJobId,
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[rescheduleFollowUp] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * POST /api/v1/prospects/:prospectId/automation/approve-review
 * Approve review and resume automation
 */
export async function approveReview(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    const userId = (req as AuthRequest).user?.id;
    const { prospectId } = req.params;
    const { leadStatus, resumeAutomation = true } = req.body;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    const validStatuses = ['HOT_LEAD', 'QUALIFIED', 'LTFU', 'DISQUALIFIED'];
    if (!validStatuses.includes(leadStatus)) {
      return res.status(400).json({ success: false, error: `Invalid leadStatus. Must be one of: ${validStatuses.join(', ')}` });
    }
    
    const prospect = await prisma.prospect.findFirst({
      where: { id: prospectId, tenantId },
    });
    
    if (!prospect) {
      return res.status(404).json({ success: false, error: 'Prospect not found' });
    }
    
    // Update prospect
    const updateData: any = {
      reviewRequired: false,
      leadStatus: leadStatus as any,
      leadStatusUpdatedAt: new Date(),
      leadStatusUpdatedBy: userId || 'MANUAL',
    };
    
    let newJobId = null;
    if (resumeAutomation && leadStatus !== 'DISQUALIFIED') {
      updateData.pausedAutomation = false;
      updateData.automationPausedAt = null;
      updateData.automationPausedBy = null;
      
      // Re-enqueue follow-up
      newJobId = await enqueueFollowUpSchedule({
        prospectId,
        tenantId,
        currentStage: prospect.followUpStage as any,
        leadStatus: leadStatus as any,
        triggeredBy: userId || 'MANUAL',
      });
    }
    
    await prisma.prospect.update({
      where: { id: prospectId },
      data: updateData,
    });
    
    // Enqueue status transition
    await enqueueStatusTransition({
      prospectId,
      tenantId,
      event: 'AUTOMATION_RESUMED',
      fromStatus: 'REVIEW',
      toStatus: leadStatus,
      triggeredBy: userId || 'MANUAL',
    });
    
    res.json({
      success: true,
      message: `Review approved, automation ${resumeAutomation ? 'resumed' : 'kept paused'} with ${leadStatus} status`,
      data: {
        prospectId,
        leadStatus,
        reviewRequired: false,
        followUpStage: prospect.followUpStage,
        nextFollowUpAt: prospect.nextFollowUpAt?.toISOString(),
        newJobId,
      },
    });
  } catch (error: any) {
    console.error('[approveReview] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

/**
 * GET /api/v1/prospects/automation/stats
 * Get bulk automation statistics
 */
export async function getAutomationStats(req: Request, res: Response) {
  try {
    const tenantId = (req as AuthRequest).user?.tenantId;
    
    if (!tenantId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    
    // Check if automation fields exist in database
    // Try a raw SQL query to check if column exists
    try {
      await prisma.$queryRaw`SELECT "pausedAutomation" FROM "Prospect" LIMIT 1`;
    } catch (error: any) {
      // Column doesn't exist - migration not run
      if (error.code === 'P2022' || error.message?.includes('does not exist')) {
        return res.status(503).json({
          success: false,
          error: 'Database migration required. Automation columns do not exist in database.',
          migrationRequired: true,
          instructions: [
            'The Prisma client was regenerated but the database migration was not applied.',
            '',
            'Run these commands:',
            '1. npm run prisma:migrate (when prompted, enter: add_automation_lifecycle)',
            '2. npx tsx scripts/migrate-prospect-automation-fields.ts',
            '3. Restart server: npm start',
            '',
            'Or run the automated script: npm run automation:migrate',
          ],
        });
      }
      // Re-throw if it's a different error
      throw error;
    }
    
    // Get counts by stage
    const [totalLeads, activeAutomation, pausedAutomation, needsReview, disqualified] = await Promise.all([
      prisma.prospect.count({ where: { tenantId } }),
      prisma.prospect.count({
        where: {
          tenantId,
          pausedAutomation: false,
          reviewRequired: false,
          hasReplied: false,
          followUpStage: { notIn: ['REPLIED', 'DISQUALIFIED', 'MANUAL_REVIEW'] },
        },
      }),
      prisma.prospect.count({
        where: { tenantId, pausedAutomation: true },
      }),
      prisma.prospect.count({
        where: { tenantId, reviewRequired: true },
      }),
      prisma.prospect.count({
        where: { tenantId, followUpStage: 'DISQUALIFIED' },
      }),
    ]);
    
    // Get counts by stage
    const byStage = await Promise.all([
      prisma.prospect.count({ where: { tenantId, followUpStage: 'NO_MESSAGE_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MESSAGE_1_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MESSAGE_2_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MESSAGE_3_SENT' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'LTFU_ACTIVE' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'REPLIED' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'MANUAL_REVIEW' } }),
      prisma.prospect.count({ where: { tenantId, followUpStage: 'DISQUALIFIED' } }),
    ]);
    
    // Get counts by lead status
    const byLeadStatus = await Promise.all([
      prisma.prospect.count({ where: { tenantId, leadStatus: 'HOT_LEAD' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'QUALIFIED' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'LTFU' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'REVIEW' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'UNQUALIFIED' } }),
      prisma.prospect.count({ where: { tenantId, leadStatus: 'DISQUALIFIED' } }),
    ]);
    
    // Get upcoming follow-ups
    const now = new Date();
    const next24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const next7d = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const next30d = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    
    const [next24Hours, next7Days, next30Days] = await Promise.all([
      prisma.prospect.count({
        where: {
          tenantId,
          nextFollowUpAt: { gte: now, lte: next24h },
          pausedAutomation: false,
          hasReplied: false,
        },
      }),
      prisma.prospect.count({
        where: {
          tenantId,
          nextFollowUpAt: { gte: now, lte: next7d },
          pausedAutomation: false,
          hasReplied: false,
        },
      }),
      prisma.prospect.count({
        where: {
          tenantId,
          nextFollowUpAt: { gte: now, lte: next30d },
          pausedAutomation: false,
          hasReplied: false,
        },
      }),
    ]);
    
    // Get queue health
    const [waiting, active, delayed, failed, completed] = await Promise.all([
      messageSenderQueue.getWaitingCount(),
      messageSenderQueue.getActiveCount(),
      messageSenderQueue.getDelayedCount(),
      messageSenderQueue.getFailedCount(),
      messageSenderQueue.getCompletedCount(),
    ]);
    
    res.json({
      success: true,
      data: {
        totalLeads,
        activeAutomation,
        pausedAutomation,
        needsReview,
        disqualified,
        byStage: {
          NO_MESSAGE_SENT: byStage[0],
          MESSAGE_1_SENT: byStage[1],
          MESSAGE_2_SENT: byStage[2],
          MESSAGE_3_SENT: byStage[3],
          LTFU_ACTIVE: byStage[4],
          REPLIED: byStage[5],
          MANUAL_REVIEW: byStage[6],
          DISQUALIFIED: byStage[7],
        },
        byLeadStatus: {
          HOT_LEAD: byLeadStatus[0],
          QUALIFIED: byLeadStatus[1],
          LTFU: byLeadStatus[2],
          REVIEW: byLeadStatus[3],
          UNQUALIFIED: byLeadStatus[4],
          DISQUALIFIED: byLeadStatus[5],
        },
        upcomingFollowUps: {
          next24Hours,
          next7Days,
          next30Days,
        },
        queueHealth: {
          totalJobs: waiting + active + delayed,
          waitingJobs: waiting,
          activeJobs: active,
          delayedJobs: delayed,
          failedJobs: failed,
          completedToday: completed,
        },
      },
    });
  } catch (error: any) {
    console.error('[getAutomationStats] Error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}
