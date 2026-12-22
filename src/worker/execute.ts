import { createBoardExecutor } from '@perabel-hub/game-core';
import { GoEngine } from '../go/go.engine.js';

export const execute = createBoardExecutor('go', new GoEngine());
