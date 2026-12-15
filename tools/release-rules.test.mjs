import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { npmTag, parseReleaseType, versionMatchesReleaseType, versionOptions } from './release-rules.mjs';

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
    assert.equal(versionMatchesReleaseType('0.7.0-rc.0', 'rc'), true);
    assert.equal(versionMatchesReleaseType('0.7.0-beta.12', 'beta'), true);
    assert.equal(versionMatchesReleaseType('0.7.0-alpha.0', 'alpha'), true);
  });

  it('rejects a prerelease for stable, and a stable version for a prerelease type', () => {
    assert.equal(versionMatchesReleaseType('0.7.0-rc.0', 'stable'), false);
    assert.equal(versionMatchesReleaseType('0.7.0', 'rc'), false);
  });

  it('rejects the prerelease of another type', () => {
    assert.equal(versionMatchesReleaseType('0.7.0-alpha.0', 'beta'), false);
    assert.equal(versionMatchesReleaseType('0.7.0-rc.0', 'alpha'), false);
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
    assert.deepEqual(versionOptions('stable', '0.7.0-rc.1'), { specifier: '0.7.0' });
  });
});
