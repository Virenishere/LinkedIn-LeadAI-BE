import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { ScheduleFollowUpJobData } from '../queues/follow-up-scheduler.queue.js';
import { enqueueSendMessage } from '../queues/message-sender.queue.js';
import { enqueueStatusTransition } from '../queues/status-transition.queue.js';
import { LTFUCalculatorService } from '../services/ltfu-calculator.service.js';

// LTFU Rules
const LTFU_DELAYS = {
  HOT_LEAD: 1 * 24 * 60 * 60 * 1000,      // 1 day
  QUALIFIED: 2 * 24 * 60 * 60 * 1000,     // 2 days
  LTFU: 35 * 24 * 60 * 60 * 1000,         // 35 days
  REVIEW: null,                            // No auto-send
  UNQUALIFIED: null,                       // No auto-send (needs qualification)
  DISQUALIFIED: null,                      // No auto-send
};

const STAGE_DELAYS = {
  MESSAGE_1_SENT: 2 * 24 * 60 * 60 * 1000,  // 2 days (first follow-up)
  MESSAGE_2_SENT: 7 * 24 * 60 * 60 * 1000,  // 7 days (second follow-up, 1 week)
  MESSAGE_3_SENT: null,                      // Apply LTFU rules
};

/**
 * Get human-like random delay (adds variance to scheduled times)
 * Adds 0-2 hours random delay to make timing less predictable
 */
function getHumanLikeDelay(baseDelayMs: number): number {
  const varianceMs = Math.random() * 2 * 60 * 60 * 1000; // 0-2 hours
  return baseDelayMs + varianceMs;
}

export const followUpSchedulerWorker = new Worker(
  'follow-up-scheduler',
  async (job: Job<ScheduleFollowUpJobData>) => {
    const { prospectId, tenantId, currentStage, leadStatus, triggeredBy } = job.data;
    
    console.log(`[Scheduler Worker] Processing: ${prospectId}, stage: ${currentStage}, status: ${leadStatus}`);
    
    // Fetch prospect
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      include: { linkedInAccount: true },
    });
    
    if (!prospect) {
      throw new Error(`Prospect not found: ${prospectId}`);
    }
    
    // Check if automation is paused
    if (prospect.pausedAutomation) {
      console.log(`[Scheduler Worker] Automation paused for: ${prospectId}`);
      return { status: 'PAUSED', reason: 'Automation paused by user' };
    }
    
    // Check if review required
    if (prospect.reviewRequired || leadStatus === 'REVIEW') {
      console.log(`[Scheduler Worker] Manual review required for: ${prospectId}`);
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: {
          reviewRequired: true,
          leadStatus: 'REVIEW',
          followUpStage: 'MANUAL_REVIEW',
        },
      });
      
      // Log event (leadAutomationEvent model doesn't exist in schema - skip)
      // await prisma.leadAutomationEvent.create({
      //   data: {
      //     prospectId,
      //     eventType: 'REPLIED',
      //     fromStage: currentStage as any,
      //     toStage: 'REPLIED',
      //     triggeredBy: 'SYSTEM',
      //     success: true,
      //   },
      // });
      
      return { status: 'REVIEW_REQUIRED' };
    }
    
    // Check if prospect replied
    if (prospect.hasReplied) {
      console.log(`[Scheduler Worker] Prospect replied, stopping automation: ${prospectId}`);
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: { followUpStage: 'REPLIED' },
      });
      
      // Log event (leadAutomationEvent model doesn't exist in schema - skip)
      // await prisma.leadAutomationEvent.create({
      //   data: {
      //     prospectId,
      //     eventType: 'REPLIED',
      //     fromStage: currentStage as any,
      //     toStage: 'REPLIED',
      //     triggeredBy: 'SYSTEM',
      //     success: true,
      //   },
      // });
      
      return { status: 'STOPPED', reason: 'Prospect replied' };
    }
    
    // Check if disqualified
    if (leadStatus === 'DISQUALIFIED' || prospect.status === 'DQ') {
      console.log(`[Scheduler Worker] Prospect disqualified, stopping automation: ${prospectId}`);
      
      await prisma.prospect.update({
        where: { id: prospectId },
        data: { followUpStage: 'DISQUALIFIED' },
      });
      
      return { status: 'STOPPED', reason: 'Prospect disqualified' };
    }
    
    // Calculate next follow-up delay and message content
    let delayMs: number | null = null;
    let nextStage: string | null = null;
    let messageContent: string | null = null;
    let messageStage: 1 | 2 | 3 | 'LTFU' = 1;
    
    switch (currentStage) {
      case 'NO_MESSAGE_SENT':
        // Schedule Message 1 (immediate, but add small random delay for human-like behavior)
        delayMs = getHumanLikeDelay(0); // 0-2 hours variance
        nextStage = 'MESSAGE_1_SENT';
        messageContent = prospect.adjustedMessage1;
        messageStage = 1;
        break;
        
      case 'MESSAGE_1_SENT':
        // Schedule Message 2 (2 days + variance - first follow-up)
        delayMs = getHumanLikeDelay(STAGE_DELAYS.MESSAGE_1_SENT);
        nextStage = 'MESSAGE_2_SENT';
        messageContent = prospect.adjustedMessage2;
        messageStage = 2;
        break;
        
      case 'MESSAGE_2_SENT':
        // Schedule Message 3 (7 days + variance - second follow-up, 1 week)
        delayMs = getHumanLikeDelay(STAGE_DELAYS.MESSAGE_2_SENT);
        nextStage = 'MESSAGE_3_SENT';
        messageContent = prospect.adjustedMessage3;
        messageStage = 3;
        break;
        
      case 'MESSAGE_3_SENT':
      case 'LTFU_ACTIVE':
        // Apply LTFU rules based on leadStatus
        delayMs = LTFU_DELAYS[leadStatus as keyof typeof LTFU_DELAYS];
        
        if (delayMs === null) {
          // REVIEW or DISQUALIFIED - no auto-send (leadStatus type doesn't include 'REVIEW', check string value)
          const leadStatusStr = String(leadStatus || '');
          const isReview = leadStatusStr === 'REVIEW' || leadStatusStr === 'review';
          await prisma.prospect.update({
            where: { id: prospectId },
            data: {
              reviewRequired: isReview,
              followUpStage: isReview ? 'MANUAL_REVIEW' : 'DISQUALIFIED',
            },
          });
          
          return { 
            status: 'STOPPED', 
            reason: isReview ? 'Manual review required' : 'Disqualified' 
          };
        }
        
        // Add human-like variance to LTFU delays (0-6 hours)
        delayMs = getHumanLikeDelay(delayMs);
        nextStage = 'LTFU_ACTIVE';
        // Generate new LTFU message or reuse last message
        messageContent = prospect.adjustedMessage3 || `Hi ${prospect.firstName || prospect.fullName}, just following up on my previous message. Would love to connect!`;
        messageStage = 'LTFU';
        break;
        
      default:
        throw new Error(`Unknown stage: ${currentStage}`);
    }
    
    if (!messageContent) {
      throw new Error(`No message content for stage: ${currentStage}`);
    }
    
    // Calculate scheduled date
    const scheduledFor = new Date(Date.now() + delayMs);
    
    // Enqueue send-message job
    const sendJobId = await enqueueSendMessage(
      {
        prospectId,
        tenantId,
        messageStage,
        messageContent,
        profileUrl: prospect.linkedInUrl,
        scheduledFor: scheduledFor.toISOString(),
        triggeredBy,
      },
      delayMs
    );
    
    // Update prospect with next follow-up date (scheduledJobId field doesn't exist in schema)
    await prisma.prospect.update({
      where: { id: prospectId },
      data: {
        nextFollowUpAt: scheduledFor,
      },
    });
    
    // Log event (leadAutomationEvent model doesn't exist in schema - skip)
    // await prisma.leadAutomationEvent.create({
    //   data: {
    //     prospectId,
    //     eventType: 'MESSAGE_SCHEDULED',
    //     fromStage: currentStage as any,
    //     toStage: nextStage as any,
    //     scheduledFor: scheduledFor.toISOString(),
    //     nextFollowUpAt: scheduledFor,
    //     jobId: sendJobId,
    //     triggeredBy,
    //     success: true,
    //     eventData: {
    //       messageStage,
    //       delayMs,
    //       leadStatus,
    //     },
    //   },
    // });
    
    console.log(`[Scheduler Worker] Scheduled message ${messageStage} for ${prospect.fullName}, scheduled at: ${scheduledFor.toISOString()}`);
    
    return {
      status: 'SCHEDULED',
      jobId: sendJobId,
      scheduledFor: scheduledFor.toISOString(),
      messageStage,
    };
  },
  {
    connection: redisConnection,
    concurrency: 5,
  }
);

followUpSchedulerWorker.on('completed', (job) => {
  console.log(`[Scheduler Worker] Job ${job.id} completed:`, job.returnvalue);
});

followUpSchedulerWorker.on('failed', (job, err) => {
  console.error(`[Scheduler Worker] Job ${job?.id} failed:`, err.message);
});

console.log('✅ Follow-Up Scheduler Worker started');
