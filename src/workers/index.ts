// /**
//  * Workers Registry
//  * Start all BullMQ workers
//  */

// import scraperWorker from './scraper.worker.js';
// import connectionWorker from './connection.worker.js';
// import enrichmentWorker from './enrichment.worker.js';
// import messageWorker from './message.worker.js';
// import sequencerWorker from './sequencer.worker.js';

// console.log('🚀 Starting all workers...');

// // Export workers
// export { scraperWorker, connectionWorker, enrichmentWorker, messageWorker, sequencerWorker };

// // Handle graceful shutdown
// process.on('SIGTERM', async () => {
//   console.log('SIGTERM received, closing workers...');

//   await Promise.all([
//     scraperWorker.close(),
//     connectionWorker.close(),
//     enrichmentWorker.close(),
//     messageWorker.close(),
//     sequencerWorker.close(),
//   ]);

//   console.log('All workers closed');
//   process.exit(0);
// });

// process.on('SIGINT', async () => {
//   console.log('SIGINT received, closing workers...');

//   await Promise.all([
//     scraperWorker.close(),
//     connectionWorker.close(),
//     enrichmentWorker.close(),
//     messageWorker.close(),
//     sequencerWorker.close(),
//   ]);

//   console.log('All workers closed');
//   process.exit(0);
// });
