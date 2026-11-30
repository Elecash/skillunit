import assert from 'node:assert/strict';
// #region skill:tinylib
import { DEFAULT_TIMEOUT, resolveTimeout } from 'tinylib';
// #endregion
import { ask, setup, unit } from './skillunit.js';

setup('tinylib', {
  file: 'SKILL.md',
  title: 'tinylib',
  description: 'How long a tinylib request waits before it gives up.',
  frontmatter: { name: 'tinylib', description: 'Use when setting or reading a timeout in tinylib.' },
});

unit(
  'default-timeout',
  {
    when: 'a request sets no `timeout`.',
    value: `the request waits ${DEFAULT_TIMEOUT / 1000} seconds.`,
    values: { seconds: DEFAULT_TIMEOUT / 1000 },
  },
  () => {
    assert.equal(resolveTimeout(), DEFAULT_TIMEOUT);
  },
);

unit(
  'own-timeout',
  {
    when: 'a request needs another limit.',
    do: 'pass `timeout` in milliseconds; it replaces the default for that request only.',
  },
  () => {
    // #region skill:own-timeout
    const timeout = resolveTimeout({ timeout: 500 });
    // #endregion
    assert.equal(timeout, 500);
    assert.equal(resolveTimeout(), DEFAULT_TIMEOUT);
  },
);

unit.skip('skipped-unit', { when: 'never.', do: 'nothing.' }, () => {
  assert.fail('a skipped unit must not run');
});

ask('no-connect-timeout', {
  scenario: 'The user wants a request to give up if the connection takes longer than one second.',
  question: 'What does the skill say?',
  options: {
    timeout: 'Set `timeout` on the request',
    connect: 'Set `connectTimeout` on the request',
  },
  expect: 'timeout',
});
