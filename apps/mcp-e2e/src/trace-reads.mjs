// Preloaded with `node --import` into a server process: records every file system call and child
// process, and writes them as JSON to SKILLUNIT_TRACE_LOG when the process exits.
import { writeFileSync } from 'node:fs';
import { traceAccess } from '../../../packages/mcp/src/testing/trace.ts';

const log = process.env.SKILLUNIT_TRACE_LOG;
const trace = traceAccess();
process.on('exit', () => {
  const accesses = trace.stop();
  writeFileSync(log, JSON.stringify(accesses));
});
