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
                       reason?.message?.includes('Command timed out') ||
                       reason?.message?.includes('timeout') ||
                       reason?.name === 'AggregateError' ||
                       reason?.message?.includes('Redis');
  
  if (isRedisError) {
    if (!globalRedisErrorLogged) {
      console.error('⚠️ Redis connection/timeout error. BullMQ workers will retry automatically.');
      console.error('   If Redis is not running, start it to enable background job processing.');
      globalRedisErrorLogged = true;
    }
    // Don't exit - allow app to continue without Redis
  } else {
    console.error('Unhandled Rejection:', reason);
  }
});
//

// Handle uncaught exceptions similarly
process.on('uncaughtException', (error: any) => {
  const isRedisError = error?.code === 'ECONNREFUSED' || 
                       error?.message?.includes('ECONNREFUSED') ||
                       error?.message?.includes('Command timed out') ||
                       error?.message?.includes('timeout') ||
                       error?.name === 'AggregateError' ||
                       error?.message?.includes('Redis');
  
  if (isRedisError) {
    if (!globalRedisErrorLogged) {
      console.error('⚠️ Redis connection/timeout error. Background jobs will retry automatically.');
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

// CORS must be first, before any other middleware
const corsOptions = {
  origin: process.env.CORS_ORIGIN || process.env.CLIENT_URL || 'http://localhost:3000',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
  exposedHeaders: ['Content-Range', 'X-Content-Range'],
  maxAge: 86400, // 24 hours
  preflightContinue: false,
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));

app.use(express.json());
app.use(cookieParser());
app.use(limiter)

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

// =============================================================================
// SOUL SCAN MANUAL TESTING ENDPOINTS
// =============================================================================

// GET /api/v1/dev/soul-scan/pending - List prospects pending Soul Scan
app.get('/api/v1/dev/soul-scan/pending', async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Not available in production' });
  }
  
  try {
    const limit = parseInt(req.query.limit as string) || 20;
    
    const prospects = await prisma.prospect.findMany({
      where: {
        status: 'ACCEPTED_REQUEST',
        sentFirstMessage: false,
        hasReplied: false,
        linkedInAccountId: { not: null },
        OR: [
          { attendeeId: { not: null } },
          { attendeeProviderId: { not: null } },
          { linkedInId: { not: null } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        headline: true,
        company: true,
        position: true,
        connectionAcceptedAt: true,
        profileSummary: true,
        linkedInAccount: {
          select: {
            profileName: true,
          },
        },
      },
      orderBy: { connectionAcceptedAt: 'desc' },
      take: limit,
    });

    res.json({
      success: true,
      count: prospects.length,
      prospects: prospects.map(p => ({
        id: p.id,
        fullName: p.fullName,
        headline: p.headline,
        company: p.company,
        position: p.position,
        connectedAt: p.connectionAcceptedAt,
        hasProfileAnalysis: !!p.profileSummary,
        linkedInAccount: p.linkedInAccount?.profileName,
      })),
    });
  } catch (error: any) {
    console.error('[Soul Scan] Error listing pending:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/v1/dev/soul-scan/preview/:prospectId - Soul Scan preview (analyze + generate message, but DON'T send)
app.post('/api/v1/dev/soul-scan/preview/:prospectId', async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Not available in production' });
  }
  
  try {
    const { prospectId } = req.params;
    
    // Import Soul Scan functions
    const { openai, aiConfig } = await import('./config/openai.js');
    const { profileAnalysisPrompt } = await import('./modules/ai/prompts/profile-analysis.js');
    const { welcomeMessagePrompt, WELCOME_MESSAGE_SYSTEM_PROMPT } = await import('./modules/ai/prompts/welcome-message.js');

    if (!aiConfig.enabled || !openai) {
      return res.status(400).json({ error: 'AI features not configured' });
    }

    // Get prospect
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      include: { linkedInAccount: true },
    });

    if (!prospect) {
      return res.status(404).json({ error: 'Prospect not found' });
    }

    console.log(`[Soul Scan Preview] 🔮 Starting Soul Scan for ${prospect.fullName}...`);

    // Step 1: Soul Scan Analysis
    const profileData = {
      firstName: prospect.firstName,
      lastName: prospect.lastName,
      fullName: prospect.fullName,
      headline: prospect.headline ?? undefined,
      location: prospect.location ?? undefined,
      company: prospect.company ?? undefined,
      position: prospect.position ?? undefined,
      summary: prospect.summary ?? undefined,
      jobDescription: prospect.jobDescription ?? undefined,
    };

    console.log(`[Soul Scan Preview] 🧠 Analyzing profile...`);
    const analysisPrompt = profileAnalysisPrompt(profileData);
    
    const analysisResponse = await openai.chat.completions.create({
      model: aiConfig.model,
      messages: [
        { role: 'system', content: 'You are an expert at deeply understanding people from their LinkedIn profiles.' },
        { role: 'user', content: analysisPrompt },
      ],
      temperature: 0.7,
      max_tokens: 600,
    });

    const profileAnalysis = analysisResponse.choices[0]?.message?.content || '';
    console.log(`[Soul Scan Preview] ✅ Profile analyzed`);

    // Step 2: Generate Soul Scan Message
    console.log(`[Soul Scan Preview] ✍️ Crafting message...`);
    
    const messagePromptData = {
      firstName: prospect.firstName,
      lastName: prospect.lastName,
      fullName: prospect.fullName,
      headline: prospect.headline ?? undefined,
      company: prospect.company ?? undefined,
      position: prospect.position ?? undefined,
      location: prospect.location ?? undefined,
      summary: prospect.summary ?? undefined,
      profileSummary: profileAnalysis,
      painPoints: prospect.painPoints as string[] | undefined,
      interests: prospect.interests as string[] | undefined,
    };

    const messagePrompt = welcomeMessagePrompt(messagePromptData);
    
    const messageResponse = await openai.chat.completions.create({
      model: aiConfig.model,
      messages: [
        { role: 'system', content: WELCOME_MESSAGE_SYSTEM_PROMPT },
        { role: 'user', content: messagePrompt },
      ],
      temperature: 0.8,
      max_tokens: 400,
    });

    const generatedMessage = messageResponse.choices[0]?.message?.content?.trim() || '';
    console.log(`[Soul Scan Preview] ✅ Message crafted (${generatedMessage.length} chars)`);

    res.json({
      success: true,
      prospect: {
        id: prospect.id,
        fullName: prospect.fullName,
        headline: prospect.headline,
        company: prospect.company,
        status: prospect.status,
      },
      soulScan: {
        analysis: profileAnalysis,
      },
      message: {
        content: generatedMessage,
        length: generatedMessage.length,
      },
      note: '⚠️ This is a PREVIEW only. Message was NOT sent. Use /send/:prospectId to actually send.',
    });

  } catch (error: any) {
    console.error('[Soul Scan Preview] Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/v1/dev/soul-scan/send/:prospectId - Soul Scan and SEND message
app.post('/api/v1/dev/soul-scan/send/:prospectId', async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Not available in production' });
  }
  
  try {
    const { prospectId } = req.params;
    
    // Import Soul Scan functions
    const { openai, aiConfig } = await import('./config/openai.js');
    const { profileAnalysisPrompt } = await import('./modules/ai/prompts/profile-analysis.js');
    const { welcomeMessagePrompt, WELCOME_MESSAGE_SYSTEM_PROMPT } = await import('./modules/ai/prompts/welcome-message.js');
    const { linkedinService } = await import('./modules/linkedin/linkedin.service.js');

    if (!aiConfig.enabled || !openai) {
      return res.status(400).json({ error: 'AI features not configured' });
    }

    // Get prospect
    const prospect = await prisma.prospect.findUnique({
      where: { id: prospectId },
      include: { linkedInAccount: true },
    });

    if (!prospect) {
      return res.status(404).json({ error: 'Prospect not found' });
    }

    if (prospect.sentFirstMessage) {
      return res.status(400).json({ error: 'Message already sent to this prospect' });
    }

    const attendeeId = prospect.attendeeId || prospect.attendeeProviderId || prospect.linkedInId;
    if (!attendeeId) {
      return res.status(400).json({ error: 'No attendee ID found - cannot send message' });
    }

    if (!prospect.linkedInAccount?.unipileId) {
      return res.status(400).json({ error: 'No active LinkedIn account' });
    }

    console.log(`[Soul Scan SEND] 🔮 Starting Soul Scan for ${prospect.fullName}...`);

    // Step 1: Soul Scan Analysis
    const profileData = {
      firstName: prospect.firstName,
      lastName: prospect.lastName,
      fullName: prospect.fullName,
      headline: prospect.headline ?? undefined,
      location: prospect.location ?? undefined,
      company: prospect.company ?? undefined,
      position: prospect.position ?? undefined,
      summary: prospect.summary ?? undefined,
      jobDescription: prospect.jobDescription ?? undefined,
    };

    console.log(`[Soul Scan SEND] 🧠 Analyzing profile...`);
    const analysisPrompt = profileAnalysisPrompt(profileData);
    
    const analysisResponse = await openai.chat.completions.create({
      model: aiConfig.model,
      messages: [
        { role: 'system', content: 'You are an expert at deeply understanding people from their LinkedIn profiles.' },
        { role: 'user', content: analysisPrompt },
      ],
      temperature: 0.7,
      max_tokens: 600,
    });

    const profileAnalysis = analysisResponse.choices[0]?.message?.content || '';

    // Step 2: Generate Soul Scan Message
    console.log(`[Soul Scan SEND] ✍️ Crafting message...`);
    
    const messagePromptData = {
      firstName: prospect.firstName,
      lastName: prospect.lastName,
      fullName: prospect.fullName,
      headline: prospect.headline ?? undefined,
      company: prospect.company ?? undefined,
      position: prospect.position ?? undefined,
      location: prospect.location ?? undefined,
      summary: prospect.summary ?? undefined,
      profileSummary: profileAnalysis,
    };

    const messagePrompt = welcomeMessagePrompt(messagePromptData);
    
    const messageResponse = await openai.chat.completions.create({
      model: aiConfig.model,
      messages: [
        { role: 'system', content: WELCOME_MESSAGE_SYSTEM_PROMPT },
        { role: 'user', content: messagePrompt },
      ],
      temperature: 0.8,
      max_tokens: 400,
    });

    const generatedMessage = messageResponse.choices[0]?.message?.content?.trim() || '';
    console.log(`[Soul Scan SEND] ✅ Message crafted (${generatedMessage.length} chars)`);

    // Step 3: SEND the message
    console.log(`[Soul Scan SEND] 📤 Sending message to ${prospect.fullName}...`);
    
    await linkedinService.sendMessageToConnectedUser({
      tenantId: prospect.tenantId,
      linkedinProfileId: attendeeId,
      message: generatedMessage,
    });

    // Step 4: Update prospect
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        profileSummary: profileAnalysis,
        adjustedMessage1: generatedMessage,
        sentFirstMessage: true,
        firstMessageSentAt: new Date(),
        lastMessageAt: new Date(),
        status: 'MESSAGE_1_SENT',
        messagesSentCount: { increment: 1 },
        totalMessageCount: { increment: 1 },
      },
    });

    console.log(`[Soul Scan SEND] ✅ Message SENT to ${prospect.fullName} 💫`);

    res.json({
      success: true,
      prospect: {
        id: prospect.id,
        fullName: prospect.fullName,
        headline: prospect.headline,
      },
      soulScan: {
        analysis: profileAnalysis,
      },
      message: {
        content: generatedMessage,
        length: generatedMessage.length,
        sentAt: new Date().toISOString(),
      },
      status: '✅ MESSAGE SENT SUCCESSFULLY',
    });

  } catch (error: any) {
    console.error('[Soul Scan SEND] Error:', error);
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
