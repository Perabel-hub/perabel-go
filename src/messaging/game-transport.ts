import type { GameRoom } from '../rooms/room.types.js';
import type { GameType } from '../games/catalog.js';
export const SUBJECT_PREFIX = 'perabel.games.v1';
export type GameOperation = 'start' | 'boardMove' | 'boardResign' | 'advance';
export interface GameRequest {
    version: 1;
    gameType: GameType;
    operation: GameOperation;
    room: GameRoom;
    actor: string;
    data?: unknown;
}
export type GameReply = {
    success: true;
    room: GameRoom;
} | {
    success: false;
    message: string;
};
