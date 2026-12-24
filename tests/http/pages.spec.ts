import { expect, test } from '@playwright/test'

const pages: Record<string, string> = {
  '/': 'Where ideas come to life',
  '/events': 'events hosted to date',
  '/event/stubconf1': 'Stub Hall',
  '/people': 'Our Teams',
  '/videos': 'Hello, stubs',
  '/videos/stubconf1/hello-stubs': 'Welcome to the talk about stubs',
  '/feed/stubconf1': 'Stub Conf 1 is open for registration',
  '/wiki': 'Made-up content for local development',
  '/wiki/Special/AllPages': 'Events/stubconf1',
  '/inventory/STUB1': 'Stub microphone',
}

for (const [path, text] of Object.entries(pages)) {
  test(`${path} shows its content`, async ({ request }) => {
    const response = await request.get(path)
    expect(response.status()).toBe(200)
    expect(await response.text()).toContain(text)
  })
}

test('the list of events leaves out unlisted events', async ({ request }) => {
  const html = await (await request.get('/events')).text()
  expect(html).toContain('/event/stubconf1')
  expect(html).not.toContain('stubsecret')
})

test('event posters are resized on the server', async ({ request }) => {
  const html = await (await request.get('/events')).text()
  const src = html.match(/src="(\/_urami\?[^"]*stubconf1[^"]*)"/)![1]
  const image = await request.get(src.replaceAll('&amp;', '&'))
  expect(image.status()).toBe(200)
  expect(image.headers()['content-type']).toMatch(/^image\//)
})

test('a wiki page renders templates and front matter', async ({ request }) => {
  const html = await (await request.get('/event/stubconf1')).text()
  expect(html).toContain('on 2025-01-18')
  expect(html).not.toContain('{%')
})

test('a missing wiki page answers 404 and offers to create it', async ({
  request,
}) => {
  const response = await request.get('/wiki/Nonexistent')
  expect(response.status()).toBe(404)
  expect(await response.text()).toContain('/wiki/Nonexistent/editor')
})

test('the wiki page of the webring leads to the webring', async ({
  request,
}) => {
  const response = await request.get('/wiki/Ring', { maxRedirects: 0 })
  expect(response.headers().location).toBe('/ring')
})

test('a wiki page with a redirect leads to its target', async ({ request }) => {
  const response = await request.get('/wiki/OldSandbox', { maxRedirects: 0 })
  expect(response.status()).toBe(301)
  expect(response.headers().location).toBe('/wiki/Sandbox')
})
