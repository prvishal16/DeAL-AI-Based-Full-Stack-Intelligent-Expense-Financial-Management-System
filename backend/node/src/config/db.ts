import mongoose from 'mongoose';
import { env } from './env';

mongoose.set('strictQuery', true);
mongoose.set('bufferCommands', false);

let listenersAttached = false;

function attachConnectionListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  mongoose.connection.on('connected', () => console.log('[deal-api] MongoDB connected.'));
  mongoose.connection.on('disconnected', () => console.warn('[deal-api] MongoDB disconnected.'));
  mongoose.connection.on('error', (error) => console.error('[deal-api] MongoDB error', error.message));
}

export async function connectDatabase(): Promise<typeof mongoose> {
  if (!env.mongodbUri) {
    throw new Error('MONGODB_URI is not configured.');
  }
  attachConnectionListeners();
  return mongoose.connect(env.mongodbUri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 8000,
  });
}

export function databaseState(): string {
  switch (mongoose.connection.readyState) {
    case 1: return 'connected';
    case 2: return 'connecting';
    case 3: return 'disconnecting';
    default: return 'disconnected';
  }
}
