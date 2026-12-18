import http from 'node:http';
import mongoose from 'mongoose';
import { app } from './app';
import { connectDatabase } from './config/db';
import { env } from './config/env';
import { createSocketServer } from './sockets';

const server = http.createServer(app);
createSocketServer(server);

server.listen(env.port, () => {
  console.log(`[deal-api] listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

let shuttingDown = false;
let reconnectTimer: NodeJS.Timeout | null = null;

async function connectWithRetry(attempt = 0): Promise<void> {
  if (shuttingDown) return;
  try {
    await connectDatabase();
  } catch (error) {
    console.error('[deal-api] MongoDB connection failed:', (error as Error).message);
    const delay = Math.min(30_000, 2_000 * 2 ** Math.min(attempt, 4));
    reconnectTimer = setTimeout(() => void connectWithRetry(attempt + 1), delay);
    reconnectTimer.unref();
  }
}

if (env.mongodbUri) {
  void connectWithRetry();
}

async function shutdown(signal: string): Promise<void> {
  shuttingDown = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  console.log(`[deal-api] ${signal} received, shutting down.`);
  server.close(() => {
    void mongoose.disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[deal-api] unhandled rejection', reason);
});
