<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# tinyfetch — retry

Which failed requests `retry` sends again, how often, and how long `retryDelay` waits in between.

```ts
import { tf } from "tinyfetch";
```

## Rules

### fact: retry-count

When: a request sets `retry`, or sets none.

Value: `retry` is how many more attempts tinyfetch makes, at most, after a first one that fails with an error it retries, as `what-is-retried` lists; it stops at the first attempt that succeeds. It is 0 by default, so a request that does not set it gets 0 more attempts after such a failure.

### fact: retry-delay

When: a request with `retry` fails and is sent again.

Value: before the first new attempt tinyfetch waits `retryDelay`, 300 ms by default, and before each next one 2x the wait before it.

```ts
const users = tf.get("https://api.example.com/users", {
  retry: 3,
  retryDelay: 1_000,
});
```

### fact: what-is-retried

When: a request with `retry` fails.

Value: a network error and a status of 500 or above with any body are retried; a status under 500, a timeout, an abort and an `ok` response that says it is JSON and does not parse never are.

### fact: retry-any-method

When: the code passes `retry` to a request.

Value: `retry` sends a request again whatever its method, `get`, `head`, `post`, `put`, `patch` and `delete` alike: tinyfetch does not check whether a method is safe to repeat.

### rule: retry-idempotent-only

When: the code adds `retry` to a request.

Do: pass `retry` only to GET, HEAD, PUT and DELETE, which a server can receive twice with the same result; leave it off POST and PATCH, where a repeated request can create or change something twice. A request that leaves it off has `retry: 0`, its default.

Even when: the network drops now and then, or the API answers with a status of 500 or above now and then: by `retry-any-method`, only the code keeps a POST from being sent twice.
