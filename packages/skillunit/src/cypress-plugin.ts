/**
 * `import { skillunit } from 'skillunit/cypress/plugin'`, for `setupNodeEvents` of
 * `cypress.config.js`: `skillunit(on, config)` registers the task that writes the records the
 * browser sends, where `skillunit.yaml` says, as the other entries do.
 *
 * A record says where its unit is declared. The browser gives the stack of the declaration, read
 * through the source maps: the place is the first line of it that is in a file of the project. When
 * there is none, it is the spec, at the line that has the id; for an id made when the test runs,
 * which is nowhere in the text, it is the spec's first line.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CypressEntry } from './cypress.js';
import type { SourceLine } from './unit/source-map.js';
import { removeUnit, writeUnit } from './unit/write.js';

/** Where this package is: the frames of the helper itself are of no unit. */
const OWN = realpathSync(dirname(fileURLToPath(import.meta.url))) + sep;

/** Registers the task. `on` and `config` are those of `setupNodeEvents`. */
export function skillunit(on: (event: 'task', tasks: Record<string, (arg: any) => unknown>) => unknown, config: { projectRoot: string }): void {
  const root = config.projectRoot;
  on('task', {
    'skillunit:write'(entries: CypressEntry[]) {
      for (const { record, key, removed, places, spec } of entries) {
        // The port of Cypress's server changes from one run to the next, and the key must not.
        const name = `${spec}:${key.replace(/https?:\/\/[^/]+/g, '')}`;
        if (removed) removeUnit(record, name, root);
        else writeUnit({ ...record, ...(placeIn(root, places) ?? placeById(root, spec, record.id)) }, name, root);
      }
      return null;
    },
  });
}

/** The first of `places` in a file of the project that is not this package's. */
function placeIn(root: string, places: SourceLine[]): { file: string; line: number } | undefined {
  for (const { source, line } of places) {
    const file = fileOf(root, source);
    // A bundler keeps what it makes of this package in a folder of `node_modules`, where no test is.
    if (file && !realpathSync(file).startsWith(OWN) && !/(?:^|[\\/])node_modules[\\/]/.test(relative(root, file))) return { file, line };
  }
  return undefined;
}

/**
 * The file a source map names: `webpack://<name>/./cypress/e2e/a.cy.js` from webpack, and the
 * address the browser loaded it from in Vite, `…/__cypress/src/cypress/component/a.cy.js`, or
 * `…/@fs/<path>` when it is outside the root. Vite's own maps have the whole path of the file.
 */
function fileOf(root: string, source: string): string | undefined {
  const webpack = /^webpack:\/\/[^/]*\/(.*)$/.exec(source);
  // webpack writes the path as it is, and an address has it encoded.
  const path = webpack ? webpack[1]!.replace(/\?.*$/, '') : decodeURIComponent(new URL(source).pathname);
  const fs = path.indexOf('/@fs/');
  const files = fs >= 0 ? [path.slice(fs + '/@fs'.length)] : webpack ? [resolve(root, path)] : [join(root, path.replace(/^\/__cypress\/src\//, '/')), path];
  return files.find((file) => statSync(file, { throwIfNoEntry: false })?.isFile());
}

/** The place in the spec of the declaration of `id`, as its text has it. */
function placeById(root: string, spec: string, id: string): { file: string; line: number } {
  const file = resolve(root, spec);
  const text = readFileSync(file, 'utf8');
  const m = new RegExp(`\\b(?:unit|setup|ask)(?:\\.skip|\\.only)?\\(\\s*['"\`]${id}['"\`]`).exec(text);
  return { file, line: m ? text.slice(0, m.index).split('\n').length : 1 };
}
