/**
 * Stands in for `undici` in `@urami/core`, which fetches remote images with its
 * own client to refuse private addresses. This sends them to the stubs instead.
 */
export class Agent {}

export const fetch = (input: URL, init?: RequestInit) =>
  globalThis.fetch(input, { redirect: init?.redirect })
