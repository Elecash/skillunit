export type FindingStatus = 'confirmed' | 'potential' | 'unknown';

export interface SourceLocation {
  path: string;
  startLine: number;
  endLine: number;
}

export interface FindingScope {
  packageName?: string;
  entryPoint?: string | null;
  version?: string | null;
  serverName?: string;
  serverPath?: string;
  alternatives?: string[];
  ambiguityReason?: string;
}

export interface AuditFinding {
  id: string;
  ruleId: 'import/invalid-subpath' | 'import/missing-export' | 'mcp/catalog-omission' | 'mcp/enum-omission';
  status: FindingStatus;
  docLocation: SourceLocation;
  sourceLocation: SourceLocation | null;
  evidence: string;
  explanation: string;
  scope?: FindingScope;
}

export interface SkippedFile {
  path: string;
  reason: string;
}

export interface McpServerCoverageEntry {
  serverId: string;
  serverName: string;
  sourcePath: string;
  line: number;
  toolCount: number;
  toolNames: string[];
  duplicateNames: string[];
  hasDynamicRegistration: boolean;
}

export interface AuditCoverage {
  skillsDiscovered: string[];
  markdownFilesAnalyzed: string[];
  skippedFiles: SkippedFile[];
  packagesAnalyzed: number;
  sourceFilesAnalyzed: number;
  exportedSymbolsDiscovered: number;
  mcpToolsDiscovered: number;
  mcpServersDiscovered: McpServerCoverageEntry[];
  incompleteAnalysis: boolean;
  incompleteReasons: string[];
}

export interface AuditReport {
  root: string;
  commit: string | null;
  coverage: AuditCoverage;
  counts: Record<FindingStatus, number>;
  findings: AuditFinding[];
}

export interface AuditOptions {
  /** Absolute or relative path to repository root. */
  root: string;
  /** Optional pinned git commit SHA; when set, reads strictly via git object store. */
  commit?: string;
  /** Optional explicit skill path(s) relative to repo root. */
  skillPaths?: string[];
  /** Follow relative Markdown links from `skillPaths`. Default: true. Set false for scoped/sampled audits. */
  followReferences?: boolean;
  /** Markdown files skill discovery leaves out: neither read nor followed. */
  excludeSkillFiles?: string[];
  /** Safety bounds. */
  limits?: {
    maxMarkdownFiles?: number;
    maxMarkdownBytes?: number;
    maxSourceFiles?: number;
    maxSourceBytes?: number;
    maxReferenceDepth?: number;
  };
}

export interface PackageManifestFact {
  manifestPath: string;
  dir: string;
  name: string;
  version: string | null;
  private: boolean;
  exportSubpaths: string[];
  exportTargets: Record<string, string[]>;
  mainEntry: string | null;
  moduleEntry: string | null;
}

export interface McpToolFact {
  name: string;
  prefix: string;
  serverId?: string;
  serverName?: string;
  sourcePath: string;
  line: number;
}

export interface McpServerInventory {
  serverId: string;
  serverName: string;
  sourcePath: string;
  line: number;
  tools: McpToolFact[];
  duplicateNames: string[];
  hasDynamicRegistration: boolean;
}

export interface McpToolEnumFact {
  toolName: string;
  paramName: string;
  values: string[];
  sourcePath: string;
  line: number;
  endLine: number;
  isDynamic?: boolean;
}

export interface SubpathExportResolution {
  symbols: Map<string, SourceLocation>;
  typeOnlySymbols: Set<string>;
  complete: boolean;
  entryPath: string | null;
  unresolvedReason?: string;
}

export interface DiscoveredSourceFacts {
  packages: PackageManifestFact[];
  exportsByPackage: Map<string, Map<string, SourceLocation>>;
  resolveSubpathExports: (pkgName: string, subpath: string) => SubpathExportResolution | null;
  mcpTools: McpToolFact[];
  mcpServers: McpServerInventory[];
  mcpToolEnums: McpToolEnumFact[];
  hasDynamicMcpRegistration: boolean;
  sourceFilesAnalyzed: number;
  skippedSourceFiles: SkippedFile[];
}
