---
name: tinylib
description: Use when setting or reading a timeout in tinylib.
---

<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# tinylib

How long a tinylib request waits before it gives up.

```js
import { DEFAULT_TIMEOUT, resolveTimeout } from 'tinylib';
```

## Rules

### fact: default-timeout

When: a request sets no `timeout`.

Value: the request waits 10 seconds.

### rule: own-timeout

When: a request needs another limit.

Do: pass `timeout` in milliseconds; it replaces the default for that request only.

Right:

```js
const timeout = resolveTimeout({ timeout: 500 });
```
