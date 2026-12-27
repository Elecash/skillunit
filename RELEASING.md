# Releasing SkillUnit

Two npm packages are released together, always at the same version: `skillunit`
(`packages/skillunit`) and `@skillunit/mcp` (`packages/mcp`, which ships the App built by
`apps/audit-ui`). The other projects are private.

## What a release does

`tools/release.mjs`, run by `.github/workflows/release.yml`:

1. Stops if either package has never been published to npm (see "First publication").
2. Reads the current version from the last `v<version>` tag. The manifests say `0.0.0` in git and
   are never committed with a version.
3. If a package of that tag is missing from npm, a run stopped before publishing: it checks out
   the tag, builds and publishes that version. Nx skips a version already on npm. Nothing else
   happens in that run.
4. Otherwise Nx works out the next version from the conventional commits since the tag. Below
   1.0 a breaking change bumps the minor and a `feat` or `fix` the patch. For an intentional major
   transition (such as `0.7.12` -> `1.0.0-rc.0`, or `0.9.x` -> `1.0.0`), pass `--version <ver>`
   (or the workflow's `version` input): `release-rules.mjs` checks that it matches `--type` and is
   strictly greater than the current tag. Subsequent `rc` runs bump `1.0.0-rc.0` -> `1.0.0-rc.1`
   automatically, and a `stable` run promotes `1.0.0-rc.N` -> `1.0.0` automatically. No matching
   commit (and no `--version`): nothing to release.
5. Writes the version into both manifests, uncommitted, and builds both packages. The App's HTML
   carries the version.
6. Nx writes the entry in `CHANGELOG.md`, commits only that file
   (`chore(release): publish <version>`), tags `v<version>`, pushes to `main` and creates the
   GitHub release.
7. Nx publishes both packages: npm tag `latest` for a stable version, `next` for an rc, beta or
   alpha. The run fails if a publish fails.

The job summary shows the type, the current version and its tag, the new version, the npm tag
and the changelog entry.

## Run it

Actions -> release -> Run workflow, on `main`. Choose the type (`stable`, `rc`, `beta`, `alpha`).
It runs CI's checks and the end-to-end suites of both packages first.

`dry-run` is on by default. A dry run prints the version, the changelog entry and the contents
of both tarballs (`npm publish --dry-run`), and changes nothing: no commit, tag, push, GitHub
release or publication. Run it again with `dry-run` off to release.

Locally, the same dry run: `node tools/release.mjs --type rc --version 1.0.0-rc.0 --dry-run` (or
`node tools/release.mjs --type stable --dry-run`). It leaves the tree as it was.

## If a release stops halfway

Fix the cause and run the workflow again. If the tag was pushed and a package is missing from
npm, the run publishes that version from its tag and makes no new version. If nothing was
pushed, it starts over.

## First publication

npm accepts a trusted publisher only for a package that exists, so the first version of
`@skillunit/mcp` is published by hand. The scope `@skillunit` must be an npm organization you
own. From a clean checkout of `main`, signed in to npm (`npm login`), with npm 11:

```bash
npm ci
VERSION=$(git describe --tags --abbrev=0 --match 'v*' | cut -c2-)
npm pkg set version=$VERSION -w @skillunit/mcp
npx nx build mcp --skip-nx-cache
npm publish -w @skillunit/mcp --access public --dry-run
npm publish -w @skillunit/mcp --access public
git checkout -- packages/mcp/package.json
```

This publishes `@skillunit/mcp` at the version of the last tag, the version `skillunit` has on
npm. Check the dry run's list first: `LICENSE`, `README.md`, `bin/skillunit-mcp.js` and `dist/`,
with `dist/assets/audit-app.html`. The next release then publishes both packages at the next
version.

## Trusted publisher

On npmjs.com, in the settings of each package (`skillunit` has one already), add a trusted
publisher for GitHub Actions:

- Organization or user: `Elecash`
- Repository: `skillunit`
- Workflow filename: `release.yml`
- Environment: empty

Do not rename `.github/workflows/release.yml`. Publishing then needs no token, and npm attaches
the provenance.
