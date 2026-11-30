/** How long a request waits, in milliseconds, when it sets no `timeout`. */
export const DEFAULT_TIMEOUT = 10_000;

/** The timeout a request ends up with. */
export function resolveTimeout(options = {}) {
  return options.timeout ?? DEFAULT_TIMEOUT;
}
