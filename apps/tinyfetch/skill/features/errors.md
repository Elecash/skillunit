<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# tinyfetch — errors

What a failed request rejects with, such as an `HttpError` or a `TimeoutError`, and how `isHttpError` tells them apart.

```ts
import { isHttpError, tf } from "tinyfetch";
```

## Rules

### fact: what-a-failed-request-throws

When: a request fails, or the server answers it with a status.

Value: a response with a status from 200 to 299 resolves; any other status rejects with an `HttpError` whose `status` is the status and whose `body` is the body parsed as JSON when it says it is JSON and parses, and its text when it does not; a request that gets no response rejects with the error `fetch` threw, such as a `TypeError`; an `ok` response that says it is JSON and does not parse rejects with the `SyntaxError` of the parse.

### fact: what-a-retried-request-throws

When: a request with `retry` fails on every attempt.

Value: it rejects as a request with no `retry` does, with the error of its last attempt: an `HttpError` with the status and body of the last response, or the error `fetch` threw the last time.

### rule: is-http-error

When: the code catches the error of a request.

Do: test it with `isHttpError(error)`, not `instanceof HttpError`: `isHttpError` is also true for an `HttpError` of another copy of tinyfetch, and it is false for a `TimeoutError`, a `TypeError` of the network, `null`, and an object that is not an `Error`, even one whose `name` is `'HttpError'` and whose `status` is a number.

Right:

```ts
try {
  return await tf.get("https://api.example.com/users/9");
} catch (error) {
  if (isHttpError(error) && error.status === 404) return null;
  throw error;
}
```
