// The rules of a release that need no git and no network. tools/release.mjs uses them, and
// tools/release-rules.test.mjs tests them (`npm run test:release`).

/** The release types the workflow offers. */
export const RELEASE_TYPES = ['stable', 'rc', 'beta', 'alpha'];

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/**
 * The release type, from the value of `--type`. Throws for anything else: a misspelt prerelease
 * type must not fall back to a stable release.
 */
export function parseReleaseType(value) {
  if (!RELEASE_TYPES.includes(value)) {
    throw new Error(`--type is one of ${RELEASE_TYPES.join(', ')}, not "${value ?? ''}"`);
  }
  return value;
}

/** The parts of a version, or throws when the text is not one. */
function parseVersion(version) {
  const match = VERSION.exec(version);
  if (!match) throw new Error(`"${version}" is not a version`);
  return { prerelease: match[4] === undefined ? [] : match[4].split('.') };
}

export function isPrerelease(version) {
  return parseVersion(version).prerelease.length > 0;
}

/** The npm tag of a version: `latest` for a stable version, `next` for a prerelease. */
export function npmTag(version) {
  return isPrerelease(version) ? 'next' : 'latest';
}

/**
 * Whether a version has the shape of its release type: no prerelease part for `stable`, and the
 * type's name first in the prerelease part for the others (`0.7.0-rc.0` for `rc`).
 */
export function versionMatchesReleaseType(version, type) {
  const { prerelease } = parseVersion(version);
  return type === 'stable' ? prerelease.length === 0 : prerelease[0] === type;
}

/**
 * What to ask Nx's `releaseVersion` for, besides the commits. A prerelease type is a `preid`.
 * Nx keeps a prerelease a prerelease (0.7.0-rc.0, then rc.1), so a stable release after one
 * names its version: the current one without the prerelease part.
 */
export function versionOptions(type, currentVersion) {
  if (type !== 'stable') return { preid: type };
  if (isPrerelease(currentVersion)) return { specifier: currentVersion.replace(/-.*$/, '') };
  return {};
}
