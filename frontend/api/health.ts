import { getRedisConnectionUrl } from './_shared/redisRoomStore.js';

export default function handler(_req: any, res: any) {
  const redisUrl = getRedisConnectionUrl();
  const body = {
    status: 'ok',
    service: 'ChessVerse 3D Vercel Serverless API',
    websocketPath: '/api/socket-io',
    redisConfigured: Boolean(redisUrl),
    timestamp: Date.now(),
  };

  if (typeof res.status === 'function') {
    return res.status(200).json(body);
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
