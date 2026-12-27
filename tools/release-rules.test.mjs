import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { compareVersions, npmTag, parseExplicitVersion, parseReleaseType, versionMatchesReleaseType, versionOptions } from './release-rules.mjs';

describe('parseReleaseType', () => {
  it('returns each of the four types', () => {
    for (const type of ['stable', 'rc', 'beta', 'alpha']) assert.equal(parseReleaseType(type), type);
  });

  it('throws for any other value, and for none', () => {
    assert.throws(() => parseReleaseType('Stable'), /--type is one of stable, rc, beta, alpha, not "Stable"/);
    assert.throws(() => parseReleaseType('apha'), /not "apha"/);
    assert.throws(() => parseReleaseType(undefined), /not ""/);
  });
});

describe('npmTag', () => {
  it('gives latest to a stable version', () => {
    assert.equal(npmTag('0.7.0'), 'latest');
    assert.equal(npmTag('1.0.0'), 'latest');
  });

  it('gives next to a prerelease', () => {
    assert.equal(npmTag('0.7.0-rc.0'), 'next');
    assert.equal(npmTag('1.0.0-rc.0'), 'next');
    assert.equal(npmTag('0.7.0-beta.3'), 'next');
    assert.equal(npmTag('1.0.0-alpha.0'), 'next');
  });

  it('throws for a text that is not a version', () => {
    assert.throws(() => npmTag('v0.7.0'), /"v0.7.0" is not a version/);
    assert.throws(() => npmTag('latest'), /is not a version/);
  });
});

describe('versionMatchesReleaseType', () => {
  it('accepts a version of its type', () => {
    assert.equal(versionMatchesReleaseType('0.7.0', 'stable'), true);
    assert.equal(versionMatchesReleaseType('1.0.0', 'stable'), true);
    assert.equal(versionMatchesReleaseType('1.0.0-rc.0', 'rc'), true);
    assert.equal(versionMatchesReleaseType('0.7.0-beta.12', 'beta'), true);
    assert.equal(versionMatchesReleaseType('0.7.0-alpha.0', 'alpha'), true);
  });

  it('rejects a prerelease for stable, and a stable version for a prerelease type', () => {
    assert.equal(versionMatchesReleaseType('1.0.0-rc.0', 'stable'), false);
    assert.equal(versionMatchesReleaseType('1.0.0', 'rc'), false);
  });

  it('rejects the prerelease of another type', () => {
    assert.equal(versionMatchesReleaseType('1.0.0-alpha.0', 'beta'), false);
    assert.equal(versionMatchesReleaseType('1.0.0-rc.0', 'alpha'), false);
  });
});

describe('compareVersions and explicit 1.0.0 transitions', () => {
  it('orders semver versions and prereleases accurately', () => {
    assert.equal(compareVersions('0.7.12', '1.0.0-rc.0'), -1);
    assert.equal(compareVersions('1.0.0-rc.0', '1.0.0-rc.1'), -1);
    assert.equal(compareVersions('1.0.0-rc.1', '1.0.0-rc.10'), -1);
    assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1);
    assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  });

  it('supports explicit first-major transitions: 0.9.x -> 1.0.0-rc.0 -> rc.1 -> 1.0.0', () => {
    assert.deepEqual(versionOptions('rc', '0.7.12', '1.0.0-rc.0'), { specifier: '1.0.0-rc.0' });
    assert.deepEqual(versionOptions('rc', '0.9.0', '1.0.0-rc.0'), { specifier: '1.0.0-rc.0' });
    assert.deepEqual(versionOptions('rc', '1.0.0-rc.0'), { preid: 'rc' });
    assert.deepEqual(versionOptions('stable', '1.0.0-rc.1'), { specifier: '1.0.0' });
    assert.deepEqual(versionOptions('stable', '0.9.0', '1.0.0'), { specifier: '1.0.0' });
  });

  it('rejects mismatched or non-increasing explicit versions', () => {
    assert.throws(() => parseExplicitVersion('1.0.0', 'rc', '0.9.0'), /does not match --type rc/);
    assert.throws(() => parseExplicitVersion('1.0.0-rc.0', 'stable', '0.9.0'), /does not match --type stable/);
    assert.throws(() => parseExplicitVersion('0.7.12', 'stable', '0.7.12'), /must be greater than current version/);
    assert.throws(() => parseExplicitVersion('0.7.11', 'stable', '0.7.12'), /must be greater than current version/);
    assert.throws(() => parseExplicitVersion('v1.0.0', 'stable', '0.9.0'), /is not a version/);
  });
});

describe('versionOptions', () => {
  it('asks for a preid for a prerelease type', () => {
    assert.deepEqual(versionOptions('rc', '0.6.1'), { preid: 'rc' });
    assert.deepEqual(versionOptions('beta', '0.7.0-alpha.2'), { preid: 'beta' });
  });

  it('asks for nothing more for a stable release after a stable version', () => {
    assert.deepEqual(versionOptions('stable', '0.6.1'), {});
  });

  it('names the version for a stable release after a prerelease', () => {
    assert.deepEqual(versionOptions('stable', '1.0.0-rc.1'), { specifier: '1.0.0' });
  });
});
