import { Server as SocketIOServer, Socket } from 'socket.io';
import type { Server as HTTPServer } from 'http';
import type { Express } from 'express';

/**
 * Socket.io Configuration
 * Handles real-time WebSocket connections for notifications
 */

export interface SocketConfig {
  cors: {
    origin: string | string[];
    credentials: boolean;
  };
  path: string;
  transports: string[];
}

const clientUrls = process.env.CLIENT_URL?.split(',').map(url => url.trim()) || ['http://localhost:3000'];

export const socketConfig: SocketConfig = {
  cors: {
    origin: clientUrls.length === 1 ? clientUrls[0]! : clientUrls,
    credentials: true,
  },
  path: '/socket.io',
  transports: ['websocket', 'polling'],
};

let io: SocketIOServer | null = null;

/**
 * Initialize Socket.io server
 */
export function initializeSocket(server: HTTPServer): SocketIOServer {
  if (io) {
    return io;
  }

  io = new SocketIOServer(server, {
    cors: socketConfig.cors,
    path: socketConfig.path,
    transports: socketConfig.transports as any,
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  // Authentication middleware
  io.use((socket: Socket, next: (err?: Error) => void) => {
    const token = socket.handshake.auth.token || socket.handshake.headers.authorization?.replace('Bearer ', '');
    
    if (!token) {
      return next(new Error('Authentication error: No token provided'));
    }

    // TODO: Verify JWT token here
    // For now, we'll allow connection and verify in event handlers
    next();
  });

  io.on('connection', (socket: Socket) => {
    console.log(`✅ Socket connected: ${socket.id}`);

    // Join tenant room for multi-tenancy
    socket.on('join:tenant', (tenantId: string) => {
      if (typeof tenantId === 'string' && tenantId.trim()) {
        socket.join(`tenant:${tenantId}`);
        console.log(`Socket ${socket.id} joined tenant: ${tenantId}`);
      }
    });

    // Join user room
    socket.on('join:user', (userId: string) => {
      if (typeof userId === 'string' && userId.trim()) {
        socket.join(`user:${userId}`);
        console.log(`Socket ${socket.id} joined user: ${userId}`);
      }
    });

    socket.on('disconnect', (reason: string) => {
      console.log(`⚠️ Socket disconnected: ${socket.id}, reason: ${reason}`);
    });

    socket.on('error', (error: Error) => {
      console.error(`❌ Socket error for ${socket.id}:`, error);
    });
  });

  return io;
}

/**
 * Get Socket.io instance
 */
export function getSocketIO(): SocketIOServer {
  if (!io) {
    throw new Error('Socket.io not initialized. Call initializeSocket() first.');
  }
  return io;
}

/**
 * Emit event to specific tenant
 */
export function emitToTenant(tenantId: string, event: string, data: any) {
  if (io) {
    io.to(`tenant:${tenantId}`).emit(event, data);
  }
}

/**
 * Emit event to specific user
 */
export function emitToUser(userId: string, event: string, data: any) {
  if (io) {
    io.to(`user:${userId}`).emit(event, data);
  }
}

export default { initializeSocket, getSocketIO, emitToTenant, emitToUser };