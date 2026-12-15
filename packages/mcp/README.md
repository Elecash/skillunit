# @skillunit/mcp

A local MCP server that helps a coding agent audit the agent skills of a checkout against its
code. The agent finds what a skill gets wrong; the server checks that each finding cites real
lines, and shows the findings once, in an MCP App where the user accepts or skips each one.

## Run it

Build it from this repository:

```bash
npm --prefix apps/audit-ui run build
npm --prefix packages/mcp run build
```

Then add it to your MCP client, with the checkouts it may read:

```json
{
  "mcpServers": {
    "skillunit-audit": {
      "command": "node",
      "args": ["/abs/path/to/skillunit/packages/mcp/bin/skillunit-mcp.js", "--root", "/abs/path/to/repo"]
    }
  }
}
```

`--root` can be given more than once; the first root is the default of every tool. Without
`--root`, the server reads the folder it starts in. `SKILLUNIT_MCP_ROOTS` takes a comma-separated
list as well.

## Ask the agent

Use the `audit` prompt of the server, or write:

```
Audit the skills in this repository against the code with the SkillUnit Audit tools.
Follow the method that audit_start returns, and show me the review at the end.
```

The agent's skill for this server is in [`skills/audit`](../../skills/audit/SKILL.md), built
from the tests in `src/skill`.

## Tools

- `audit_start({ root?, hints? })`: the head commit, whether the tree is dirty, the skills with
  their reference files, the method, and hints from a static scan, which are unverified leads.
- `audit_check({ root?, findings })`: checks 1 to 50 findings against the checkout as it is now.
  Each finding cites skill lines and code lines with words quoted from them; a rejected finding
  names its field and returns the text at the cited lines now.
- `audit_review({ root?, findings, notChecked? })`: checks the findings the same way and returns
  the review: each finding with its lines, the diff of each fix, one entry per file, what was not
  checked, and a review ID. It opens the App when the host supports MCP Apps; the text result is
  the same review as Markdown.

In the App, the user accepts or skips each finding, then chooses Leave unchanged, Fix only, or
Fix & protect. Proceed sends one message to the agent: it checks the findings again with
`audit_check`, applies the accepted replacements, and for Fix & protect adds SkillUnit tests.
When the host cannot take a message, the App shows it to copy.

## What it does not do

- It does not run, import, install in or write to the checkout. It reads files and runs
  `git rev-parse`, `git status` and `git ls-files`, with the repository's fsmonitor hook off.
- It does not audit skill files git ignores: `audit_start` lists them apart, since a fix or a test
  there would not reach a clean clone.
- It keeps nothing between calls: no sessions. The same findings give the same review in any
  server process.
- It reads no credential files (`.env`, keys, `.npmrc` and the like) and no path outside the
  allowed roots.
- It makes no network or model calls. Your agent's host may send tool results to its own model.
- It does not edit files, write tests or decide what to fix. The agent does, after the user
  chooses.
