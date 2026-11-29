import http from 'http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import {
  SharedRoomStore,
  createRedisClient,
  getRedisConnectionUrl,
  getUpdatedClockTimes,
  RoomCreatePayload,
  RoomJoinPayload,
} from './_shared/redisRoomStore.js';

const VERCEL_PROJECT_ORIGIN_RE = /^https:\/\/chessverse3d(?:-[a-z0-9-]+)?\.vercel\.app$/i;

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  const raw = (process.env.CORS_ORIGIN || '*').trim();
  if (!raw || raw === '*') return true;
  const clean = origin.trim().replace(/\/+$/, '');
  if (VERCEL_PROJECT_ORIGIN_RE.test(clean)) return true;
  const list = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return list.includes(clean);
}

const server = http.createServer((req, res) => {
  if (req.url && !req.url.startsWith('/api/socket-io')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', websocketPath: '/api/socket-io' }));
  }
});

const io = new Server(server, {
  path: '/api/socket-io',
  addTrailingSlash: false,
  transports: ['websocket', 'polling'],
  allowUpgrades: true,
  perMessageDeflate: false,
  pingTimeout: 30000,
  pingInterval: 10000,
  cors: {
    origin: (origin, cb) => {
      if (isOriginAllowed(origin)) cb(null, true);
      else cb(new Error('Origin not allowed by CORS'));
    },
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

const configuredRedisUrl = getRedisConnectionUrl();
const commandClient = configuredRedisUrl ? createRedisClient(configuredRedisUrl) : null;
const pubClient = configuredRedisUrl ? createRedisClient(configuredRedisUrl) : null;
const subClient = pubClient ? pubClient.duplicate() : null;

if (commandClient && pubClient && subClient) {
  commandClient.on('error', (err) => console.error('[Redis command]', err?.message || err));
  pubClient.on('error', (err) => console.error('[Redis pub]', err?.message || err));
  subClient.on('error', (err) => console.error('[Redis sub]', err?.message || err));
  // Attach RedisAdapter before any Socket connects so Socket #1 captures RedisAdapter
  // on construction rather than the temporary default in-memory Adapter.
  io.adapter(createAdapter(pubClient, subClient));
}

const staticStore = new SharedRoomStore(commandClient);
let initPromise: Promise<SharedRoomStore> | null = null;

async function ensureClientReady(client: NonNullable<typeof commandClient>): Promise<void> {
  if (client.status === 'ready') return;
  if (client.status === 'wait' || client.status === 'close' || client.status === 'end') {
    await client.connect();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onErr = (e: Error) => {
      cleanup();
      reject(e);
    };
    const cleanup = () => {
      client.off('ready', onReady);
      client.off('error', onErr);
    };
    client.once('ready', onReady);
    client.once('error', onErr);
  });
}

async function ensureStore(): Promise<SharedRoomStore> {
  if (!configuredRedisUrl) {
    if (process.env.VERCEL === '1') {
      throw new Error(
        'Shared Redis database (REDIS_URL / KV_URL) is required for Vercel multi-instance WebSockets. Install Upstash for Redis in Vercel Marketplace.'
      );
    }
    return staticStore;
  }

  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (commandClient && pubClient && subClient) {
      await Promise.all([
        ensureClientReady(commandClient),
        ensureClientReady(pubClient),
        ensureClientReady(subClient),
      ]);
      await commandClient.ping();
    }
    return staticStore;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

io.use((_socket, next) => {
  ensureStore()
    .then(() => next())
    .catch((err) => next(err instanceof Error ? err : new Error(String(err))));
});

io.on('connection', (socket) => {
  socket.on('room:create', async (payload: RoomCreatePayload, callback) => {
    try {
      const store = await ensureStore();
      if (!(await store.isRateAllowed(socket.id))) {
        if (typeof callback === 'function') callback({ success: false, error: 'Too many requests. Please wait a moment.' });
        return;
      }
      const { room, player } = await store.createRoom(socket.id, payload);
      await socket.join(room.roomId);
      const response = { success: true, room, player };
      socket.emit('room:created', response);
      if (typeof callback === 'function') callback(response);
    } catch (err: any) {
      const errRes = { success: false, error: err?.message || 'Failed to create room' };
      socket.emit('room:error', { message: errRes.error });
      if (typeof callback === 'function') callback(errRes);
    }
  });

  socket.on('room:join', async (payload: RoomJoinPayload, callback) => {
    try {
      const store = await ensureStore();
      if (!(await store.isRateAllowed(socket.id))) {
        if (typeof callback === 'function') callback({ success: false, error: 'Too many requests. Please wait a moment.' });
        return;
      }
      const result = await store.joinRoom(socket.id, payload);
      if (!result.success || !result.room || !result.player) {
        if (typeof callback === 'function') callback(result);
        socket.emit('room:error', { message: result.error });
        return;
      }
      await socket.join(result.room.roomId);
      socket.emit('room:joined', { success: true, room: result.room, player: result.player });
      socket.to(result.room.roomId).emit('room:opponent-connected', {
        opponent: result.player,
        room: result.room,
      });
      io.to(result.room.roomId).emit('game:state', result.room);
      if (typeof callback === 'function') callback({ success: true, room: result.room, player: result.player });
    } catch (err: any) {
      const errRes = { success: false, error: err?.message || 'Failed to join room' };
      socket.emit('room:error', { message: errRes.error });
      if (typeof callback === 'function') callback(errRes);
    }
  });

  socket.on('room:leave', async (_payload: unknown, callback) => {
    try {
      const store = await ensureStore();
      const res = await store.leaveRoom(socket.id);
      if (res.removedRoomId) {
        await socket.leave(res.removedRoomId);
      } else if (res.room && res.player) {
        await socket.leave(res.room.roomId);
        socket.to(res.room.roomId).emit('room:opponent-disconnected', {
          playerColor: res.player.color,
          playerName: res.player.name,
          gracePeriodSeconds: 60,
        });
      }
      if (typeof callback === 'function') callback({ success: true });
    } catch {
      if (typeof callback === 'function') callback({ success: false });
    }
  });

  socket.on('room:reconnect', async (payload: { roomId?: string; roomCode?: string; playerId: string }, callback) => {
    try {
      const store = await ensureStore();
      const key = payload?.roomId || payload?.roomCode || '';
      const result = await store.reconnectPlayer(socket.id, key, payload?.playerId);
      if (result.success && result.room && result.player) {
        await socket.join(result.room.roomId);
        const times = getUpdatedClockTimes(result.room.clock);
        const syncedRoom = {
          ...result.room,
          clock: {
            ...result.room.clock,
            whiteTimeMs: times.whiteMs,
            blackTimeMs: times.blackMs,
          },
        };
        socket.emit('room:reconnected', { success: true, room: syncedRoom, player: result.player });
        socket.to(result.room.roomId).emit('room:opponent-reconnected', { player: result.player });
        io.to(result.room.roomId).emit('game:state', syncedRoom);
        if (typeof callback === 'function') callback({ success: true, room: syncedRoom, player: result.player });
      } else {
        if (typeof callback === 'function') callback({ success: false, error: result.error || 'Unable to reconnect' });
      }
    } catch (err: any) {
      if (typeof callback === 'function') callback({ success: false, error: err?.message || 'Unable to reconnect' });
    }
  });

  socket.on('game:move', async (payload, callback) => {
    try {
      const store = await ensureStore();
      if (!(await store.isRateAllowed(socket.id))) {
        if (typeof callback === 'function') callback({ success: false, error: 'Move rate limit exceeded' });
        return;
      }
      const res = await store.makeMove(payload);
      if (!res.success || !res.room || !res.move || !res.playerColor || !res.nextColor) {
        if (res.timeout && res.room) {
          io.to(res.room.roomId).emit('game:finished', {
            reason: 'timeout',
            winner: res.room.winner,
            status: 'timeout',
            room: res.room,
          });
        }
        if (typeof callback === 'function') callback({ success: false, error: res.error || 'Illegal move' });
        return;
      }

      const times = getUpdatedClockTimes(res.room.clock);
      const moveBroadcast = {
        move: res.move,
        fen: res.room.fen,
        turn: res.nextColor,
        status: res.room.status,
        winner: res.room.winner,
        isCheck: res.isCheck,
        isCheckmate: res.isCheckmate,
        isDraw: res.isDraw,
        drawReason: res.drawReason,
        clock: {
          whiteTimeMs: times.whiteMs,
          blackTimeMs: times.blackMs,
          activeColor: res.nextColor,
          isRunning: !res.room.winner,
        },
      };

      io.to(res.room.roomId).emit('game:move', moveBroadcast);
      io.to(res.room.roomId).emit('game:turn', { turn: res.nextColor });
      if (res.isCheck) io.to(res.room.roomId).emit('game:check', { checkedColor: res.nextColor });
      if (res.isCheckmate) {
        io.to(res.room.roomId).emit('game:checkmate', { winner: res.playerColor, room: res.room });
        io.to(res.room.roomId).emit('game:finished', { reason: 'checkmate', winner: res.playerColor, room: res.room });
      } else if (res.isDraw) {
        io.to(res.room.roomId).emit('game:draw', { reason: res.drawReason, room: res.room });
        io.to(res.room.roomId).emit('game:finished', { reason: res.drawReason, winner: 'draw', room: res.room });
      }

      if (typeof callback === 'function') callback({ success: true, move: res.move });
    } catch (err: any) {
      if (typeof callback === 'function') callback({ success: false, error: err?.message || 'Move failed' });
    }
  });

  socket.on('game:check-timeout', async (payload: { roomCode: string }) => {
    try {
      const store = await ensureStore();
      const res = await store.checkAndApplyTimeout(payload?.roomCode);
      if (res.timedOut && res.room) {
        io.to(res.room.roomId).emit('game:finished', {
          reason: 'timeout',
          winner: res.room.winner,
          status: 'timeout',
          room: res.room,
        });
      }
    } catch {
      // Safe fallback
    }
  });

  socket.on('game:resign', async (payload: { roomCode: string; playerId: string }, callback) => {
    try {
      const store = await ensureStore();
      const res = await store.resignGame(payload.roomCode, payload.playerId);
      if (res.success && res.room && res.winner) {
        io.to(res.room.roomId).emit('game:resign', { resignedBy: res.resignedBy, winner: res.winner, room: res.room });
        io.to(res.room.roomId).emit('game:finished', { reason: 'resignation', winner: res.winner, room: res.room });
        if (typeof callback === 'function') callback({ success: true });
      } else if (typeof callback === 'function') {
        callback({ success: false, error: 'Game cannot be resigned now' });
      }
    } catch {
      if (typeof callback === 'function') callback({ success: false, error: 'Resign failed' });
    }
  });

  socket.on('game:offer-draw', async (payload: { roomCode: string; playerId: string }, callback) => {
    try {
      const store = await ensureStore();
      const res = await store.offerDraw(payload.roomCode, payload.playerId);
      if (res.success && res.room) {
        socket.to(res.room.roomId).emit('game:offer-draw', { fromColor: res.fromColor });
        if (typeof callback === 'function') callback({ success: true });
      }
    } catch {
      // Ignore
    }
  });

  socket.on('game:accept-draw', async (payload: { roomCode: string; playerId: string }, callback) => {
    try {
      const store = await ensureStore();
      const res = await store.resolveDrawOffer(payload.roomCode, true);
      if (res.success && res.room) {
        io.to(res.room.roomId).emit('game:accept-draw', { room: res.room });
        io.to(res.room.roomId).emit('game:finished', { reason: 'agreement', winner: 'draw', room: res.room });
        if (typeof callback === 'function') callback({ success: true });
      }
    } catch {
      // Ignore
    }
  });

  socket.on('game:reject-draw', async (payload: { roomCode: string; playerId: string }, callback) => {
    try {
      const store = await ensureStore();
      const res = await store.resolveDrawOffer(payload.roomCode, false);
      if (res.room) socket.to(res.room.roomId).emit('game:reject-draw');
      if (typeof callback === 'function') callback({ success: true });
    } catch {
      // Ignore
    }
  });

  socket.on('game:rematch', async (payload: { roomCode: string; playerId: string }, callback) => {
    try {
      const store = await ensureStore();
      const res = await store.rematchRoom(payload?.roomCode, payload?.playerId);
      if (res.success && res.room) {
        io.to(res.room.roomId).emit('game:rematch', { room: res.room });
        if (typeof callback === 'function') callback({ success: true, room: res.room });
      } else if (typeof callback === 'function') {
        callback({ success: false, error: res.error || 'Both players must be seated to rematch' });
      }
    } catch {
      if (typeof callback === 'function') callback({ success: false, error: 'Rematch failed' });
    }
  });

  socket.on('disconnect', async () => {
    try {
      const store = await ensureStore();
      const { room, player } = await store.handleDisconnect(socket.id);
      if (room && player) {
        socket.to(room.roomId).emit('room:opponent-disconnected', {
          playerColor: player.color,
          playerName: player.name,
          gracePeriodSeconds: 60,
        });
      }
    } catch {
      // Ignore
    }
  });
});

export default server;
