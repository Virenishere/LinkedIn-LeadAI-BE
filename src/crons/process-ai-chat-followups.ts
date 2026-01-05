import cron from 'node-cron';
import { aiChatService } from '../modules/ai-chat/ai-chat.service.js';
import { prisma } from '../db/prisma/client.js';

/**
 * Cron job to process AI chat follow-ups
 * Runs every hour to check for pending follow-ups
 */
cron.schedule('0 * * * *', async () => {
  console.log('[Cron] Starting AI chat follow-up processing...');
  
  try {
    // Get all active tenants
    const tenants = await prisma.tenant.findMany({
      where: {
        subscriptionStatus: { in: ['ACTIVE', 'TRIALING'] },
      },
    });

    let totalProcessed = 0;

    // Process all pending follow-ups (the service method processes all tenants)
    const processedCount = await aiChatService.processPendingFollowUps();
    totalProcessed = processedCount;

    console.log(`[Cron] ✅ Processed ${totalProcessed} total AI chat follow-ups`);
  } catch (error: any) {
    console.error('[Cron] ❌ Error processing AI chat follow-ups:', error.message);
  }
  
  console.log('[Cron] AI chat follow-up processing completed');
});

console.log('[Cron] AI chat follow-up processor scheduled (runs every hour)');
