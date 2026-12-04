import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { allowedOrigins } from '../config/env';
import { verifyAccessToken } from '../middleware/auth';

let io: Server | null = null;

export function emitToUser(userId: string, event: string, payload: unknown): void {
  io?.to(`user:${userId}`).emit(event, payload);
}

export function createSocketServer(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    serveClient: false,
  });

  io.use((socket, next) => {
    const authToken = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
    const queryToken = typeof socket.handshake.query?.token === 'string' ? socket.handshake.query.token : '';
    const header = socket.handshake.headers.authorization;
    const token = authToken || queryToken || (typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '');
    if (!token) {
      next(new Error('unauthorized'));
      return;
    }
    try {
      const claims = verifyAccessToken(token);
      socket.data.userId = claims.sub;
      socket.data.email = claims.email;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const userId = String(socket.data.userId ?? '');
    if (!userId) {
      socket.disconnect(true);
      return;
    }
    void socket.join(`user:${userId}`);
    socket.emit('connected', { userId, at: new Date().toISOString() });
  });

  return io;
}
