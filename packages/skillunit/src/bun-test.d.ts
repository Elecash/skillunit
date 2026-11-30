/** The part of Bun's test module that `bun.ts` imports. Bun has it built in, so no package has its types here. */
declare module 'bun:test' {
  export const it: (name: string, fn: () => unknown, timeout?: number) => unknown;
}
