/**
 * Workers Registry
 * Start all BullMQ workers
 */

import { Worker } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { salesNavScraperWorker } from '../modules/scrapper/scrapper.worker.js';
import { searchAutomationWorker } from './search-automation.worker.js';

console.log('🚀 Starting BullMQ workers...');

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

scraperWorker.on('error', (err) => {
  console.error('[Scraper Worker] Worker error:', err);
});

console.log('✅ Scraper Worker started');

// Start search automation worker (already initialized in its own file)
console.log('✅ Search Automation Worker started');

// Export workers
export { scraperWorker, searchAutomationWorker };

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing workers...');
  await scraperWorker.close();
  await searchAutomationWorker.close();
  console.log('All workers closed');
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, closing workers...');
  await scraperWorker.close();
  await searchAutomationWorker.close();
  console.log('All workers closed');
  process.exit(0);
});
