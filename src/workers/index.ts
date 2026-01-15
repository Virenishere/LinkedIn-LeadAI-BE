/**
 * Workers Registry
 * Start all BullMQ workers
 */

import { Worker } from 'bullmq';
import { redisConnection, onRedisConnected, onRedisDisconnected } from '../config/redis.js';
import { salesNavScraperWorker } from '../modules/scrapper/scrapper.worker.js';
import { searchAutomationWorker } from './search-automation.worker.js';

// Import new automation lifecycle workers
import { followUpSchedulerWorker } from './follow-up-scheduler.worker.js';
import { messageSenderWorker } from './message-sender.worker.js';
import { statusTransitionWorker } from './status-transition.worker.js';

console.log('🚀 Starting BullMQ workers...');

// Track if Redis error has been logged for each worker to avoid spam
let scraperWorkerErrorLogged = false;

// Create scraper worker
const scraperWorker = new Worker(
  'scraper',
  async (job) => {
    if (job.name === 'sales-nav-scrape') {
      return await salesNavScraperWorker(job);
    }
    throw new Error(`Unknown job type: ${job.name}`);
  },
  {
    connection: redisConnection,
    concurrency: 2,
    limiter: {
      max: 5,
      duration: 60000,
    },
  }
);

// Worker event handlers
scraperWorker.on('completed', (job) => {
  console.log(`[Scraper Worker] Job ${job.id} completed`);
});

scraperWorker.on('failed', (job, err) => {
  console.error(`[Scraper Worker] Job ${job?.id} failed:`, err.message);
});

scraperWorker.on('error', (err: any) => {
  // Only log Redis connection/timeout errors once
  const isRedisError = err.code === 'ECONNREFUSED' || 
                       err.message?.includes('ECONNREFUSED') ||
                       err.message?.includes('Redis') ||
                       err.message?.includes('Command timed out') ||
                       err.message?.includes('timeout') ||
                       err.name === 'AggregateError';
  if (isRedisError) {
    if (!scraperWorkerErrorLogged) {
      console.error('[Scraper Worker] Redis connection/timeout error - will retry silently');
      scraperWorkerErrorLogged = true;
    }
    // Silently ignore subsequent Redis errors
  } else {
    // Log non-Redis errors normally
    console.error('[Scraper Worker] Worker error:', err);
  }
});

// Reset error flag when worker is ready (Redis connected)
scraperWorker.on('ready', () => {
  scraperWorkerErrorLogged = false;
  onRedisConnected();
});

scraperWorker.on('closing', () => {
  onRedisDisconnected();
});

console.log('✅ Scraper Worker started');

// Start search automation worker (already initialized in its own file)
console.log('✅ Search Automation Worker started');

// Export workers
export { 
  scraperWorker, 
  searchAutomationWorker,
  followUpSchedulerWorker,
  messageSenderWorker,
  statusTransitionWorker,
};

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing workers...');
  await scraperWorker.close();
  await searchAutomationWorker.close();
  await followUpSchedulerWorker.close();
  await messageSenderWorker.close();
  await statusTransitionWorker.close();
  console.log('All workers closed');
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, closing workers...');
  await scraperWorker.close();
  await searchAutomationWorker.close();
  await followUpSchedulerWorker.close();
  await messageSenderWorker.close();
  await statusTransitionWorker.close();
  console.log('All workers closed');
  process.exit(0);
});
