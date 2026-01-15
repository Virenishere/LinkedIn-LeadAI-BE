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

searchAutomationWorker.on('error', (err: any) => {
  // Only log Redis connection/timeout errors once
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('Redis') ||
                       err.message?.includes('Command timed out') ||
                       err.message?.includes('timeout') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!searchWorkerErrorLogged) {
      console.error('[Search Automation Worker] Redis connection/timeout error - will retry silently');
      searchWorkerErrorLogged = true;
    }
    // Silently ignore subsequent Redis errors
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
