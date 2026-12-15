#!/usr/bin/env node
import { runStdioCli } from '../dist/cli.js';

runStdioCli().catch((err) => {
  process.stderr.write(`skillunit-mcp fatal error: ${(err && err.message) || String(err)}\n`);
  process.exit(1);
});
