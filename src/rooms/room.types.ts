import type { RoomBase } from '@perabel-hub/game-core';
import type { GameType } from '../go/game.types.js';
import type { BoardState } from '../go/board.types.js';

export interface GameRoom extends RoomBase<GameType> {
  boardGame?: BoardState | null;
  boardSize?: number;
  goHandicap?: number;
  goKomi?: number;
  goTurnSeconds?: number;
}
