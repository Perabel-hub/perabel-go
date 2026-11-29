import { runWorker } from './worker/runtime.js';
import { execute } from './worker/execute.js';
await runWorker('go', execute);
