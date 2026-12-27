// Releases `skillunit` and `@skillunit/mcp` at one version with Nx Release (see `release` in
// nx.json and RELEASING.md). Run by .github/workflows/release.yml:
//
//   node tools/release.mjs --type stable|rc|beta|alpha [--version 1.0.0-rc.0] [--dry-run]
//
// The version lives in the git tag `v<version>`: the manifests say 0.0.0 in git. Nx works out the
// next version from the conventional commits since that tag. This script writes it into the
// manifests, uncommitted, and builds both packages. Nx then writes CHANGELOG.md, commits only that
// file, tags, pushes, creates the GitHub release and publishes both packages. With --dry-run
// nothing is committed, tagged, pushed, released or published. The manifests say 0.0.0 again at
// the end. npm's own config gives the registry, so `npm_config_registry` points the run elsewhere.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { releaseChangelog, releasePublish, releaseVersion } from 'nx/release';
import { npmTag, parseReleaseType, versionMatchesReleaseType, versionOptions } from './release-rules.mjs';

/** The packages of the release group in nx.json: Nx project and folder. */
const PACKAGES = [
  { project: 'skillunit', dir: 'packages/skillunit' },
  { project: 'mcp', dir: 'packages/mcp' },
];

const summary = [];
const say = (line = '') => {
  console.log(line);
  summary.push(line);
};
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

for (const pkg of PACKAGES) pkg.name = JSON.parse(readFileSync(`${pkg.dir}/package.json`, 'utf8')).name;

let exitCode = 0;
try {
  await release();
} catch (err) {
  exitCode = 1;
  const message = err instanceof Error ? err.message : String(err);
  console.error(`release: ${message}`);
  summary.push('', `**Stopped**: ${message}`);
} finally {
  for (const pkg of PACKAGES) writeVersion(pkg, '0.0.0');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
}
process.exit(exitCode);

async function release() {
  const { values } = parseArgs({
    options: {
      type: { type: 'string' },
      version: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const type = parseReleaseType(values.type);
  const explicitVersion = values.version?.trim() || undefined;
  const dryRun = values['dry-run'] ?? false;

  say(`## Release of ${PACKAGES.map((p) => p.name).join(' and ')}: ${type}${dryRun ? ', dry run' : ''}`);
  say();

  // npm accepts a trusted publisher only for a package that exists, so the first publication of a
  // package is made by hand.
  const unpublished = PACKAGES.filter((p) => !published(p.name));
  if (unpublished.length) {
    const message = `${unpublished.map((p) => p.name).join(' and ')} ${unpublished.length === 1 ? 'has' : 'have'} never been published to npm. Read "First publication" in RELEASING.md.`;
    if (!dryRun) throw new Error(message);
    say(`${message} A real run stops here; this dry run goes on.`);
    say();
  }

  const last = git('describe', '--tags', '--abbrev=0', '--match', 'v*');
  const current = last.slice(1);
  say(`Current version: **${current}**, from the git tag \`${last}\` (${git('rev-parse', '--short', `${last}^{commit}`)}).`);
  say();

  // A run that pushed its tag and stopped before publishing left a tag with a package missing.
  // Publish that version from its tag: main may have moved since. Nx skips a package whose
  // version is on npm already, so only the missing one goes out.
  const atTag = PACKAGES.filter((p) => !unpublished.includes(p) && existsAt(last, p));
  const missing = atTag.filter((p) => !published(p.name, current));
  if (missing.length) {
    say(`${missing.map((p) => `${p.name}@${current}`).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not on npm: a run tagged \`${last}\` and stopped before publishing.`);
    say(`Nothing to version. ${dryRun ? 'Would publish' : 'Publishing'} ${current} from \`${last}\`, with the npm tag \`${npmTag(current)}\`.`);
    if (dryRun) {
      say('Dry run: nothing was checked out, built or published.');
      return;
    }
    const lockChanged = spawnSync('git', ['diff', '--quiet', 'HEAD', last, '--', 'package-lock.json']).status !== 0;
    git('checkout', '--detach', last);
    if (lockChanged) run('npm', ['ci'], { CYPRESS_INSTALL_BINARY: '0' });
    for (const pkg of atTag) writeVersion(pkg, current);
    build(atTag);
    await publish(current, dryRun);
    return;
  }

  const { workspaceVersion, projectsVersionData, releaseGraph } = await releaseVersion({
    ...versionOptions(type, current, explicitVersion),
    dryRun,
    verbose: false,
    stageChanges: false,
  });
  if (!workspaceVersion) {
    say('**Nothing to release**: no commit since the last tag changes the version.');
    return;
  }
  if (!versionMatchesReleaseType(workspaceVersion, type)) {
    throw new Error(`Nx worked out ${workspaceVersion}, which is not a ${type} version`);
  }
  say(`Version it ${dryRun ? 'would release' : 'releases'}: **${workspaceVersion}**, npm tag \`${npmTag(workspaceVersion)}\`.`);
  say();

  // Nx has written the version into the manifests, unstaged, so the release commit carries only
  // CHANGELOG.md. A dry run writes nothing: write it here, so the build and the dry-run publish
  // see the version a real run would publish. The App's HTML carries it too.
  for (const pkg of PACKAGES) writeVersion(pkg, workspaceVersion);
  build(PACKAGES);

  // A dry run does not ask GitHub about the release: it needs no token and no access to GitHub.
  const changelog = await releaseChangelog({
    version: workspaceVersion,
    versionData: projectsVersionData,
    releaseGraph,
    dryRun,
    verbose: false,
    ...(dryRun ? { createRelease: false } : {}),
  });
  say(`Changelog entry ${dryRun ? 'it would write' : 'written'} to CHANGELOG.md, and the GitHub release notes:`);
  say();
  say(changelog.workspaceChangelog?.contents?.trim() || '(empty)');
  say();

  await publish(workspaceVersion, dryRun);
  if (dryRun) say('Dry run: nothing was committed, tagged, pushed, released or published.');
}

/** Publishes the packages of the group with Nx. Fails if any publish fails. */
async function publish(version, dryRun) {
  const results = await releasePublish({ tag: npmTag(version), dryRun, verbose: false });
  const failed = Object.entries(results).filter(([, result]) => result.code !== 0);
  if (failed.length) throw new Error(`publishing ${failed.map(([project]) => project).join(' and ')} failed`);
  say(`${dryRun ? 'Would publish' : 'Published'} ${PACKAGES.map((p) => `${p.name}@${version}`).join(' and ')} with the npm tag \`${npmTag(version)}\`, except a version already on npm.`);
}

function build(packages) {
  run('npx', ['nx', 'run-many', '-t', 'build', '-p', packages.map((p) => p.project).join(','), '--skip-nx-cache']);
}

/**
 * Whether `name@version` is on npm, or with no version whether any version of `name` is. Only a
 * 404 means it is not; any other failure stops the run.
 */
function published(name, version) {
  const spec = version ? `${name}@${version}` : name;
  const result = spawnSync('npm', ['view', spec, 'version', '--json'], { encoding: 'utf8' });
  let out;
  try {
    out = JSON.parse(result.stdout);
  } catch {
    out = undefined;
  }
  if (result.status === 0) return version ? out === version : out !== undefined;
  if (result.status !== 0 && out?.error?.code === 'E404') return false;
  const said = out?.error ? `${out.error.code}: ${out.error.summary}` : (result.stderr || result.stdout).trim().split('\n').slice(0, 5).join('\n');
  throw new Error(`could not ask npm whether ${spec} is published (npm view exited ${result.status})\n${said}`);
}

/** Whether the package exists in the commit of `tag`. */
function existsAt(tag, pkg) {
  return spawnSync('git', ['cat-file', '-e', `${tag}:${pkg.dir}/package.json`]).status === 0;
}

/** Writes the version into the package's manifest, which says 0.0.0 in git. */
function writeVersion(pkg, version) {
  const file = `${pkg.dir}/package.json`;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return; // not in this commit: an older tag
  }
  const next = text.replace(/("version":\s*")[^"]*(")/, `$1${version}$2`);
  if (next !== text) writeFileSync(file, next);
}

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}
