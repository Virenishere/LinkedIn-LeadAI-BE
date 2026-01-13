import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { prisma } from '../db/prisma/client.js';
import { StatusTransitionJobData } from '../queues/status-transition.queue.js';

export const statusTransitionWorker = new Worker(
  'status-transition',
  async (job: Job<StatusTransitionJobData>) => {
    const { prospectId, event, fromStatus, toStatus, fromStage, toStage, nextFollowUpAt, triggeredBy, metadata } = job.data;
    
    console.log(`[Status Transition Worker] Processing: ${prospectId}, event: ${event}`);
    
    // Fetch prospect
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
    });
    
    if (!prospect) {
      throw new Error(`Prospect not found: ${prospectId}`);
    }
    
    // Build update data
    const updateData: any = {};
    
    if (toStatus) {
      updateData.leadStatus = toStatus;
      updateData.leadStatusUpdatedAt = new Date();
      updateData.leadStatusUpdatedBy = triggeredBy;
    }
    
    if (toStage) {
      updateData.followUpStage = toStage;
    }
    
    if (nextFollowUpAt) {
      updateData.nextFollowUpAt = new Date(nextFollowUpAt);
    }
    
    // Event-specific updates
    switch (event) {
      case 'AUTOMATION_PAUSED':
        updateData.pausedAutomation = true;
        updateData.automationPausedAt = new Date();
        updateData.automationPausedBy = triggeredBy;
        break;
        
      case 'AUTOMATION_RESUMED':
        updateData.pausedAutomation = false;
        updateData.automationPausedAt = null;
        updateData.automationPausedBy = null;
        break;
        
      case 'REVIEW_FLAGGED':
        updateData.reviewRequired = true;
        updateData.leadStatus = 'REVIEW';
        updateData.followUpStage = 'MANUAL_REVIEW';
        break;
        
      case 'REPLIED':
        updateData.hasReplied = true;
        updateData.followUpStage = 'REPLIED';
        updateData.repliedAt = new Date();
        break;
        
      case 'DISQUALIFIED':
        updateData.status = 'DQ';
        updateData.leadStatus = 'DISQUALIFIED';
        updateData.followUpStage = 'DISQUALIFIED';
        break;
    }
    
    // Update prospect
    await prisma.prospect.update({
      where: { id: prospectId },
      data: updateData,
    });
    
    // Log event
    await prisma.leadAutomationEvent.create({
      data: {
        prospectId,
        eventType: event as any,
        fromStatus,
        toStatus,
        fromStage: fromStage as any,
        toStage: toStage as any,
        nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt) : null,
        executedAt: new Date(),
        jobId: job.id,
        triggeredBy,
        success: true,
        eventData: metadata,
      },
    });
    
    console.log(`[Status Transition Worker] Updated prospect ${prospectId}: ${event}`);
    
    return {
      status: 'SUCCESS',
      event,
      updatedFields: Object.keys(updateData),
    };
  },
  {
    connection: redisConnection,
    concurrency: 10,
  }
);

statusTransitionWorker.on('completed', (job) => {
  console.log(`[Status Transition Worker] Job ${job.id} completed`);
});

statusTransitionWorker.on('failed', (job, err) => {
  console.error(`[Status Transition Worker] Job ${job?.id} failed:`, err.message);
});

console.log('✅ Status Transition Worker started');
