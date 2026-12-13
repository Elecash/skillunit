/**
 * `--changed`: select by declaration, skill files and, for state, sources outside the skill.
 * The skill files come from git: what differs in the working tree from the merge base of HEAD
 * with `--base` (default: the default branch), untracked files included.
 */
import { existsSync, realpathSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { isMarkdownPath } from '../files.js';
import { defaultBase, Git } from '../git.js';
import { ConfigError } from '../problems.js';
import { normalizeSkillPath } from '../unit/contract.js';
import type { Question } from './questions.js';
import type { Selection } from './runner.js';

export interface ChangedSince {
  /** The ref given or found, and the merge-base commit the diff starts from. */
  ref: string;
  commit: string;
  /** Files of the skill that changed, from the skill folder, with `/`. */
  files: string[];
  declarations?: Set<string>;
  outside?: boolean;
}

/** With targets, the skill covers declared documents and the files questions read. */
export function targetScope(documents: string[], questions: Question[]) {
  const files = new Set(documents);
  let allMarkdown = false;
  for (const q of questions) {
    if ('state' in q) continue;
    files.add(normalizeSkillPath(q.file));
    if (q.withFiles === 'all') allMarkdown = true;
    else for (const file of q.withFiles) files.add(normalizeSkillPath(file));
  }
  return (file: string) => files.has(file) || (allMarkdown && isMarkdownPath(file));
}

/** The skill files that differ in the working tree from the merge base of `base` and HEAD. */
export function changedSkillFiles(skill: string | false, base?: string, cwd = process.cwd(), owns?: (file: string) => boolean): ChangedSince {
  const skillDir = realpathSync(skill || cwd);
  const git = new Git(skillDir);
  const top = git.top();
  if (!top) throw new ConfigError(`--changed needs a git repository to tell which skill files changed; ${skillDir} is not in one`);
  const ref = base ?? defaultBase(git);
  if (!git.commit(ref)) throw new ConfigError(`--base ${ref} is not a commit in this repository`);
  const commit = git.mergeBase(ref, 'HEAD');
  const skillPath = relative(realpathSync(top), skillDir).split(sep).join('/');
  const prefix = skillPath ? `${skillPath}/` : '';
  const paths = new Git(top).changedSince(commit);
  const inSkill = (p: string) => p.startsWith(prefix) && (!owns || owns(p.slice(prefix.length)));
  const files = skill === false ? [] : paths.filter(inSkill).map((p) => p.slice(prefix.length));
  const declarations = new Set(paths.map((p) => join(top, p)));
  return { ref, commit, files, declarations, outside: paths.length > files.length };
}

export function changedSelection(changed: ChangedSince): Selection {
  const files = new Set(changed.files);
  const norm = (p: string) => posix.normalize(p.split('\\').join('/'));
  const anyMarkdown = changed.files.some(isMarkdownPath);

  return (q) => {
    const file = q.declared.file;
    if (changed.declarations && (changed.declarations.has(file) || (existsSync(file) && changed.declarations.has(realpathSync(file))))) return true;
    if ('state' in q) return Boolean(changed.outside);
    return files.has(norm(q.file)) || (q.withFiles === 'all' ? anyMarkdown : q.withFiles.some((f) => files.has(norm(f))));
  };
}
