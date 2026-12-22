import { createExecutor } from '@perabel-hub/game-core';
import { GoEngine } from '../go/go.engine.js';

import type { GameRoom } from '../rooms/room.types.js';
const engine = new GoEngine();
export const execute = createExecutor<GameRoom>({
  gameType: 'go', start: room => engine.start(room), advance: room => engine.advance(room),
  commands: {
    boardMove: (room, actor, data) => engine.move(room, actor, data as Parameters<GoEngine['move']>[2]),
    boardResign: (room, actor, data) => engine.resign(room, actor, data as Parameters<GoEngine['resign']>[2]),
  },
});
