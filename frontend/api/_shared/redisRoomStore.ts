import { randomBytes, randomInt } from 'crypto';
import { Chess } from 'chess.js';
import Redis from 'ioredis';

export type PieceColor = 'w' | 'b';

export type GameStatus =
  | 'waiting'
  | 'active'
  | 'check'
  | 'checkmate'
  | 'stalemate'
  | 'draw-repetition'
  | 'draw-fifty-move'
  | 'draw-insufficient'
  | 'draw-agreement'
  | 'resigned'
  | 'timeout'
  | 'abandoned';

export interface PlayerSession {
  socketId: string;
  playerId: string;
  name: string;
  color: PieceColor;
  connected: boolean;
  disconnectedAt?: number;
}

export interface TimeControl {
  name: string;
  initialMinutes: number;
  incrementSeconds: number;
}

export interface GameClockState {
  whiteTimeMs: number;
  blackTimeMs: number;
  lastTurnStartTimeMs: number;
  incrementMs: number;
  activeColor: PieceColor;
  isRunning: boolean;
}

export interface MoveRecord {
  san: string;
  from: string;
  to: string;
  promotion?: string;
  fenBefore: string;
  fenAfter: string;
  timestamp: number;
  whiteTimeRemainingMs: number;
  blackTimeRemainingMs: number;
}

export interface RoomState {
  roomId: string;
  roomCode: string;
  createdAt: number;
  creatorId: string;
  timeControl: TimeControl;
  players: {
    white?: PlayerSession;
    black?: PlayerSession;
  };
  spectators: string[];
  fen: string;
  history: MoveRecord[];
  status: GameStatus;
  winner?: PieceColor | 'draw';
  drawOfferFrom?: PieceColor | null;
  clock: GameClockState;
}

export interface RoomCreatePayload {
  playerName: string;
  timeControl: TimeControl;
  preferredColor?: 'w' | 'b' | 'random';
}

export interface RoomJoinPayload {
  roomCode: string;
  playerName: string;
}

const ROOM_TTL_WAITING_SEC = 1800; // 30 minutes
const ROOM_TTL_ACTIVE_SEC = 7200; // 2 hours
const ROOM_TTL_FINISHED_SEC = 900; // 15 minutes
const SOCKET_MAP_TTL_SEC = 7200;

export function getRedisConnectionUrl(): string {
  return (process.env.REDIS_URL || process.env.KV_URL || '').trim();
}

export function createRedisClient(url: string): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
    tls: url.startsWith('rediss://') ? { rejectUnauthorized: false } : undefined,
  });
}

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw).replace(/\s+/g, '').trim();
}

export function isValidRoomCode(code: string): boolean {
  return /^\d{6}$/.test(code);
}

export function sanitizeString(input: unknown, maxLen = 30): string {
  if (!input || typeof input !== 'string') return '';
  return input.trim().substring(0, maxLen).replace(/[^a-zA-Z0-9 _-]/g, '');
}

export function generatePlayerId(): string {
  return 'ply_' + randomBytes(8).toString('hex');
}

export function generateRoomCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function getUpdatedClockTimes(clock: GameClockState): {
  whiteMs: number;
  blackMs: number;
  hasTimedOut: boolean;
  timeoutColor?: PieceColor;
} {
  if (!clock.isRunning || clock.lastTurnStartTimeMs === 0) {
    return {
      whiteMs: Math.max(0, clock.whiteTimeMs),
      blackMs: Math.max(0, clock.blackTimeMs),
      hasTimedOut: false,
    };
  }
  const elapsed = Date.now() - clock.lastTurnStartTimeMs;
  let whiteMs = clock.whiteTimeMs;
  let blackMs = clock.blackTimeMs;
  if (clock.activeColor === 'w') {
    whiteMs -= elapsed;
  } else {
    blackMs -= elapsed;
  }
  if (whiteMs <= 0) return { whiteMs: 0, blackMs, hasTimedOut: true, timeoutColor: 'w' };
  if (blackMs <= 0) return { whiteMs, blackMs: 0, hasTimedOut: true, timeoutColor: 'b' };
  return { whiteMs, blackMs, hasTimedOut: false };
}

function getRoomTtlSeconds(room: RoomState): number {
  if (room.status === 'waiting') return ROOM_TTL_WAITING_SEC;
  if (room.status === 'active' || room.status === 'check') return ROOM_TTL_ACTIVE_SEC;
  return ROOM_TTL_FINISHED_SEC;
}

function replayChessFromRoom(room: RoomState): Chess {
  if (!room.history || room.history.length === 0) {
    return new Chess(room.fen);
  }
  try {
    const chess = new Chess();
    for (const move of room.history) {
      chess.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion ? move.promotion.toLowerCase() : undefined,
      });
    }
    if (chess.fen() === room.fen) {
      return chess;
    }
  } catch {
    // Fallback cleanly to stored FEN if history replay diverges
  }
  return new Chess(room.fen);
}

interface StorageDriver {
  get(key: string): Promise<string | null>;
  set(key: string, val: string, ttlSec?: number): Promise<void>;
  setIfAbsent(key: string, val: string, ttlMs: number): Promise<boolean>;
  del(key: string): Promise<void>;
  incrWindowCount(key: string, windowSec: number): Promise<number>;
}

class MemoryDriver implements StorageDriver {
  private map = new Map<string, { val: string; exp?: number }>();
  private counters = new Map<string, { count: number; exp: number }>();

  private prune(key: string) {
    const entry = this.map.get(key);
    if (entry?.exp && Date.now() > entry.exp) {
      this.map.delete(key);
      return null;
    }
    return entry ? entry.val : null;
  }

  async get(key: string) {
    return this.prune(key);
  }

  async set(key: string, val: string, ttlSec?: number) {
    this.map.set(key, { val, exp: ttlSec ? Date.now() + ttlSec * 1000 : undefined });
  }

  async setIfAbsent(key: string, val: string, ttlMs: number) {
    if (this.prune(key) !== null) return false;
    this.map.set(key, { val, exp: Date.now() + ttlMs });
    return true;
  }

  async del(key: string) {
    this.map.delete(key);
  }

  async incrWindowCount(key: string, windowSec: number) {
    const now = Date.now();
    const cur = this.counters.get(key);
    if (!cur || now > cur.exp) {
      this.counters.set(key, { count: 1, exp: now + windowSec * 1000 });
      return 1;
    }
    cur.count += 1;
    return cur.count;
  }
}

class IORedisDriver implements StorageDriver {
  constructor(private redis: Redis) {}

  async get(key: string) {
    return this.redis.get(key);
  }

  async set(key: string, val: string, ttlSec?: number) {
    if (ttlSec) {
      await this.redis.set(key, val, 'EX', ttlSec);
    } else {
      await this.redis.set(key, val);
    }
  }

  async setIfAbsent(key: string, val: string, ttlMs: number) {
    const res = await this.redis.set(key, val, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }

  async del(key: string) {
    await this.redis.del(key);
  }

  async incrWindowCount(key: string, windowSec: number) {
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, windowSec);
    }
    return count;
  }
}

export class SharedRoomStore {
  private driver: StorageDriver;

  constructor(redisClient: Redis | null) {
    this.driver = redisClient ? new IORedisDriver(redisClient) : new MemoryDriver();
  }

  private roomKey = (id: string) => `cv3d:room:${id}`;
  private codeKey = (code: string) => `cv3d:code:${code}`;
  private sockKey = (sid: string) => `cv3d:sock:${sid}`;
  private lockKey = (id: string) => `cv3d:lock:${id}`;

  public async isRateAllowed(key: string, maxRequests = 120, windowSec = 60): Promise<boolean> {
    try {
      const count = await this.driver.incrWindowCount(`cv3d:rl:${key}`, windowSec);
      return count <= maxRequests;
    } catch {
      return true;
    }
  }

  private async withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
    const lk = this.lockKey(roomId);
    const token = randomBytes(4).toString('hex');
    for (let i = 0; i < 40; i++) {
      if (await this.driver.setIfAbsent(lk, token, 2500)) {
        try {
          return await fn();
        } finally {
          await this.driver.del(lk).catch(() => {});
        }
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    return fn();
  }

  public async getRoomById(roomId: string): Promise<RoomState | null> {
    const raw = await this.driver.get(this.roomKey(roomId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as RoomState;
    } catch {
      return null;
    }
  }

  public async getRoomByCode(code: string): Promise<RoomState | null> {
    const clean = normalizeRoomCode(code);
    if (!clean) return null;
    const roomId = await this.driver.get(this.codeKey(clean));
    if (!roomId) return null;
    return this.getRoomById(roomId);
  }

  private async saveRoom(room: RoomState): Promise<void> {
    const ttl = getRoomTtlSeconds(room);
    await Promise.all([
      this.driver.set(this.roomKey(room.roomId), JSON.stringify(room), ttl),
      this.driver.set(this.codeKey(room.roomCode), room.roomId, ttl),
    ]);
  }

  private async removeRoom(room: RoomState): Promise<void> {
    await this.driver.del(this.codeKey(room.roomCode));
    await this.driver.del(this.roomKey(room.roomId));
    if (room.players.white) await this.driver.del(this.sockKey(room.players.white.socketId));
    if (room.players.black) await this.driver.del(this.sockKey(room.players.black.socketId));
  }

  public async createRoom(
    socketId: string,
    payload: RoomCreatePayload
  ): Promise<{ room: RoomState; player: PlayerSession }> {
    const prevRaw = await this.driver.get(this.sockKey(socketId));
    if (prevRaw) {
      try {
        const prev = JSON.parse(prevRaw) as { roomId: string };
        const prevRoom = await this.getRoomById(prev.roomId);
        if (prevRoom && prevRoom.status === 'waiting') {
          await this.removeRoom(prevRoom);
        }
      } catch {
        // Ignore stale pointer
      }
    }

    const roomId = 'room_' + Date.now() + '_' + randomBytes(3).toString('hex');
    let roomCode = '';
    for (let attempt = 0; attempt < 64; attempt++) {
      const candidate = generateRoomCode();
      const reserved = await this.driver.setIfAbsent(
        this.codeKey(candidate),
        roomId,
        ROOM_TTL_WAITING_SEC * 1000
      );
      if (reserved) {
        roomCode = candidate;
        break;
      }
    }
    if (!roomCode) {
      throw new Error('Unable to allocate a unique 6-digit room code. Please try again.');
    }

    const playerId = generatePlayerId();
    const cleanName = sanitizeString(payload?.playerName) || 'Player 1';

    let creatorColor: PieceColor = 'w';
    if (payload?.preferredColor === 'b') creatorColor = 'b';
    else if (payload?.preferredColor === 'random') creatorColor = Math.random() < 0.5 ? 'w' : 'b';

    const rawMinutes = Number(payload?.timeControl?.initialMinutes);
    const rawIncrement = Number(payload?.timeControl?.incrementSeconds);
    const initialMinutes = Number.isFinite(rawMinutes) && rawMinutes >= 0 && rawMinutes <= 180 ? rawMinutes : 10;
    const incrementSeconds = Number.isFinite(rawIncrement) && rawIncrement >= 0 && rawIncrement <= 120 ? rawIncrement : 0;
    const tcName = sanitizeString(payload?.timeControl?.name || 'Rapid 10+0', 28) || 'Rapid 10+0';

    const creatorSession: PlayerSession = {
      socketId,
      playerId,
      name: cleanName,
      color: creatorColor,
      connected: true,
    };

    const ms = initialMinutes * 60 * 1000;
    const room: RoomState = {
      roomId,
      roomCode,
      createdAt: Date.now(),
      creatorId: playerId,
      timeControl: { name: tcName, initialMinutes, incrementSeconds },
      players: { [creatorColor === 'w' ? 'white' : 'black']: creatorSession },
      spectators: [],
      fen: new Chess().fen(),
      history: [],
      status: 'waiting',
      drawOfferFrom: null,
      clock: {
        whiteTimeMs: ms,
        blackTimeMs: ms,
        lastTurnStartTimeMs: 0,
        incrementMs: incrementSeconds * 1000,
        activeColor: 'w',
        isRunning: false,
      },
    };

    await this.saveRoom(room);
    await this.driver.set(this.sockKey(socketId), JSON.stringify({ roomId, playerId }), SOCKET_MAP_TTL_SEC);
    return { room, player: creatorSession };
  }

  public async joinRoom(
    socketId: string,
    payload: RoomJoinPayload
  ): Promise<{ success: boolean; error?: string; room?: RoomState; player?: PlayerSession }> {
    const code = normalizeRoomCode(payload?.roomCode);
    if (!isValidRoomCode(code)) {
      return { success: false, error: 'Please enter a valid 6-digit numeric room code.' };
    }

    const roomId = await this.driver.get(this.codeKey(code));
    if (!roomId) {
      return { success: false, error: `Room not found for code ${code}. Verify the 6-digit code and try again.` };
    }

    return this.withRoomLock(roomId, async () => {
      const room = await this.getRoomById(roomId);
      if (!room) {
        await this.driver.del(this.codeKey(code));
        return { success: false, error: 'Room not found or has already closed.' };
      }

      if (room.players.white?.socketId === socketId || room.players.black?.socketId === socketId) {
        return { success: false, error: 'You are already connected to this room.' };
      }
      if (room.status !== 'waiting' && room.status !== 'active') {
        return { success: false, error: 'This match has already concluded.' };
      }

      let playerColor: PieceColor;
      if (!room.players.white) playerColor = 'w';
      else if (!room.players.black) playerColor = 'b';
      else return { success: false, error: 'This room is already full (2 players joined).' };

      const playerId = generatePlayerId();
      const cleanName = sanitizeString(payload?.playerName) || 'Player 2';
      const playerSession: PlayerSession = {
        socketId,
        playerId,
        name: cleanName,
        color: playerColor,
        connected: true,
      };

      if (playerColor === 'w') room.players.white = playerSession;
      else room.players.black = playerSession;

      room.status = 'active';
      room.clock.activeColor = 'w';
      if (room.timeControl.initialMinutes > 0) {
        room.clock.lastTurnStartTimeMs = Date.now();
        room.clock.isRunning = true;
      } else {
        room.clock.isRunning = false;
      }

      await this.saveRoom(room);
      await this.driver.set(this.sockKey(socketId), JSON.stringify({ roomId, playerId }), SOCKET_MAP_TTL_SEC);
      return { success: true, room, player: playerSession };
    });
  }

  public async leaveRoom(
    socketId: string
  ): Promise<{ removedRoomId?: string; room?: RoomState; player?: PlayerSession }> {
    const raw = await this.driver.get(this.sockKey(socketId));
    if (!raw) return {};
    await this.driver.del(this.sockKey(socketId));

    let info: { roomId: string; playerId: string };
    try {
      info = JSON.parse(raw);
    } catch {
      return {};
    }

    return this.withRoomLock(info.roomId, async () => {
      const room = await this.getRoomById(info.roomId);
      if (!room) return {};
      const player =
        room.players.white?.playerId === info.playerId
          ? room.players.white
          : room.players.black?.playerId === info.playerId
            ? room.players.black
            : undefined;

      if (room.status === 'waiting') {
        await this.removeRoom(room);
        return { removedRoomId: room.roomId, player };
      }
      if (player) {
        player.connected = false;
        player.disconnectedAt = Date.now();
        await this.saveRoom(room);
      }
      return { room, player };
    });
  }

  public async reconnectPlayer(
    socketId: string,
    roomIdOrCode: string,
    playerId: string
  ): Promise<{ success: boolean; error?: string; room?: RoomState; player?: PlayerSession }> {
    let targetRoomId = roomIdOrCode;
    if (isValidRoomCode(normalizeRoomCode(roomIdOrCode))) {
      const resolved = await this.driver.get(this.codeKey(normalizeRoomCode(roomIdOrCode)));
      if (resolved) targetRoomId = resolved;
    }
    if (!targetRoomId) return { success: false, error: 'Room not found or expired' };

    return this.withRoomLock(targetRoomId, async () => {
      const room = await this.getRoomById(targetRoomId);
      if (!room) return { success: false, error: 'Room not found or expired' };

      const player =
        room.players.white?.playerId === playerId
          ? room.players.white
          : room.players.black?.playerId === playerId
            ? room.players.black
            : undefined;
      if (!player) return { success: false, error: 'Unauthorized session' };

      if (player.socketId && player.socketId !== socketId) {
        await this.driver.del(this.sockKey(player.socketId));
      }
      player.socketId = socketId;
      player.connected = true;
      player.disconnectedAt = undefined;
      await this.saveRoom(room);
      await this.driver.set(this.sockKey(socketId), JSON.stringify({ roomId: room.roomId, playerId }), SOCKET_MAP_TTL_SEC);
      return { success: true, room, player };
    });
  }

  public async handleDisconnect(socketId: string): Promise<{ room?: RoomState; player?: PlayerSession }> {
    const raw = await this.driver.get(this.sockKey(socketId));
    if (!raw) return {};
    let info: { roomId: string; playerId: string };
    try {
      info = JSON.parse(raw);
    } catch {
      return {};
    }

    return this.withRoomLock(info.roomId, async () => {
      const room = await this.getRoomById(info.roomId);
      if (!room) return {};
      const player =
        room.players.white?.playerId === info.playerId
          ? room.players.white
          : room.players.black?.playerId === info.playerId
            ? room.players.black
            : undefined;
      if (player && player.socketId === socketId) {
        player.connected = false;
        player.disconnectedAt = Date.now();
        await this.saveRoom(room);
        return { room, player };
      }
      return {};
    });
  }

  public async makeMove(payload: {
    roomCode: string;
    playerId: string;
    from: string;
    to: string;
    promotion?: string;
  }): Promise<{
    success: boolean;
    error?: string;
    timeout?: boolean;
    room?: RoomState;
    move?: MoveRecord;
    playerColor?: PieceColor;
    nextColor?: PieceColor;
    isCheck?: boolean;
    isCheckmate?: boolean;
    isDraw?: boolean;
    drawReason?: string;
  }> {
    const baseRoom = await this.getRoomByCode(payload.roomCode);
    if (!baseRoom) return { success: false, error: 'Room not found' };

    return this.withRoomLock(baseRoom.roomId, async () => {
      const room = await this.getRoomById(baseRoom.roomId);
      if (!room) return { success: false, error: 'Room not found' };
      if (room.status !== 'active' && room.status !== 'check') {
        return { success: false, error: 'Game is not in an active state' };
      }

      let playerColor: PieceColor | null = null;
      if (room.players.white?.playerId === payload.playerId) playerColor = 'w';
      else if (room.players.black?.playerId === payload.playerId) playerColor = 'b';
      if (!playerColor) return { success: false, error: 'Unauthorized player session' };

      const times = getUpdatedClockTimes(room.clock);
      if (times.hasTimedOut && times.timeoutColor) {
        room.status = 'timeout';
        room.winner = times.timeoutColor === 'w' ? 'b' : 'w';
        room.clock.whiteTimeMs = times.whiteMs;
        room.clock.blackTimeMs = times.blackMs;
        room.clock.isRunning = false;
        room.clock.lastTurnStartTimeMs = 0;
        await this.saveRoom(room);
        return { success: false, timeout: true, error: 'Game finished on time', room };
      }

      const chess = replayChessFromRoom(room);
      if ((chess.turn() as PieceColor) !== playerColor) {
        return { success: false, error: `It is not ${playerColor === 'w' ? 'White' : 'Black'}'s turn` };
      }

      const fenBefore = room.fen;
      let executedMove: ReturnType<Chess['move']> | null = null;
      try {
        executedMove = chess.move({
          from: payload.from,
          to: payload.to,
          promotion: payload.promotion ? payload.promotion.toLowerCase() : undefined,
        });
      } catch (err: any) {
        return { success: false, error: err?.message || 'Illegal move attempted' };
      }

      if (!executedMove) return { success: false, error: 'Illegal move attempted' };

      const nextColor: PieceColor = playerColor === 'w' ? 'b' : 'w';
      const now = Date.now();
      if (room.clock.isRunning && room.clock.lastTurnStartTimeMs > 0) {
        const elapsed = now - room.clock.lastTurnStartTimeMs;
        if (playerColor === 'w') {
          room.clock.whiteTimeMs = Math.max(0, room.clock.whiteTimeMs - elapsed) + room.clock.incrementMs;
        } else {
          room.clock.blackTimeMs = Math.max(0, room.clock.blackTimeMs - elapsed) + room.clock.incrementMs;
        }
        room.clock.activeColor = nextColor;
        room.clock.lastTurnStartTimeMs = now;
      } else {
        room.clock.activeColor = nextColor;
      }

      let isDraw = false;
      let drawReason: string | undefined;
      if (chess.isCheckmate()) {
        room.status = 'checkmate';
        room.winner = playerColor;
      } else if (chess.isStalemate()) {
        room.status = 'stalemate';
        room.winner = 'draw';
        isDraw = true;
        drawReason = 'Stalemate - No legal moves available';
      } else if (chess.isThreefoldRepetition()) {
        room.status = 'draw-repetition';
        room.winner = 'draw';
        isDraw = true;
        drawReason = 'Threefold repetition of position';
      } else if (chess.isInsufficientMaterial()) {
        room.status = 'draw-insufficient';
        room.winner = 'draw';
        isDraw = true;
        drawReason = 'Insufficient material to checkmate';
      } else if (chess.isDraw()) {
        room.status = 'draw-fifty-move';
        room.winner = 'draw';
        isDraw = true;
        drawReason = 'Draw by 50-move rule';
      } else {
        room.status = chess.inCheck() ? 'check' : 'active';
      }

      if (room.winner) {
        room.clock.isRunning = false;
        room.clock.lastTurnStartTimeMs = 0;
      }

      const updatedClock = getUpdatedClockTimes(room.clock);
      const moveRecord: MoveRecord = {
        san: executedMove.san,
        from: payload.from,
        to: payload.to,
        promotion: payload.promotion,
        fenBefore,
        fenAfter: chess.fen(),
        timestamp: now,
        whiteTimeRemainingMs: updatedClock.whiteMs,
        blackTimeRemainingMs: updatedClock.blackMs,
      };
      room.fen = moveRecord.fenAfter;
      room.history.push(moveRecord);

      await this.saveRoom(room);
      return {
        success: true,
        room,
        move: moveRecord,
        playerColor,
        nextColor,
        isCheck: chess.inCheck(),
        isCheckmate: chess.isCheckmate(),
        isDraw,
        drawReason,
      };
    });
  }

  public async checkAndApplyTimeout(roomCode: string): Promise<{ timedOut: boolean; room?: RoomState }> {
    const base = await this.getRoomByCode(roomCode);
    if (!base) return { timedOut: false };
    return this.withRoomLock(base.roomId, async () => {
      const room = await this.getRoomById(base.roomId);
      if (!room || (room.status !== 'active' && room.status !== 'check') || !room.clock.isRunning) {
        return { timedOut: false };
      }
      const times = getUpdatedClockTimes(room.clock);
      if (!times.hasTimedOut || !times.timeoutColor) return { timedOut: false };
      room.status = 'timeout';
      room.winner = times.timeoutColor === 'w' ? 'b' : 'w';
      room.clock.whiteTimeMs = times.whiteMs;
      room.clock.blackTimeMs = times.blackMs;
      room.clock.isRunning = false;
      room.clock.lastTurnStartTimeMs = 0;
      await this.saveRoom(room);
      return { timedOut: true, room };
    });
  }

  public async resignGame(
    roomCode: string,
    playerId: string
  ): Promise<{ success: boolean; resignedBy?: PieceColor; winner?: PieceColor; room?: RoomState }> {
    const base = await this.getRoomByCode(roomCode);
    if (!base) return { success: false };
    return this.withRoomLock(base.roomId, async () => {
      const room = await this.getRoomById(base.roomId);
      if (!room || (room.status !== 'active' && room.status !== 'check')) return { success: false };
      const color: PieceColor | null =
        room.players.white?.playerId === playerId
          ? 'w'
          : room.players.black?.playerId === playerId
            ? 'b'
            : null;
      if (!color) return { success: false };
      room.status = 'resigned';
      room.winner = color === 'w' ? 'b' : 'w';
      room.clock.isRunning = false;
      room.clock.lastTurnStartTimeMs = 0;
      await this.saveRoom(room);
      return { success: true, resignedBy: color, winner: room.winner as PieceColor, room };
    });
  }

  public async offerDraw(
    roomCode: string,
    playerId: string
  ): Promise<{ success: boolean; fromColor?: PieceColor; room?: RoomState }> {
    const base = await this.getRoomByCode(roomCode);
    if (!base) return { success: false };
    return this.withRoomLock(base.roomId, async () => {
      const room = await this.getRoomById(base.roomId);
      if (!room || (room.status !== 'active' && room.status !== 'check')) return { success: false };
      const color: PieceColor | null =
        room.players.white?.playerId === playerId
          ? 'w'
          : room.players.black?.playerId === playerId
            ? 'b'
            : null;
      if (!color) return { success: false };
      room.drawOfferFrom = color;
      await this.saveRoom(room);
      return { success: true, fromColor: color, room };
    });
  }

  public async resolveDrawOffer(
    roomCode: string,
    accepted: boolean
  ): Promise<{ success: boolean; room?: RoomState }> {
    const base = await this.getRoomByCode(roomCode);
    if (!base) return { success: false };
    return this.withRoomLock(base.roomId, async () => {
      const room = await this.getRoomById(base.roomId);
      if (!room || !room.drawOfferFrom) return { success: false };
      if (accepted) {
        room.status = 'draw-agreement';
        room.winner = 'draw';
        room.clock.isRunning = false;
        room.clock.lastTurnStartTimeMs = 0;
      }
      room.drawOfferFrom = null;
      await this.saveRoom(room);
      return { success: true, room };
    });
  }

  public async rematchRoom(
    roomCode: string,
    playerId: string
  ): Promise<{ success: boolean; error?: string; room?: RoomState }> {
    const base = await this.getRoomByCode(roomCode);
    if (!base) return { success: false, error: 'Room not found' };
    return this.withRoomLock(base.roomId, async () => {
      const room = await this.getRoomById(base.roomId);
      if (!room) return { success: false, error: 'Room not found' };
      const isParticipant =
        room.players.white?.playerId === playerId || room.players.black?.playerId === playerId;
      if (!isParticipant) return { success: false, error: 'Unauthorized player' };
      if (!room.players.white || !room.players.black) {
        return { success: false, error: 'Both players must be seated to rematch' };
      }

      room.fen = new Chess().fen();
      room.history = [];
      room.status = 'active';
      room.winner = undefined;
      room.drawOfferFrom = null;
      const ms = room.timeControl.initialMinutes * 60 * 1000;
      room.clock.whiteTimeMs = ms;
      room.clock.blackTimeMs = ms;
      room.clock.activeColor = 'w';
      if (room.timeControl.initialMinutes > 0) {
        room.clock.lastTurnStartTimeMs = Date.now();
        room.clock.isRunning = true;
      } else {
        room.clock.isRunning = false;
        room.clock.lastTurnStartTimeMs = 0;
      }
      await this.saveRoom(room);
      return { success: true, room };
    });
  }
}
