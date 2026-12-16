import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ROOTS_ENV } from './roots.js';
import { createAuditMcpServer } from './server.js';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from './types.js';

export function parseCliArgs(argv: string[]): {
  allowedRoots: string[];
  showHelp: boolean;
  showVersion: boolean;
} {
  const roots: string[] = [];
  let showHelp = false;
  let showVersion = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      showHelp = true;
    } else if (arg === '--version' || arg === '-v') {
      showVersion = true;
    } else if (arg === '--root' || arg === '--allowed-root') {
      const next = argv[i + 1];
      if (!next) {
        throw new Error(`${arg} requires a directory path argument.`);
      }
      roots.push(next);
      i++;
    } else if (arg.startsWith('--root=')) {
      roots.push(arg.slice('--root='.length));
    } else if (arg.startsWith('--allowed-root=')) {
      roots.push(arg.slice('--allowed-root='.length));
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  for (const part of (process.env[ROOTS_ENV] ?? '').split(',')) {
    if (part.trim()) roots.push(part.trim());
  }

  return { allowedRoots: roots, showHelp, showVersion };
}

export async function runStdioCli(argv = process.argv.slice(2)): Promise<void> {
  const parsed = parseCliArgs(argv);

  if (parsed.showVersion) {
    process.stderr.write(`${MCP_SERVER_NAME} ${MCP_SERVER_VERSION}\n`);
    return;
  }

  if (parsed.showHelp) {
    process.stderr.write(
      [
        `${MCP_SERVER_NAME} v${MCP_SERVER_VERSION} — Local offline SkillUnit Audit MCP server (stdio)`,
        '',
        'Usage:',
        '  skillunit-mcp [--root <dir>] [--allowed-root <dir>...]',
        '',
        'Options:',
        '  --root, --allowed-root <dir>  Read only checkouts inside <dir> (repeatable).',
        '  -h, --help                    Print this help message to stderr.',
        '  -v, --version                 Print server version to stderr.',
        '',
        'Environment:',
        '  SKILLUNIT_MCP_ROOTS           Comma-separated list of allowed workspace roots.',
        '  SKILLUNIT_AUDIT_APP_HTML      Optional path override for the bundled MCP App HTML file.',
        '',
        'Which checkout it reads, on each tool call: with --root, the `root` the agent passes',
        'inside those folders, or with no `root` the one folder when it is a Git repository.',
        'With no --root: the `root` the agent passes, when it is inside a Git repository and is',
        'neither the home folder nor /; else the host\'s one workspace root (roots/list, file:',
        'URIs only); else the folder it starts in, with the same checks as `root`; else none.',
        '',
        'Note: stdout is strictly reserved for JSON-RPC 2.0 stdio protocol frames.',
      ].join('\n') + '\n',
    );
    return;
  }

  const { server } = createAuditMcpServer({
    allowedRoots: parsed.allowedRoots,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    try {
      await server.close();
    } catch {
      // ignore close errors on shutdown
    }
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

// Run when invoked directly via `node dist/cli.js` (bin/skillunit-mcp.js calls runStdioCli directly)
const isDirectCli = Boolean(process.argv[1] && process.argv[1].endsWith('cli.js'));

if (isDirectCli) {
  runStdioCli().catch((err) => {
    process.stderr.write(`skillunit-mcp fatal error: ${(err as Error).message}\n`);
    process.exit(1);
  });
}
