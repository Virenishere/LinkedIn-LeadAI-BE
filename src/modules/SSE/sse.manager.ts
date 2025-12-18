import { Response } from 'express';

type SSEClient = {
  userId: string;
  res: Response;
};

const clients = new Map<string, SSEClient>();

export function addClient(userId: string, res: Response) {
  clients.set(userId, { userId, res });
  console.log(`✅ SSE Client connected: ${userId}. Total clients: ${clients.size}`);
}

export function removeClient(userId: string) {
  clients.delete(userId);
  console.log(`❌ SSE Client disconnected: ${userId}. Total clients: ${clients.size}`);
}

export function pushToClient(userId: string, data: any) {
  const client = clients.get(userId);
  if (!client) {
    console.log(`⚠️ No SSE client found for user: ${userId}`);
    return false;
  }

  try {
    client.res.write(`data: ${JSON.stringify(data)}\n\n`);
    console.log(`📤 Pushed data to user ${userId}:`, data.type);
    return true;
  } catch (err) {
    console.error(`❌ Failed to push to client ${userId}:`, err);
    removeClient(userId);
    return false;
  }
}

export function broadcastToAll(data: any) {
  let successCount = 0;
  clients.forEach((client) => {
    try {
      client.res.write(`data: ${JSON.stringify(data)}\n\n`);
      successCount++;
    } catch (err) {
      console.error(`Failed to push to client ${client.userId}:`, err);
      removeClient(client.userId);
    }
  });
  console.log(`📡 Broadcasted to ${successCount}/${clients.size} clients`);
}

export function getConnectedClients() {
  return Array.from(clients.keys());
}
