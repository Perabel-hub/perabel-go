import { GoEngine } from '../games/go/go.engine.js';

import type { GameRequest } from '../messaging/game-transport.js';
import type { GameRoom } from '../rooms/room.types.js';
const engine = new GoEngine();

// The central server commits this reply only if its input snapshot is still current.
export function execute(request: GameRequest): GameRoom {
  if (request?.version !== 1 || request.gameType !== 'go' || request.room?.gameType !== 'go')
    throw new Error('지원하지 않는 게임 또는 프로토콜 버전입니다.');
  const room = structuredClone(request.room);
  const { operation, actor, data } = request;
  if (operation !== 'advance' && ![...room.players, ...room.spectatorIds].includes(actor))
    throw new Error('방에 참가한 사용자만 요청할 수 있습니다.');
  switch (operation) {
    case 'start':
      if (room.hostId !== actor || room.status !== 'watting') throw new Error('대기 중인 방의 방장만 시작할 수 있습니다.');
      if (room.players.length !== 2) throw new Error('게임 참가 인원을 확인해 주세요.');
      if (Object.keys(room.disconnected ?? {}).length) throw new Error('상대의 재접속을 기다리고 있습니다.');
      
      room.returnedIds = [];
      room.status = 'playing';
      engine.start(room);
      break;
    case 'boardMove': engine.move(room, actor, data as Parameters<GoEngine['move']>[2]); break;
    case 'boardResign': engine.resign(room, actor, data as Parameters<GoEngine['resign']>[2]); break;
    case 'advance':
      // These board games currently have no turn timer.
      break;
    default: throw new Error('이 게임 서버에서 지원하지 않는 명령입니다.');
  }
  return room;
}
