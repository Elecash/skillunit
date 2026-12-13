import { afterEach, describe, expect, it } from 'vitest';
import { inspectMcp } from './inspect-mcp.js';
import { cleanUp, cli, modelModule, project, report } from './skill/helpers.js';

afterEach(cleanUp);

const server = `
const lines = require('node:readline').createInterface({ input: process.stdin });
const send = (payload) => console.log(JSON.stringify({ jsonrpc: '2.0', ...payload }));
let ready = false;
lines.on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    if (params.clientInfo.name !== 'skillunit' || !params.clientInfo.version || params.protocolVersion !== '2025-11-25') process.exit(2);
    send({ method: 'notifications/message', params: {} });
    send({ id, result: {
      serverInfo: { name: 'catalog', version: '1', pid: process.pid },
      protocolVersion: params.protocolVersion, instructions: 'Search first.',
      capabilities: process.env.EMPTY ? {} : { tools: {} }
    } });
  } else if (method === 'notifications/initialized') {
    ready = true;
  } else if (ready && method === 'tools/list' && !process.env.EMPTY) {
    const tool = { name: params.cursor || 'search', inputSchema: { type: 'object' } };
    send({ id, result: { tools: [tool], nextCursor: params.cursor && !process.env.LOOP ? undefined : 'open' } });
  } else process.exit(3);
});`;

const launch = (script = server, env = {}, timeout = 3000) => inspectMcp({ command: process.execPath, args: ['-e', script], env, timeout });

describe('inspectMcp', () => {
  it('initializes, ignores notifications, reads every page and exits', async () => {
    const result = await launch();
    expect(result.instructions).toBe('Search first.');
    expect(result.tools.map((t) => t.name)).toEqual(['search', 'open']);
    expect(() => process.kill(Number(result.serverInfo.pid), 0)).toThrow();
    expect((await launch(server, { EMPTY: 'yes' })).tools).toEqual([]);
  });

  it('reports the command, protocol errors, stderr and early exits', async () => {
    await expect(launch("console.error('failure'); console.log('booting...')")).rejects.toThrow(/node.*non-JSON stdout: booting.*\nfailure/);
    await expect(launch("console.error('oops'); process.exit(1)")).rejects.toThrow(/code 1.*\noops/);
    await expect(launch(`console.log(JSON.stringify({jsonrpc:'2.0', id:1, error:{code:-1,message:'busy'}}))`)).rejects.toThrow(
      /JSON-RPC error -1: busy/,
    );
    await expect(launch(server, { LOOP: '1' })).rejects.toThrow(/repeated/);
    await expect(inspectMcp({ command: 'skillunit-missing-executable' })).rejects.toThrow(
      /^inspectMcp \(skillunit-missing-executable\): .*(ENOENT|EPERM)/,
    );
    await expect(inspectMcp({ command: ' ' })).rejects.toThrow(/command/);
    await expect(inspectMcp({ command: 'node', timeout: Infinity })).rejects.toThrow(/timeout/);
  });

  it('kills a server that ignores SIGTERM', async () => {
    const error = await launch("process.on('SIGTERM', () => {}); console.error(String(process.pid)); setInterval(() => {}, 1000)", {}, 500).then(
      () => '',
      (e: Error) => e.message,
    );
    expect(error).toMatch(/timed out after 500 ms\n\d+/);
    expect(() => process.kill(Number(error.split('\n').at(-1)), 0)).toThrow();
  });

  it('checks a snapshot produced by ask() and passes it to a model', async () => {
    const p = await project(
      ({ ask }) => {
        ask('search-first', {
          state: () => inspectMcp({ command: process.execPath, args: ['-e', server] }),
          label: 'catalog',
          scenario: 'Open a document.',
          question: 'Should I search first?',
          expect: 'yes',
        });
      },
      { settings: 'skill: false\nmodel: ./stub.mjs\nproof: {}\n' },
    );
    p.write('stub.mjs', modelModule({ yes: 1, no: 0 }));
    const dry = await cli(p.root, ['check', '--dry-run']);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain('catalog');
    const run = await cli(p.root, ['test', '--json']);
    expect(report(run).test?.summary.passed).toBe(1);
    expect(JSON.parse(p.read('requests.json')).state.tools).toHaveLength(2);
  });
});
