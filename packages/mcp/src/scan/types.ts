export type FindingStatus = 'confirmed' | 'potential' | 'verified' | 'unknown';

export interface SourceLocation {
  path: string;
  startLine: number;
  endLine: number;
}

export interface SuggestedUnit {
  id: string;
  target: string;
  markers: { start: string; end: string };
  snippet: string;
}

export interface FindingScope {
  packageName?: string;
  entryPoint?: string | null;
  version?: string | null;
  framework?: string;
  serverName?: string;
  serverPath?: string;
  cliCommand?: string;
  alternatives?: string[];
  ambiguityReason?: string;
}

export interface FindingEvidenceDetails {
  kind: 'mcp_enum_omission' | 'mcp_enum_invalid';
  toolName: string;
  paramName: string;
  registryKind: 'object_keys' | 'string_array' | 'inline_array';
  registryName?: string;
  registrySourcePath: string;
  registryStartLine: number;
  registryEndLine: number;
  schemaPath?: string;
  schemaLine?: number;
  schemaEndLine?: number;
  isDynamicRegistry: boolean;
  documentedValues: string[];
  sourceValues: string[];
  missingValues: string[];
  invalidValues?: string[];
  /** Leading bullet/prose before the enumerated value list (for prose-preserving diffs & tests). */
  docPrefix?: string;
  /** Trailing punctuation/text after the enumerated value list. */
  docSuffix?: string;
  /** Original raw documented passage lines before correction. */
  originalDocBlock?: string;
  /** Minimal corrected documented passage preserving surrounding prose & formatting. */
  correctedDocBlock?: string;
}

export interface AuditFinding {
  id: string;
  ruleId: string;
  status: FindingStatus;
  causeKey?: string;
  docLocation: SourceLocation;
  sourceLocation: SourceLocation | null;
  evidence: string;
  explanation: string;
  correction?: string;
  suggestedUnit?: SuggestedUnit;
  scope?: FindingScope;
  evidenceDetails?: FindingEvidenceDetails;
}

export interface SkippedFile {
  path: string;
  reason: string;
}

export interface PackageCoverageEntry {
  packageName: string;
  dir: string;
  filesAnalyzed: number;
  filesSkipped: number;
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

export interface ClaimAccounting {
  occurrences: number;
  uniqueSymbols: number;
  uniqueClaims: number;
  checkedExamples: number;
  verificationDepth: {
    nameResolution: number;
    argumentValidation: number;
    tsCompilation: number;
    catalogCompleteness: number;
    linkResolution: number;
  };
  omissions: {
    eligible: number;
    checked: number;
    unresolved: number;
    skipped: number;
    byReason: Record<string, number>;
  };
  note: string;
}

export interface AuditCoverage {
  skillsDiscovered: string[];
  markdownFilesAnalyzed: string[];
  skippedFiles: SkippedFile[];
  packagesAnalyzed: number;
  sourceFilesAnalyzed: number;
  packageCoverage: PackageCoverageEntry[];
  cliCommandsDiscovered: number;
  exportedSymbolsDiscovered: number;
  mcpToolsDiscovered: number;
  mcpServersDiscovered?: McpServerCoverageEntry[];
  incompleteAnalysis: boolean;
  incompleteReasons: string[];
}

export interface CandidatePassageMatch {
  factKind: 'cli_command' | 'export' | 'mcp_tool' | 'constant_or_bound' | 'package_name';
  factKey: string;
  sourceLocation: SourceLocation;
  matchedDocPath: string | null;
  matchedLines: [number, number] | null;
  matchedText: string | null;
  score: number;
}

export interface CategoryCounts {
  linksAndPaths: Record<FindingStatus, number>;
  contracts: Record<FindingStatus, number>;
  byContractFamily: {
    imports: Record<FindingStatus, number>;
    tsSnippets: Record<FindingStatus, number>;
    cli: Record<FindingStatus, number>;
    mcp: Record<FindingStatus, number>;
    apiAndCatalogs: Record<FindingStatus, number>;
  };
}

export interface AuditReport {
  auditorVersion: string;
  root: string;
  commit: string | null;
  elapsedMs: number;
  coverage: AuditCoverage;
  counts: Record<FindingStatus, number>;
  summaryByCategory: CategoryCounts;
  findings: AuditFinding[];
  verifiedChecks: AuditFinding[];
  claimAccounting?: ClaimAccounting;
  candidateRetrieval?: {
    totalSourceFacts: number;
    retrievedCount: number;
    missedCount: number;
    matches: CandidatePassageMatch[];
  };
}

export interface AuditOptions {
  /** Absolute or relative path to repository root. */
  root: string;
  /** Optional pinned git commit SHA; when set, reads strictly via git object store. */
  commit?: string;
  /** Optional explicit skill path(s) relative to repo root. */
  skillPaths?: string[];
  /** Markdown files skill discovery leaves out: neither read nor followed. */
  excludeSkillFiles?: string[];
  /** Include code->doc candidate retrieval output (used for Phase 1.5 evaluation). */
  includeCandidateRetrieval?: boolean;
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
  bins: Record<string, string>;
  exportSubpaths: string[];
  exportTargets: Record<string, string[]>;
  exportTypeTargets?: Record<string, string[]>;
  typesEntry?: string | null;
  mainEntry: string | null;
  moduleEntry: string | null;
}

export interface CliArgFact {
  name: string;
  type: 'string' | 'boolean' | 'number' | 'positional' | 'unknown';
  required: boolean;
  variadic?: boolean;
  alias?: string;
  defaultValue?: string;
  description?: string;
  line: number;
}

export interface CliCommandFact {
  commandKey: string; // e.g. "create frame", "set radius", "analyze snapshot", "export"
  framework: 'citty' | 'commander' | 'yargs' | 'custom';
  sourcePath: string;
  line: number;
  args: CliArgFact[];
  completeFlagSet: boolean;
  hasDynamicOptions?: boolean;
  knownFlags: string[];
  formatDefault?: string;
  prettyDefault?: boolean;
  validFormats?: string[];
}

export interface FunctionReturnFact {
  functionName: string;
  packageName: string | null;
  sourcePath: string;
  line: number;
  returnTypeName: string | null;
  returnFields: string[];
}

export interface InterfaceFact {
  name: string;
  sourcePath: string;
  line: number;
  properties: string[];
}

export interface NumericBoundFact {
  identifier: string;
  sourcePath: string;
  line: number;
  min?: number;
  max?: number;
  integerOnly?: boolean;
  rawExpression: string;
}

export interface McpToolFact {
  name: string;
  prefix: string;
  scope?: string;
  serverId?: string;
  serverName?: string;
  sourcePath: string;
  line: number;
  requiredParams?: string[];
  knownParams?: string[];
  paramEnums?: Record<string, string[]>;
  hasCompleteSchema?: boolean;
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
  registryKind: 'object_keys' | 'string_array' | 'inline_array';
  registryName?: string;
  schemaPath?: string;
  schemaLine?: number;
  schemaEndLine?: number;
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
  exportsByPackage: Map<string, Map<string, SourceLocation>>; // pkgName -> symbol -> loc
  resolveSubpathExports: (pkgName: string, subpath: string) => SubpathExportResolution | null;
  cliCommands: CliCommandFact[];
  functionReturns: FunctionReturnFact[];
  interfaces: InterfaceFact[];
  numericBounds: NumericBoundFact[];
  mcpTools: McpToolFact[];
  mcpServers: McpServerInventory[];
  mcpToolEnums: McpToolEnumFact[];
  hasDynamicMcpRegistration: boolean;
  sourceFilesAnalyzed: number;
  skippedSourceFiles: SkippedFile[];
  packageCoverage: PackageCoverageEntry[];
}
