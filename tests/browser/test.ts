import { test as base } from '@playwright/test'

export { expect } from '@playwright/test'

/** Keeps the browser on this machine too: no images, videos or analytics. */
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route(
      url => !['localhost', '127.0.0.1'].includes(url.hostname),
      route => route.abort()
    )
    await use(context)
  },
})
