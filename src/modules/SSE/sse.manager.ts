import { Response } from "express";

type SSEClient = {
  userId: string;
  res: Response;
};

const clients = new Map<string, SSEClient>();

export function addClient(userId: string, res: Response) {
  clients.set(userId, { userId, res });
}

export function removeClient(userId: string) {
  clients.delete(userId);
}

export function pushToClient(userId: string, data: any) {
  const client = clients.get(userId);
  if (!client) return;

  client.res.write(`data: ${JSON.stringify(data)}\n\n`);
}
