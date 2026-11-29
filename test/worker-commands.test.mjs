import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execute } from '../dist/worker/execute.js';

const type = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).name.replace('@perabel/', '').replace('-server', '');
const boardGame = !['gomoku', 'poker'].includes(type);
export function room() {
  return { id: 'match-room', roomCode: '123456', name: 'test', hostId: 'a', maxPlayer: 8,
    chat: [], players: ['a', 'b'], spectatorIds: ['watcher'], status: 'watting',
    readyPlayerIds: [], gameType: type, poker: null, boardSize: type === 'go' ? 9 : 15,
    gomokuTurnSeconds: 60, gomokuAllowUndo: true, gomokuForbidDoubleThree: true };
}
export function request(snapshot, operation, actor = 'a', data) {
  return { version: 1, gameType: type, room: snapshot, operation, actor, data };
}
function move(snapshot, actor, changes = {}) {
  const g = snapshot.gomoku ?? snapshot.boardGame ?? snapshot.poker;
  return request(snapshot, type === 'gomoku' ? 'gomokuMove' : boardGame ? 'boardMove' : 'pokerAction', actor,
    { id: g.id, moveNumber: g.moves?.length, ...(type === 'gomoku' ? { x: 0, y: 0 } : boardGame ? g.legalMoves[0] : { action: 'fold' }), ...changes });
}

test('starts only its own game and never mutates the input snapshot', () => {
  const initial = room(), before = structuredClone(initial);
  const started = execute(request(initial, 'start'));
  assert.deepEqual(initial, before);
  assert.equal(started.status, 'playing');
  assert.ok(started.gomoku ?? started.boardGame ?? started.poker);
  for (const bad of [null, {}, { ...request(initial, 'start'), version: 2 },
    { ...request(initial, 'start'), gameType: 'another-game' },
    request({ ...initial, gameType: 'another-game' }, 'start')]) assert.throws(() => execute(bad));
  assert.throws(() => execute(request(initial, 'unsupported')));
});

test('rejects non-host starts, invalid player counts, outsiders and disconnections', () => {
  for (const actor of ['b', 'watcher', 'outsider']) assert.throws(() => execute(request(room(), 'start', actor)));
  assert.throws(() => execute(request({ ...room(), players: ['a'] }, 'start')));
  assert.throws(() => execute(request({ ...room(), players: Array.from({ length: 8 }, (_, i) => String(i)) }, 'start', 'a')));
  assert.throws(() => execute(request({ ...room(), disconnected: { b: Date.now() + 60_000 } }, 'start')));
  const started = execute(request(room(), 'start'));
  assert.throws(() => execute(request(started, 'start')));
});

test('rejects spectator moves and invalid game ids without modifying state', () => {
  const started = execute(request(room(), 'start')), before = structuredClone(started);
  assert.throws(() => execute(move(started, 'watcher')));
  assert.throws(() => execute(move(started, 'a', { id: 'stale' })));
  assert.deepEqual(started, before);
});

test('executes a legal action and rejects stale board move numbers', () => {
  const started = execute(request(room(), 'start'));
  const actor = (started.gomoku ?? started.boardGame ?? started.poker).turnId;
  const next = execute(move(started, actor));
  assert.notDeepEqual(next, started);
  if (type !== 'poker') {
    const g = next.gomoku ?? next.boardGame;
    assert.equal(g.moves.length, 1);
    assert.throws(() => execute(move(next, g.turnId, { moveNumber: 0 })));
    const waiting = { ...next, disconnected: { b: Date.now() + 60_000 } };
    assert.throws(() => execute(move(waiting, g.turnId)));
  }
});

if (type === 'gomoku') {
  test('detects five in a row, resignation, and server-side timeout', () => {
    let state = execute(request(room(), 'start'));
    for (let x = 0; x < 5; x++) {
      state = execute(move(state, 'a', { x, y: 0 }));
      if (x < 4) state = execute(move(state, 'b', { x, y: 2 }));
    }
    assert.equal(state.gomoku.winnerId, 'a');
    let active = execute(request(room(), 'start'));
    active.gomoku.endsAt = Date.now() - 1;
    const expired = execute(request(active, 'advance', ''));
    assert.equal(expired.gomoku.winnerId, 'b');
    active = execute(request(room(), 'start'));
    assert.equal(execute(request(active, 'gomokuResign', 'a', { id: active.gomoku.id })).gomoku.winnerId, 'b');
  });
}
if (type === 'chess') {
  test('recognizes Fool’s Mate through serialized requests', () => {
    let state = execute(request(room(), 'start'));
    assert.equal(state.boardGame.legalMoves.length, 20);
    for (const [actor, from, to] of [['a', 53, 45], ['b', 12, 28], ['a', 54, 38], ['b', 3, 39]])
      state = execute(move(state, actor, { from, to }));
    assert.equal(state.boardGame.phase, 'finished');
    assert.equal(state.boardGame.winnerId, 'b');
  });
}
if (type === 'go') {
  test('requires two passes and both scoring approvals', () => {
    let state = execute(request(room(), 'start'));
    state = execute(move(state, 'a', { pass: true }));
    state = execute(move(state, 'b', { pass: true }));
    assert.equal(state.boardGame.phase, 'scoring');
    state = execute(move(state, 'a', { action: 'approve' }));
    assert.equal(state.boardGame.phase, 'scoring');
    state = execute(move(state, 'b', { action: 'approve' }));
    assert.equal(state.boardGame.phase, 'finished');
    assert.deepEqual(state.boardGame.score, [0, 6.5]);
  });
}
if (type === 'othello') {
  test('flips captured stones and completes a full game', () => {
    let state = execute(request(room(), 'start'));
    assert.deepEqual(state.boardGame.legalMoves.map(m => m.to).sort(), [19, 26, 37, 44]);
    state = execute(move(state, 'a', { to: 19 }));
    assert.equal(state.boardGame.board[27], 'b');
    for (let i = 0; i < 60 && state.boardGame.phase === 'playing'; i++) state = execute(move(state, state.boardGame.turnId));
    assert.equal(state.boardGame.phase, 'finished');
  });
}
