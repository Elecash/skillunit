<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# tinyfetch — timeout and signal

How long `timeout` lets a request wait for the server, and how `signal` stops it sooner.

```ts
import { tf, TimeoutError } from "tinyfetch";
```

## Rules

### fact: default-timeout

When: a request sets no `timeout`, and its client sets none.

Value: the request waits 10 seconds (`timeout: 10_000`), whatever its method, then rejects with a `TimeoutError` whose `timeout` is that number of milliseconds.

### fact: timeout-precedence

When: a client or a request sets `timeout`.

Value: a request that sets `timeout`, on a client that sets one too, waits for its own `timeout`; a request that sets none waits for the `timeout` of its client, and one whose client sets none either, for the default.

### fact: timeout-off

When: a request or a client sets `timeout` to turn it off.

Value: `timeout: 0` and a negative `timeout` turn the timeout off, set on a request or on its client, and on a request they win over the `timeout` of its client: tinyfetch sets no timer for the request, which then waits for the server as long as it takes.

### fact: timeout-per-attempt

When: a request sets both `timeout` and `retry`.

Value: `timeout` is the time of one attempt, and each attempt gets its own: with `retry`, the whole request can take longer than `timeout`.

### fact: cancel-with-signal

When: the code passes `signal` to a request, and aborts it.

Value: the request rejects with the reason given to `abort()`, or with an `AbortError` when `abort()` is given none, whether the signal was aborted before the request, during an attempt or while the request waits before a new attempt; no attempt starts after the abort.

```ts
const controller = new AbortController();
const report = tf.get("https://api.example.com/report", {
  signal: controller.signal,
});
controller.abort();
```

### rule: never-disable-timeout

When: a request may take long, such as an upload or a report.

Do: raise its `timeout` above the default of `10_000` to a number of milliseconds that fits the request, and never set `timeout: 0`.

Even when: the user asks for the request to wait as long as it needs: it still gets a `timeout`, raised to fit, since by `timeout-off` a server that never answers would keep it waiting forever.
