import cron from 'node-cron';
import { prisma } from '../db/prisma/client.js';
import { enqueueFollowUpSchedule } from '../queues/follow-up-scheduler.queue.js';

/**
 * Automation Trigger Cron
 * 
 * Runs every hour to find prospects ready to start automation:
 * - Has messages generated (adjustedMessage1 exists)
 * - Status is READY_TO_SEND or ACCEPTED_REQUEST
 * - Not paused, not replied
 * - followUpStage is NO_MESSAGE_SENT
 * 
 * This ensures automation starts automatically for prospects that have messages ready
 */
export function startAutomationTriggerCron() {
  // Run every hour
  cron.schedule('0 * * * *', async () => {
    console.log('[Automation Trigger Cron] Starting scan for ready prospects...');
    
    try {
      // Find prospects ready to start automation
      // IMPORTANT: Exclude Soul Scan messages that require review (reviewRequired: true)
      // Soul Scan messages must be approved by users before automation can start
      const readyProspects = await prisma.prospect.findMany({
        where: {
          adjustedMessage1: { not: null }, // Has messages generated
          pausedAutomation: false,
          hasReplied: false,
          followUpStage: 'NO_MESSAGE_SENT', // Not started yet
          reviewRequired: false, // Exclude Soul Scan messages pending review
          status: {
            in: ['READY_TO_SEND', 'ACCEPTED_REQUEST', 'CONNECTED'], // Ready states
          },
        },
        take: 100, // Process up to 100 per run
        orderBy: { messagesGeneratedAt: 'asc' }, // FIFO - oldest first
      });
      
      if (readyProspects.length === 0) {
        console.log('[Automation Trigger Cron] No ready prospects found');
        return;
      }
      
      console.log(`[Automation Trigger Cron] Found ${readyProspects.length} ready prospects, starting automation...`);
      
      let successCount = 0;
      let failCount = 0;
      
      for (const prospect of readyProspects) {
        try {
          // Enqueue follow-up schedule (will schedule Message 1)
          await enqueueFollowUpSchedule({
            prospectId: prospect.id,
            tenantId: prospect.tenantId,
            currentStage: 'NO_MESSAGE_SENT',
            leadStatus: prospect.leadStatus as any,
            triggeredBy: 'CRON_AUTO_START',
          });
          
          successCount++;
          
          // Add small delay between enqueues (human-like)
          await new Promise(resolve => setTimeout(resolve, 100));
        } catch (error: any) {
          console.error(`[Automation Trigger Cron] Failed for prospect ${prospect.id}:`, error.message);
          failCount++;
        }
      }
      
      console.log(`[Automation Trigger Cron] Complete: ${successCount} started, ${failCount} failed`);
      
    } catch (error) {
      console.error('[Automation Trigger Cron] Error:', error);
    }
  });
  
  console.log('✅ Automation Trigger Cron started (runs every hour)');
}
