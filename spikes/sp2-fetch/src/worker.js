// SP2 fetcher Worker. No bindings, no secrets, no vars, no public route (see wrangler.toml).
// The guards live in handler.js (testable in Node); this file only wires in the runtime pieces.
import { createHandler } from './handler.js';
import { extractStructured } from './extract-structured.js';
import { makeDohResolver } from '../../shared/net-policy.js';
import { DomainLimiter } from '../../shared/safe-fetch.js';

const limiter = new DomainLimiter({ minGapMs: 5000 }); // SR-2, best effort per isolate; the runner also paces

export default {
  fetch: createHandler({
    extractStructured,
    fetchImpl: (...a) => fetch(...a), // wrapped: workerd rejects fetch called as a method of another object
    resolve: makeDohResolver(),
    limiter,
  }),
};
