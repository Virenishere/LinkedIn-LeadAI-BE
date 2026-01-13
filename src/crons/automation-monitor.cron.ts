import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';
import { messageSenderQueue } from '../queues/message-sender.queue.js';

/**
 * Automation Monitor Cron
 * Runs every 15 minutes to catch:
 * 1. Overdue follow-ups (nextFollowUpAt passed but no job scheduled)
 * 2. Stuck jobs (scheduledJobId exists but job not found in queue)
 * 3. Failed jobs that need manual review
 */
export function startAutomationMonitorCron() {
  cron.schedule('*/15 * * * *', async () => {
    console.log('[Automation Monitor] Starting scan...');
    
    const now = new Date();
    
    try {
      // 1. Find overdue follow-ups with no scheduled job
      const overdueProspects = await prisma.prospect.findMany({
        where: {
          nextFollowUpAt: {
            lte: now,
          },
          scheduledJobId: null,
          pausedAutomation: false,
          hasReplied: false,
          followUpStage: {
            notIn: ['REPLIED', 'DISQUALIFIED', 'MANUAL_REVIEW'],
          },
        },
        take: 50,
      });
      
      if (overdueProspects.length > 0) {
        console.log(`[Automation Monitor] Found ${overdueProspects.length} overdue prospects, re-enqueueing...`);
        
        for (const prospect of overdueProspects) {
          await enqueueFollowUpSchedule({
            prospectId: prospect.id,
            tenantId: prospect.tenantId,
            currentStage: prospect.followUpStage as any,
            leadStatus: prospect.leadStatus as any,
            triggeredBy: 'CRON_RECOVERY',
          });
          
          await prisma.leadAutomationEvent.create({
            data: {
              prospectId: prospect.id,
              eventType: 'STUCK_JOB_RECOVERED',
              fromStage: prospect.followUpStage as any,
              triggeredBy: 'CRON',
              success: true,
              eventData: {
                reason: 'Overdue follow-up with no scheduled job',
                recoveredAt: now.toISOString(),
              },
            },
          });
        }
      }
      
      // 2. Find prospects with scheduledJobId but job doesn't exist in queue
      const prospectsWithJobs = await prisma.prospect.findMany({
        where: {
          scheduledJobId: { not: null },
          pausedAutomation: false,
          hasReplied: false,
        },
        take: 100,
      });
      
      let stuckJobsRecovered = 0;
      
      for (const prospect of prospectsWithJobs) {
        if (!prospect.scheduledJobId) continue;
        
        try {
          // Check if job exists in queue
          const job = await messageSenderQueue.getJob(prospect.scheduledJobId);
          
          if (!job || await job.isCompleted() || await job.isFailed()) {
            // Job is missing, completed, or failed but prospect wasn't updated
            console.log(`[Automation Monitor] Stuck job found for prospect: ${prospect.id}, re-enqueueing...`);
            
            await enqueueFollowUpSchedule({
              prospectId: prospect.id,
              tenantId: prospect.tenantId,
              currentStage: prospect.followUpStage as any,
              leadStatus: prospect.leadStatus as any,
              triggeredBy: 'CRON_RECOVERY',
            });
            
            await prisma.leadAutomationEvent.create({
              data: {
                prospectId: prospect.id,
                eventType: 'STUCK_JOB_RECOVERED',
                fromStage: prospect.followUpStage as any,
                triggeredBy: 'CRON',
                success: true,
                eventData: {
                  reason: 'Job missing from queue',
                  oldJobId: prospect.scheduledJobId,
                  recoveredAt: now.toISOString(),
                },
              },
            });
            
            stuckJobsRecovered++;
          }
        } catch (err) {
          // Job doesn't exist or error checking - re-enqueue
          console.log(`[Automation Monitor] Job check failed for prospect: ${prospect.id}, re-enqueueing...`);
          
          await enqueueFollowUpSchedule({
            prospectId: prospect.id,
            tenantId: prospect.tenantId,
            currentStage: prospect.followUpStage as any,
            leadStatus: prospect.leadStatus as any,
            triggeredBy: 'CRON_RECOVERY',
          });
          
          stuckJobsRecovered++;
        }
      }
      
      if (stuckJobsRecovered > 0) {
        console.log(`[Automation Monitor] Recovered ${stuckJobsRecovered} stuck jobs`);
      }
      
      // 3. Find prospects with high failure count (>= 3) not flagged for review
      const highFailureProspects = await prisma.prospect.findMany({
        where: {
          failedAttempts: { gte: 3 },
          reviewRequired: false,
          followUpStage: { not: 'MANUAL_REVIEW' },
        },
        take: 50,
      });
      
      if (highFailureProspects.length > 0) {
        console.log(`[Automation Monitor] Flagging ${highFailureProspects.length} prospects for manual review (high failure count)`);
        
        for (const prospect of highFailureProspects) {
          await prisma.prospect.update({
            where: { id: prospect.id },
            data: {
              reviewRequired: true,
              followUpStage: 'MANUAL_REVIEW',
              leadStatus: 'REVIEW',
            },
          });
          
          await prisma.leadAutomationEvent.create({
            data: {
              prospectId: prospect.id,
              eventType: 'REVIEW_FLAGGED',
              fromStage: prospect.followUpStage as any,
              toStage: 'MANUAL_REVIEW',
              triggeredBy: 'CRON',
              success: true,
              eventData: {
                reason: 'High failure count',
                failedAttempts: prospect.failedAttempts,
              },
            },
          });
        }
      }
      
      console.log('[Automation Monitor] Scan complete');
      
    } catch (error) {
      console.error('[Automation Monitor] Error:', error);
    }
  });
  
  console.log('✅ Automation Monitor Cron started (runs every 15 minutes)');
}
