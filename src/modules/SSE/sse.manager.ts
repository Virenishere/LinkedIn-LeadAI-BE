import { Response } from 'express';

type SSEClient = {
  userId: string;
  res: Response;
  connectedAt: Date;
};

const clients = new Map<string, SSEClient>();

/**
 * Add a new SSE client
 */
export function addClient(userId: string, res: Response) {
  // Remove existing client if any (prevent duplicate connections)
  if (clients.has(userId)) {
    const existingClient = clients.get(userId);
    console.log(`⚠️ Replacing existing SSE connection for user: ${userId}`);
    
    // Clean up old connection properly
    try {
      if (existingClient && !existingClient.res.writableEnded) {
        existingClient.res.end();
      }
    } catch (err) {
      // Ignore errors when closing old connection
    }
    
    clients.delete(userId);
  }

  clients.set(userId, {
    userId,
    res,
    connectedAt: new Date(),
  });

  console.log(`✅ SSE Client connected: ${userId}. Total clients: ${clients.size}`);
}

/**
 * Remove an SSE client
 */
export function removeClient(userId: string) {
  const client = clients.get(userId);

  if (client) {
    // Try to end the response gracefully
    try {
      if (!client.res.writableEnded) {
        client.res.end();
      }
    } catch (err) {
      console.error(`⚠️ Error closing response for ${userId}:`, err);
    }

    clients.delete(userId);
    console.log(`❌ SSE Client disconnected: ${userId}. Total clients: ${clients.size}`);
  }
}

/**
 * Push data to a specific client
 */
export function pushToClient(userId: string, data: any): boolean {
  const client = clients.get(userId);

  if (!client) {
    console.log(`⚠️ No SSE client found for user: ${userId}`);
    return false;
  }

  // Check if response is still writable
  if (client.res.writableEnded || client.res.socket?.destroyed) {
    console.log(`⚠️ Connection already closed for user: ${userId}`);
    removeClient(userId);
    return false;
  }

  try {
    const message = `data: ${JSON.stringify(data)}\n\n`;
    client.res.write(message);
    console.log(`📤 Pushed data to user ${userId}:`, data.type);
    return true;
  } catch (err: any) {
    console.error(`❌ Failed to push to client ${userId}:`, err.message);
    removeClient(userId);
    return false;
  }
}

/**
 * Broadcast to all connected clients
 */
export function broadcastToAll(data: any) {
  let successCount = 0;
  const failedClients: string[] = [];

  clients.forEach((client) => {
    try {
      if (client.res.writableEnded || client.res.socket?.destroyed) {
        failedClients.push(client.userId);
        return;
      }

      client.res.write(`data: ${JSON.stringify(data)}\n\n`);
      successCount++;
    } catch (err) {
      console.error(`Failed to push to client ${client.userId}:`, err);
      failedClients.push(client.userId);
    }
  });

  // Clean up failed clients
  failedClients.forEach((userId) => removeClient(userId));

  console.log(`📡 Broadcasted to ${successCount}/${clients.size} clients`);

  return { successCount, failedCount: failedClients.length };
}

/**
 * Get list of connected client IDs
 */
export function getConnectedClients(): string[] {
  return Array.from(clients.keys());
}

/**
 * Get client info including connection time
 */
export function getClientInfo(userId: string) {
  const client = clients.get(userId);
  if (!client) return null;

  return {
    userId: client.userId,
    connectedAt: client.connectedAt,
    isConnected: !client.res.writableEnded && !client.res.socket?.destroyed,
  };
}

/**
 * Get all clients info
 */
export function getAllClientsInfo() {
  const info: any[] = [];

  clients.forEach((client) => {
    info.push({
      userId: client.userId,
      connectedAt: client.connectedAt,
      isConnected: !client.res.writableEnded && !client.res.socket?.destroyed,
    });
  });

  return info;
}

/**
 * Clean up stale connections
 */
export function cleanupStaleConnections() {
  const staleClients: string[] = [];

  clients.forEach((client) => {
    if (client.res.writableEnded || client.res.socket?.destroyed) {
      staleClients.push(client.userId);
    }
  });

  staleClients.forEach((userId) => removeClient(userId));

  if (staleClients.length > 0) {
    console.log(`🧹 Cleaned up ${staleClients.length} stale connections`);
  }

  return staleClients.length;
}

// Run cleanup every 5 minutes
setInterval(cleanupStaleConnections, 5 * 60 * 1000);
