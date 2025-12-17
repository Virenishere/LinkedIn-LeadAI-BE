import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { prisma } from './db/prisma/client.js';
import routes from './routes/index.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { limiter } from './middlewares/rateLimit.middleware.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { verifyAccessToken } from './utils/auth.js';

const app = express();
const httpServer = createServer(app);
const PORT = process.env.PORT || 8000;

// CORS Configuration
const corsOptions = {
  origin: process.env.CLIENT_URL || 'http://localhost:3000',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

// MIDDLEWARES -------------------
app.use(express.json());
app.use(cookieParser());
app.use(limiter);
app.use(cors(corsOptions));

// SOCKET.IO SETUP -------------------
const io = new Server(httpServer, {
  cors: corsOptions,
  transports: ['websocket', 'polling'],
  pingTimeout: 60000,
  pingInterval: 25000,
});

// Socket.IO Authentication Middleware
io.use(async (socket, next) => {
  try {
    const token =
      socket.handshake.auth.token || socket.handshake.headers.authorization?.split(' ')[1];

    if (!token) {
      return next(new Error('Authentication token required'));
    }

    // Verify token
    const payload = verifyAccessToken(token);

    // Fetch user details
    if (payload.role === 'ADMIN') {
      const admin = await prisma.admin.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true, role: true },
      });

      if (!admin) {
        return next(new Error('Admin not found'));
      }

      socket.data.user = {
        id: admin.id,
        email: admin.email,
        role: admin.role,
        tenantId: null,
        isAdmin: true,
      };
    } else {
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true, tenantId: true, role: true },
      });

      if (!user || !user.tenantId) {
        return next(new Error('User not found or no tenant'));
      }

      socket.data.user = {
        id: user.id,
        email: user.email,
        role: user.role,
        tenantId: user.tenantId,
        isAdmin: false,
      };
    }

    console.log(`✅ Socket authenticated: ${socket.data.user.email}`);
    next();
  } catch (error) {
    console.error('Socket auth error:', error);
    next(new Error('Invalid token'));
  }
});

// Socket.IO Connection Handler
io.on('connection', (socket) => {
  const user = socket.data.user;
  console.log(`🔌 User connected: ${user.email} (${socket.id})`);

  // IMPORTANT: Join user-specific room
  socket.join(`user:${user.id}`);
  console.log(`👤 Joined room: user:${user.id}`);

  // IMPORTANT: Join tenant-specific room (if not admin)
  if (user.tenantId) {
    socket.join(`tenant:${user.tenantId}`);
    console.log(`🏢 Joined room: tenant:${user.tenantId}`);
    console.log(`📊 User ${user.email} is now listening for messages in tenant:${user.tenantId}`);
  }

  // Log all rooms this socket is in
  console.log(`📋 Socket ${socket.id} is in rooms:`, Array.from(socket.rooms));

  // Handle disconnect
  socket.on('disconnect', (reason) => {
    console.log(`🔌 User disconnected: ${user.email} (${reason})`);
  });

  // Handle errors
  socket.on('error', (error) => {
    console.error(`Socket error for ${user.email}:`, error);
  });

  // Optional: Handle ping/pong for custom heartbeat
  socket.on('ping', () => {
    socket.emit('pong', { timestamp: Date.now() });
  });

  // Send initial connection confirmation to client
  socket.emit('connected', {
    message: 'WebSocket connection established',
    userId: user.id,
    tenantId: user.tenantId,
    rooms: Array.from(socket.rooms),
    timestamp: new Date().toISOString(),
  });
});

// Export io for use in controllers/webhooks
export { io };

// ROUTES --------------------------
app.get('/', (req, res) => {
  res.send('Server is running');
});

app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    // Get detailed socket information
    const sockets = await io.fetchSockets();
    const socketInfo = sockets.map((s) => ({
      id: s.id,
      user: s.data.user?.email,
      tenantId: s.data.user?.tenantId,
      rooms: Array.from(s.rooms),
    }));

    res.status(200).json({
      status: 'healthy',
      database: 'connected',
      websocket: 'active',
      connectedClients: io.engine.clientsCount,
      sockets: socketInfo,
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

// Test broadcast endpoint - VERY USEFUL FOR DEBUGGING
app.get('/test-broadcast/:tenantId', async (req, res) => {
  const { tenantId } = req.params;

  console.log(`\n🧪 ========== TEST BROADCAST ==========`);
  console.log(`🎯 Target: tenant:${tenantId}`);

  // Get all sockets in this tenant room
  const socketsInRoom = await io.in(`tenant:${tenantId}`).fetchSockets();
  console.log(`📊 Found ${socketsInRoom.length} sockets in tenant:${tenantId}`);

  socketsInRoom.forEach((s) => {
    console.log(`  ✅ Socket ${s.id} (${s.data.user?.email})`);
    console.log(`     Rooms: ${Array.from(s.rooms).join(', ')}`);
  });

  if (socketsInRoom.length === 0) {
    console.log(`⚠️  WARNING: No sockets found in tenant:${tenantId}`);
    console.log(`   Make sure:`);
    console.log(`   1. A user is connected via WebSocket`);
    console.log(`   2. The user belongs to tenant ${tenantId}`);
    console.log(`   3. Room joining is working (check server logs)`);
  }

  // Broadcast test message
  io.to(`tenant:${tenantId}`).emit('webhook:message', {
    type: 'TEST_MESSAGE',
    data: {
      event: 'TEST',
      message: 'This is a test broadcast from the server!',
      sender: { attendee_name: 'Test Sender' },
      attendees: [{ attendee_name: 'Test User' }],
      timestamp: new Date().toISOString(),
    },
    timestamp: new Date().toISOString(),
  });

  console.log(`✅ Test broadcast sent to tenant:${tenantId}`);
  console.log(`========================================\n`);

  res.json({
    success: true,
    tenantId,
    socketsInRoom: socketsInRoom.length,
    sockets: socketsInRoom.map((s) => ({
      id: s.id,
      user: s.data.user?.email,
      rooms: Array.from(s.rooms),
    })),
    message:
      socketsInRoom.length > 0
        ? `Broadcast sent to ${socketsInRoom.length} client(s)`
        : 'No clients connected to this tenant room',
  });
});

app.use('/api/v1', routes);
app.use(errorHandler);

// START SERVER ---------------------
const startServer = async () => {
  try {
    await prisma.$connect();
    console.log('✅ Database connected');

    httpServer.listen(PORT, () => {
      console.log(`\n${'='.repeat(50)}`);
      console.log(`🚀 Server running at http://localhost:${PORT}`);
      console.log(`🔌 WebSocket server active`);
      console.log(`🩺 Health check: http://localhost:${PORT}/health`);
      console.log(`🧪 Test broadcast: http://localhost:${PORT}/test-broadcast/{tenantId}`);
      console.log(`${'='.repeat(50)}\n`);
    });
  } catch (error) {
    console.error('❌ Server failed to start:', error);
    process.exit(1);
  }
};

startServer();

export default app;
