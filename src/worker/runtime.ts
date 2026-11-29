import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { createServer } from 'node:http';
import { connect, JSONCodec } from 'nats';
import { SUBJECT_PREFIX, type GameRequest, type GameReply } from '../messaging/game-transport.js';
import type { GameType } from '../games/catalog.js';
import type { GameRoom } from '../rooms/room.types.js';

export async function runWorker(type: GameType, execute: (request: GameRequest) => GameRoom) {
  if (existsSync('.env')) loadEnvFile('.env');
  if (process.env.NODE_ENV === 'production' && !process.env.NATS_TOKEN)
    throw new Error('NATS_TOKEN is required in production.');
  const port = Number(process.env.HEALTH_PORT || 3010);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid HEALTH_PORT.');
  const connection = await connect({
    servers: (process.env.NATS_SERVERS || 'nats://127.0.0.1:4222').split(',').map(s => s.trim()).filter(Boolean),
    token: process.env.NATS_TOKEN || undefined, name: 'perabel-' + type,
    waitOnFirstConnect: true, maxReconnectAttempts: -1, reconnectTimeWait: 1000, timeout: 3000,
  });
  const codec = JSONCodec<GameRequest | GameReply>();
  const subscription = connection.subscribe(SUBJECT_PREFIX + '.' + type + '.command', { queue: 'perabel-' + type + '-workers' });
  let connected = true, stopping = false;
  const health = createServer((_request, response) => {
    const ready = connected && !stopping && !connection.isClosed() && !subscription.isClosed();
    response.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ service: type + '-server', ready }));
  });
  async function stop() {
    if (stopping) return;
    stopping = true;
    health.close();
    await connection.drain();
  }
  const signal = () => { void stop().catch(error => { console.error(error); process.exitCode = 1; }); };
  process.once('SIGTERM', signal);
  process.once('SIGINT', signal);
  try {
    await connection.flush();
    await new Promise<void>((resolve, reject) => {
      health.once('error', reject);
      health.listen(port, '0.0.0.0', () => { health.off('error', reject); resolve(); });
    });
    void (async () => {
      for await (const status of connection.status()) {
        if (status.type === 'disconnect') connected = false;
        if (status.type === 'reconnect') connected = true;
      }
    })();
    console.log('Game worker ready: ' + type);
    for await (const message of subscription) {
      if (!message.reply) continue;
      let reply: GameReply;
      try {
        reply = { success: true, room: execute(codec.decode(message.data) as GameRequest) };
      } catch (error) {
        reply = { success: false, message: error instanceof Error ? error.message : 'Game command failed.' };
      }
      message.respond(codec.encode(reply));
    }
    const error = await connection.closed();
    if (error) throw error;
  } finally {
    process.off('SIGTERM', signal);
    process.off('SIGINT', signal);
    health.close();
    await connection.close();
  }
}
