import 'dotenv/config';
import express from 'express';
import { prisma, testDatabaseConnection, closeDatabaseConnection } from './db/prisma/client.js';
import routes from './routes/index.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { limiter } from './middlewares/rateLimit.middleware.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';

// Global error tracking to prevent log spam
let globalRedisErrorLogged = false;

// Handle unhandled rejections (catches Redis connection errors from ioredis/BullMQ to check)
process.on('unhandledRejection', (reason: any) => {
  const isRedisError = reason?.code === 'ECONNREFUSED' || 
                       reason?.message?.includes('ECONNREFUSED') ||
                       reason?.name === 'AggregateError' ||
                       reason?.message?.includes('Redis');
  
  if (isRedisError) {
    if (!globalRedisErrorLogged) {
      console.error('⚠️ Redis is not available. BullMQ workers and queues will not function.');
      console.error('   Start Redis to enable background job processing.');
      globalRedisErrorLogged = true;
    }
    // Don't exit - allow app to continue without Redis
  } else {
    console.error('Unhandled Rejection:', reason);
  }
});

// Handle uncaught exceptions similarly
process.on('uncaughtException', (error: any) => {
  const isRedisError = error?.code === 'ECONNREFUSED' || 
                       error?.message?.includes('ECONNREFUSED') ||
                       error?.name === 'AggregateError' ||
                       error?.message?.includes('Redis');
  
  if (isRedisError) {
    if (!globalRedisErrorLogged) {
      console.error('⚠️ Redis connection error. Background jobs disabled.');
      globalRedisErrorLogged = true;
    }
    // Don't exit for Redis errors
  } else {
    console.error('Uncaught Exception:', error);
    process.exit(1);
  }
});

// ✅ START BULLMQ WORKERS
import './workers/index.js';

// ✅ START CRON JOBS
import { startAllCronJobs } from './crons/index.js';
import { startConnectionAutomationCron } from './crons/process-connection-automations.js';
import './crons/process-ai-chat-followups.js';

// Start all cron jobs (Step 10 Flow Manager, Step 5-9 crons, etc.)
startAllCronJobs();

// Also start connection automation cron (runs separately for backward compatibility)
startConnectionAutomationCron();

const app = express();
const PORT = process.env.PORT || 8000;

// MIDDLEWARES -------------------
app.use(express.json());
app.use(cookieParser());
app.use(limiter);

app.use(
  cors({
    origin: process.env.CORS_ORIGIN || process.env.CLIENT_URL || '*', // Allow all origins in development
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);

// Handle preflight

// ROUTES --------------------------
app.get('/', (req, res) => {
  res.send('Server is running fine');
});
//for docker start
//docker start redis-server

app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      status: 'healthy',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      database: 'disconnected',
      error: error instanceof Error ? error.message : 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  }
});

// Test endpoint to verify CORS and connectivity
app.get('/api/v1/test', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Backend is reachable',
    timestamp: new Date().toISOString(),
    origin: req.headers.origin,
  });
});

// DEV ONLY: Trigger connection sync without authentication
app.post('/api/v1/dev/trigger-sync', async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Not available in production' });
  }
  
  try {
    const { triggerConnectionSync } = await import('./crons/sync-accepted-connections.js');
    console.log('[DEV] Manually triggering connection sync...');
    const result = await triggerConnectionSync();
    res.json(result);
  } catch (error: any) {
    console.error('[DEV] Sync error:', error);
    res.status(500).json({ error: error.message });
  }
});

app.use('/api/v1', routes);

app.use(errorHandler);

// START SERVER ---------------------
const startServer = async () => {
  try {
    // Test database connection with retries before starting
    console.log('🔄 Testing database connection...');
    const dbConnected = await testDatabaseConnection(5, 3000); // 5 retries, 3 second initial delay
    
    if (!dbConnected) {
      console.error('❌ Could not establish database connection after multiple retries');
      console.error('   Please check your DATABASE_URL and network connectivity');
      // Continue anyway - some routes might work without DB
    } else {
      await prisma.$connect();
      console.log('✅ Database connected');
    }

    app.listen(PORT, () => {
      console.log(`🚀 Server running at http://localhost:${PORT}`);
      console.log(`🩺 Health: http://localhost:${PORT}/health`);
    });
  } catch (error) {
    console.error('❌ Server failed to start:', error);
    process.exit(1);
  }
};

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await closeDatabaseConnection();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, shutting down gracefully...');
  await closeDatabaseConnection();
  process.exit(0);
});

startServer();

export default app;
