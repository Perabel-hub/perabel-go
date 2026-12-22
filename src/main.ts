import { runWorker } from '@perabel-hub/game-core';
import { execute } from './worker/execute.js';
await runWorker('go', execute);
