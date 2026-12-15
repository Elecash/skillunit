import manifest from '../package.json' with { type: 'json' };

export const MCP_SERVER_NAME = 'skillunit-audit' as const;
export const MCP_SERVER_VERSION: string = manifest.version;
export const AUDIT_APP_RESOURCE_URI = 'ui://skillunit-audit/app.html' as const;

/** The state of a checkout, as `security.ts` reads it with Git. */
export interface SnapshotIdentity {
  root: string;
  displayName: string;
  mode: 'working_tree' | 'pinned_commit';
  gitAvailable: boolean;
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  uncommittedFiles: string[];
  fingerprint: string;
  stale: boolean;
  staleReason: string | null;
}
