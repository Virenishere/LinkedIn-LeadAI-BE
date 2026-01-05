import 'dotenv/config';
import express from 'express';
import { prisma } from './db/prisma/client.js';
import routes from './routes/index.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { limiter } from './middlewares/rateLimit.middleware.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';

// ✅ START BULLMQ WORKERS
import './workers/index.js';

// ✅ START CRON JOBS
import { startConnectionAutomationCron } from './crons/process-connection-automations.js';
import './crons/process-ai-chat-followups.js';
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

app.use('/api/v1', routes);

app.use(errorHandler);

// START SERVER ---------------------
const startServer = async () => {
  try {
    await prisma.$connect();
    console.log('✅ Database connected');

    app.listen(PORT, () => {
      console.log(`🚀 Server running at http://localhost:${PORT}`);
      console.log(`🩺 Health: http://localhost:${PORT}/health`);
    });
  } catch (error) {
    console.error('❌ Server failed to start:', error);
    process.exit(1);
  }
};

startServer();

export default app;
