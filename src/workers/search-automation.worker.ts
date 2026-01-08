import { Worker } from 'bullmq';
import { redisConnection, onRedisConnected } from '../config/redis.js';
import { searchAutomationService } from '../modules/linkedin/search-automation.service.js';

/**
 * Search Automation Worker
 * Processes automated search jobs
 */

// Track if Redis error has been logged to avoid spam
let searchWorkerErrorLogged = false;

export const searchAutomationWorker = new Worker(
  'search-automation',
  async (job) => {
    const { automationId } = job.data;

    console.log(`[Search Automation Worker] Processing job for automation: ${automationId}`);

    try {
      const result = await searchAutomationService.executeAutomation(automationId);

      console.log(`[Search Automation Worker] ✅ Automation ${automationId} executed successfully:`, {
        prospectsFound: result.prospectsFound,
        invitationsSent: result.invitationsSent,
      });

      return result;
    } catch (error: any) {
      console.error(`[Search Automation Worker] ❌ Error executing automation ${automationId}:`, error);
      throw error;
    }
  },
  {
    connection: redisConnection,
    concurrency: 1, // Process one automation at a time to avoid rate limits
  }
);

// Log worker events
searchAutomationWorker.on('completed', (job) => {
  console.log(`[Search Automation Worker] Job ${job.id} completed`);
});

searchAutomationWorker.on('failed', (job, err) => {
  console.error(`[Search Automation Worker] Job ${job?.id} failed:`, err);
});

searchAutomationWorker.on('error', (err) => {
  // Only log Redis connection errors once
  const isRedisError = err.message?.includes('ECONNREFUSED') || 
                       err.message?.includes('Redis') ||
                       err.message?.includes('connect');
  if (isRedisError) {
    if (!searchWorkerErrorLogged) {
      console.error('[Search Automation Worker] Redis connection error (logging once):', err.message);
      searchWorkerErrorLogged = true;
    }
  } else {
    // Log non-Redis errors normally
    console.error('[Search Automation Worker] Worker error:', err);
  }
});

// Reset error flag when worker is ready (Redis connected)
searchAutomationWorker.on('ready', () => {
  searchWorkerErrorLogged = false;
  onRedisConnected();
});

export default searchAutomationWorker;
