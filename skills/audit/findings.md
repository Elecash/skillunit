<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit Audit — findings

The fields of a finding, what `audit_check` checks in each, and what a rejection returns.

## Rules

### fact: finding-fields

When: the agent writes a finding.

Value: A finding has these fields. `id`: a readable slug, such as `default-retries`, unique in the call, up to 64 characters. `kind`: `contradiction` or `needs_runtime`. `severity`: optional impact level for triage, `blocking`, `degraded` or `harmless`. `title`: short text, up to 120 characters. `explanation`: short text, up to 1000 characters: what the skill says and what the code does. `doc`: the skill lines, `path:start-end` or `path:line` from the root, in a skill or instruction file that `audit_start` lists, up to 60 lines. `docQuote`: words that occur in the `doc` lines, up to 500 characters. `source`: the code lines, written as `doc` is; required for a `contradiction`. `sourceQuote`: words that occur in the `source` lines; it goes with `source`. `fix`: optional, for a `contradiction`: `{ replacement }`, the exact text that replaces the `doc` lines, up to 4000 characters.

```json
{
  "id": "default-retries",
  "kind": "contradiction",
  "title": "Default retries",
  "explanation": "The skill says 5; the code sets 3.",
  "doc": "skills/widget/SKILL.md:12",
  "docQuote": "Default retries: 5.",
  "source": "src/index.ts:5",
  "sourceQuote": "DEFAULT_RETRIES = 3",
  "fix": {
    "replacement": "Default retries: 3."
  }
}
```

### fact: quotes

When: the agent quotes the lines it cites in `docQuote` or `sourceQuote`.

Value: A quote matches when it occurs in the cited lines after whitespace is collapsed, so it may run across a line break; a quote that is not there is rejected.

### fact: kinds

When: a claim of the skill can be settled only by running the code.

Value: Send it as `kind: "needs_runtime"`, with `doc` and `docQuote`: it takes no `fix`, and the review lists it apart, where it cannot be accepted. A `contradiction` needs `source` and `sourceQuote`.

### fact: rejections

When: `audit_check` rejects a finding.

Value: Each finding gets its own result, and the others pass or fail on their own. A rejected one names its `field`; for a citation or its quote it returns `current`, the text at the cited lines now, to correct the finding from. A finding whose lines changed since the agent read them is rejected the same way.

### fact: how-many

When: the agent sends findings.

Value: `audit_check` takes 1 to 50 findings. `audit_review` takes up to 50, and `notChecked` up to 50 entries of up to 300 characters.

### fact: overlapping-fixes

When: two findings fix lines of the same file.

Value: `audit_review` renders nothing when the cited lines of two fixes overlap in a file: merge them into one finding. Fixes of lines apart in one file are one entry of the review.
