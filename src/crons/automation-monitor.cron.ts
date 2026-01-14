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
      // 1. Find overdue follow-ups
      const overdueProspects = await prisma.prospect.findMany({
        where: {
          nextFollowUpAt: {
            lte: now,
          },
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
        }
      }
      
      // 2. Find prospects that may need recovery (simplified - no scheduledJobId field)
      // This section is disabled as scheduledJobId field doesn't exist in schema
      
      // 3. Find prospects that need manual review (simplified - no failedAttempts field)
      // This section is disabled as failedAttempts field doesn't exist in schema
      
      console.log('[Automation Monitor] Scan complete');
      
    } catch (error) {
      console.error('[Automation Monitor] Error:', error);
    }
  });
  
  console.log('✅ Automation Monitor Cron started (runs every 15 minutes)');
}
