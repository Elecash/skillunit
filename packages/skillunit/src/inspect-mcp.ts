/** Read the instructions and tool definitions an MCP server sends over stdio. */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

export interface InspectMcpOptions {
  command: string;
  args?: readonly string[];
  cwd?: string;
  /** Merged over process.env. Set a variable to undefined to remove it. */
  env?: Readonly<Record<string, string | undefined>>;
  /** Total inspection time in milliseconds. Defaults to 10 seconds. */
  timeout?: number;
}

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpSnapshot {
  serverInfo: { name: string; version: string; [key: string]: unknown };
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  instructions?: string;
  tools: McpTool[];
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function initialize(result: Record<string, unknown>): McpSnapshot {
  const { serverInfo, capabilities, protocolVersion, instructions } = result;
  if (
    !object(serverInfo) ||
    typeof serverInfo.name !== 'string' ||
    typeof serverInfo.version !== 'string' ||
    !object(capabilities) ||
    typeof protocolVersion !== 'string' ||
    !protocolVersion
  ) {
    throw new Error('invalid initialize result, expected serverInfo, capabilities and protocolVersion');
  }
  return {
    serverInfo: { ...serverInfo, name: serverInfo.name, version: serverInfo.version },
    capabilities,
    protocolVersion,
    tools: [],
    ...(typeof instructions === 'string' && instructions.trim() ? { instructions } : {}),
  };
}

/** Starts one child, reads all pages of tools/list and stops it without calling any tool. */
export async function inspectMcp({ command, args, cwd, env, timeout = 10_000 }: InspectMcpOptions): Promise<McpSnapshot> {
  if (typeof command !== 'string' || !command.trim()) throw new Error('inspectMcp needs a non-empty command');
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('inspectMcp timeout must be a positive finite number');

  let stderr = '';
  try {
    const child = spawn(command, args ?? [], { cwd, env: { ...process.env, ...env }, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      stderr = (stderr + text).slice(-4096);
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const send = (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    let timer: NodeJS.Timeout | undefined;
    async function inspect() {
      return new Promise<McpSnapshot>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeout} ms`)), timeout);
        child.on('error', reject);
        child.stdin.on('error', reject);
        lines.on('error', reject);
        child.once('close', (code, signal) => reject(new Error(`server exited with ${signal ?? 'code ' + code} before responding`)));
        let id = 1;
        let snapshot: McpSnapshot | undefined;
        const cursors = new Set<string>();
        lines.on('line', (line) => {
          let response: unknown;
          try {
            response = JSON.parse(line);
          } catch {
            reject(new Error(`non-JSON stdout: ${line.slice(0, 240)}`));
            return;
          }
          try {
            if (!object(response) || response.jsonrpc !== '2.0') throw new Error('expected a JSON-RPC 2.0 response');
            if (typeof response.method === 'string') {
              if ('id' in response) {
                const reply = response.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Method not found' } };
                send({ id: response.id, ...reply });
              }
              return;
            }
            if (response.id !== id) throw new Error(`expected response id ${id}`);
            if (object(response.error)) throw new Error(`JSON-RPC error ${response.error.code}: ${response.error.message}`);
            const result = response.result;
            if (!object(result)) throw new Error('missing JSON-RPC result');
            if (!snapshot) {
              snapshot = initialize(result);
              send({ method: 'notifications/initialized' });
              if (!('tools' in snapshot.capabilities)) return resolve(snapshot);
            } else {
              if (!Array.isArray(result.tools)) throw new Error('tools/list returned no tools array');
              for (const tool of result.tools) {
                if (!object(tool) || typeof tool.name !== 'string' || !object(tool.inputSchema)) throw new Error('invalid tool in tools/list');
                snapshot.tools.push({ ...tool, name: tool.name, inputSchema: tool.inputSchema });
              }
              if (result.nextCursor === undefined) return resolve(snapshot);
              if (typeof result.nextCursor !== 'string' || cursors.has(result.nextCursor)) throw new Error('invalid or repeated tools/list cursor');
              if (cursors.size >= 99) throw new Error('tools/list exceeds 100 pages');
              cursors.add(result.nextCursor);
            }
            const params = id === 1 ? {} : { cursor: result.nextCursor };
            send({ method: 'tools/list', id: ++id, params });
          } catch (error) {
            reject(error);
          }
        });
        send({ id, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'skillunit', version } } });
      });
    }

    async function stop() {
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      if (!child.pid) return closed;
      const terminate = setTimeout(() => child.kill('SIGTERM'), 30);
      const kill = setTimeout(() => child.kill('SIGKILL'), 230);
      // A grandchild might still hold the server's inherited output descriptors.
      const drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 300);
      await closed;
      clearTimeout(drain);
      clearTimeout(terminate);
      clearTimeout(kill);
    }

    return await inspect().finally(stop);
  } catch (error) {
    // Let stderr drain before constructing the diagnostic, including on early process exit.
    throw new Error(`inspectMcp (${command}): ${(error as Error).message}${stderr.trim() ? '\n' + stderr.trim() : ''}`, { cause: error });
  }
}
