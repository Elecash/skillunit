# @skillunit/mcp

A local MCP server that helps a coding agent audit the agent skills (`SKILL.md`) or instruction
files (`CLAUDE.md`, `AGENTS.md`) of a checkout against its code. The agent finds what the docs get
wrong; the server checks that each finding cites real lines, and shows the findings once, in an MCP
App where the user accepts or skips each one.

## Run it

Add it to your coding agent:

```bash
npx add-mcp @skillunit/mcp --name skillunit-audit
```

The same command works for every agent, Claude Desktop, Antigravity and Windsurf included. To
name the agent, add `-a <agent> -y`, as in `-a claude-desktop -y`. Or add it to your MCP client
by hand:

```json
{
  "mcpServers": {
    "skillunit-audit": {
      "command": "npx",
      "args": ["-y", "@skillunit/mcp"]
    }
  }
}
```

From a clone of this repository, build it with `npx nx run mcp:build` and use
`node packages/mcp/bin/skillunit-mcp.js` as the command.

## Which checkout it reads

The agent passes `root`, the absolute path of the repository it works in, to every tool. The
server decides on every call:

1. With folders you named with `--root <dir>`, repeatable, or `SKILLUNIT_MCP_ROOTS`, a
   comma-separated list: a `root` inside them is read, a Git repository or not, and a `root`
   outside them is refused. With no `root`, the one folder is read when it is a Git repository;
   otherwise the call asks the agent for `root`.
2. With no folder named, a `root` is read when it is inside a Git repository and is neither your
   home folder nor `/`.
3. With no `root`: the host's workspace root, when the host gives exactly one (`roots/list`,
   `file:` URIs only); else the folder the server starts in, with the checks of line 2. Else the
   call fails, says why, and asks the agent for `root`. The server reads no folder.

`audit_start` says who named the checkout, in `rootSource`: `user`, `agent`, `host` or `cwd`.

`--root` is optional. Use it to confine the server to some folders, or to fix one repository for
every call:

```json
{
  "mcpServers": {
    "skillunit-audit": {
      "command": "npx",
      "args": ["-y", "@skillunit/mcp", "--root", "/abs/path/to/repo"]
    }
  }
}
```

## Ask the agent

Use the `audit` prompt of the server, or write:

```
Audit the skills in this repository against the code with the SkillUnit Audit tools.
Follow the method that audit_start returns, and show me the review at the end.
```

The agent's skill for this server is in [`skills/audit`](../../skills/audit/SKILL.md), built
from the tests in `src/skill`.

## Tools

- `audit_start({ root?, hints? })`: the head commit, whether the tree is dirty, the skills
  (`SKILL.md`) and instruction files (`CLAUDE.md`, `AGENTS.md`) with their reference files, how
  many passages of each audited file are tied to a test, the method, and hints from a static scan,
  which are unverified leads. When a checkout has no `SKILL.md`, `audit_start` audits its
  `CLAUDE.md` and `AGENTS.md` files automatically; when both exist, skills stay the default and
  instruction files can still be audited on request.
- `audit_check({ root?, findings })`: checks 1 to 50 findings against the checkout as it is now.
  Each finding cites skill lines and code lines with words quoted from them; a rejected finding
  names its field and returns the text at the cited lines now.
- `audit_review({ root?, findings, notChecked? })`: checks the findings the same way and returns
  the review: each finding with its lines, the diff of each fix, one entry per file, what was not
  checked, the passages of each skill file that no test ties, and a review ID. The agent calls it
  once, at the end, also when there are no findings. It opens the App when the host supports MCP
  Apps; the text result is the same review as Markdown.

In the App, the user accepts or skips each finding, then chooses one of four outcomes:

- **Fix & protect**, the default: apply the fixes and add SkillUnit tests for them.
- **Fix & protect all**: the same, then tie to a test every other passage the code backs, in the
  skill files the user checks. It takes longer.
- **Fix only**: apply the fixes as written.
- **Leave unchanged**: send nothing.

Proceed sends one message to the agent: it checks the findings again with `audit_check`, applies
the accepted replacements, and adds the tests the outcome asks for. The server checks the
citations of each finding, not the text of its fix: Fix only applies that text as written, and
Fix & protect checks it against the code.

After Fix & protect, Fix only or Leave unchanged, the last screen lists the skill files with
passages no test ties, each with a checkbox, and **Protect the rest** sends one more message for
the checked ones. With no finding, the review shows the same list and **Protect all**. For each
passage, the agent writes a unit that builds the text from the code, shows a snippet the
project's type-check compiles, turns an existing test into a unit, or declares a unit with no
test yet; advice and links stay untied. When the host cannot take a message, the App shows it to
copy.

## What it counts

The server splits each skill file into passages: paragraphs, top-level list items, tables and
code blocks. A passage is tied to a test when it sits inside a block of SkillUnit markers
(`<!-- skillunit:start id -->` … `<!-- skillunit:end id -->`), or when SkillUnit built its file
from the tests, which the file's first line says. The server counts on its own, from the files it
reads: no agent and no model.

## What it does not do

- It does not run, import, install in or write to the checkout. It reads files and runs
  `git rev-parse`, `git status` and `git ls-files`, with the repository's fsmonitor hook off.
- It does not audit skill files git ignores: `audit_start` lists them apart, since a fix or a test
  there would not reach a clean clone.
- It keeps nothing between calls: no sessions. The same findings give the same review in any
  server process.
- It reads no credential files (`.env`, keys, `.npmrc` and the like), and no folder but the
  checkout it decides on each call, as above.
- It makes no network or model calls. Your agent's host may send tool results to its own model.
- It does not edit files, write tests or decide what to fix. The agent does, after the user
  chooses.
