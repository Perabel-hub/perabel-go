import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { connect, JSONCodec } from 'nats';

const type = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).name.replace('@perabel/', '').replace('-server', '');
test('independent replicas process NATS requests and survive a worker restart', { skip: !process.env.NATS_TEST_SERVERS, timeout: 30_000 }, async t => {
  const nc = await connect({ servers: process.env.NATS_TEST_SERVERS.split(','), token: process.env.NATS_TOKEN, waitOnFirstConnect: true, maxReconnectAttempts: 20, reconnectTimeWait: 100 });
  const codec = JSONCodec(), children = [];
  t.after(async () => { children.forEach(child => child.kill()); await nc.close(); });
  async function worker() {
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, NATS_SERVERS: process.env.NATS_TEST_SERVERS, HEALTH_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Worker startup timed out')), 10_000);
      let stderr = '';
      child.stderr.on('data', data => { stderr += data; });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Worker exited ' + code + ': ' + stderr)); });
      child.stdout.on('data', data => {
        if (String(data).includes('Game worker ready:')) { clearTimeout(timer); resolve(); }
      });
    });
    return child;
  }
  async function command(room, operation, actor, data) {
    const response = await nc.request('perabel.games.v1.' + type + '.command', codec.encode({ version: 1, gameType: type, room, operation, actor, data }), { timeout: 5000 });
    return codec.decode(response.data);
  }
  const first = await worker();
  await worker();
  let snapshot = { id: 'integration-room', roomCode: '123456', name: 'test', hostId: 'a', maxPlayer: 8,
    chat: [], players: ['a', 'b'], spectatorIds: ['watcher'], status: 'watting', readyPlayerIds: [],
    gameType: type, poker: null, boardSize: type === 'go' ? 9 : 15 };
  let reply = await command(snapshot, 'start', 'a');
  assert.equal(reply.success, true, reply.message);
  snapshot = reply.room;
  const exited = once(first, 'exit'); first.kill(); await exited;
  const g = snapshot.gomoku ?? snapshot.boardGame ?? snapshot.poker;
  const operation = type === 'gomoku' ? 'gomokuMove' : type === 'poker' ? 'pokerAction' : 'boardMove';
  const data = { id: g.id, moveNumber: g.moves?.length, ...(type === 'gomoku' ? { x: 0, y: 0 } : type === 'poker' ? { action: 'fold' } : g.legalMoves[0]) };
  reply = await command(snapshot, operation, g.turnId, data);
  assert.equal(reply.success, true, reply.message);
  assert.notDeepEqual(reply.room, snapshot);
  assert.equal((await command(snapshot, operation, 'watcher', data)).success, false);
  assert.equal((await command(snapshot, 'wrong-command', 'a')).success, false);
  const malformed = await nc.request('perabel.games.v1.' + type + '.command', new TextEncoder().encode('{'), { timeout: 5000 });
  assert.equal(codec.decode(malformed.data).success, false);
  assert.equal((await command(snapshot, 'advance', '')).success, true);
});
