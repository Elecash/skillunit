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
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/** Compares two semver versions (-1, 0, 1). */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
  }
  if (!pa.prerelease.length && !pb.prerelease.length) return 0;
  if (!pa.prerelease.length) return 1;
  if (!pb.prerelease.length) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const na = /^\d+$/.test(ia) ? Number(ia) : null;
    const nb = /^\d+$/.test(ib) ? Number(ib) : null;
    if (na !== null && nb !== null) return na < nb ? -1 : 1;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return ia < ib ? -1 : 1;
  }
  return 0;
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
 * type's name first in the prerelease part for the others (`1.0.0-rc.0` for `rc`).
 */
export function versionMatchesReleaseType(version, type) {
  const { prerelease } = parseVersion(version);
  return type === 'stable' ? prerelease.length === 0 : prerelease[0] === type;
}

/**
 * Validates an explicit `--version` override (used for intentional major transitions such as
 * `0.7.12 -> 1.0.0-rc.0` or `0.9.x -> 1.0.0`). Rejects malformed versions, mismatches with
 * `--type`, or versions that are not strictly greater than `currentVersion`.
 */
export function parseExplicitVersion(explicitVersion, type, currentVersion) {
  if (explicitVersion === undefined || explicitVersion === '') return undefined;
  const trimmed = explicitVersion.trim();
  parseVersion(trimmed);
  if (!versionMatchesReleaseType(trimmed, type)) {
    throw new Error(`explicit --version "${trimmed}" does not match --type ${type}`);
  }
  if (compareVersions(trimmed, currentVersion) <= 0) {
    throw new Error(`explicit --version "${trimmed}" must be greater than current version "${currentVersion}"`);
  }
  return trimmed;
}

/**
 * What to ask Nx's `releaseVersion` for, besides the commits.
 * - An explicit `--version` override pins the exact next version (validated against `--type` and `currentVersion`).
 * - Otherwise, a prerelease type passes `preid`, and promoting a prerelease to `stable` drops the prerelease suffix.
 */
export function versionOptions(type, currentVersion, explicitVersion) {
  const pinned = parseExplicitVersion(explicitVersion, type, currentVersion);
  if (pinned) return { specifier: pinned };
  if (type !== 'stable') return { preid: type };
  if (isPrerelease(currentVersion)) return { specifier: currentVersion.replace(/-.*$/, '') };
  return {};
}
