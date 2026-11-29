import assert from 'node:assert/strict';
import test from 'node:test';
import { GoEngine, goPlacement } from '../dist/games/go/go.engine.js';

test('captures groups, forbids suicide and rejects repeated board positions', () => {
  const room = { gameType: 'go', players: ['a', 'b'], boardSize: 9 };
  new GoEngine().start(room);
  const g = room.boardGame;
  g.board[10] = 'w';
  for (const cell of [1, 9, 19]) g.board[cell] = 'b';
  const capture = goPlacement(g, 11, 0);
  assert.equal(capture.captured, 1);
  assert.equal(capture.board[10], '');
  g.board.fill('');
  for (const cell of [1, 9, 11, 19]) g.board[cell] = 'w';
  assert.equal(goPlacement(g, 10, 0), null);
  g.board.fill('');
  const repeated = goPlacement(g, 0, 0);
  g.positions = [repeated.board.map(stone => stone || '.').join('')];
  assert.equal(goPlacement(g, 0, 0), null);
});
