import { expect, test } from '@playwright/test'
import { newPageRef, savePage, signInAs } from '../helpers.ts'

const reason = 'The site cannot check who may edit the wiki right now'

test('the editor says why it is locked', async ({ request }) => {
  await signInAs(request, 'mali')
  for (const url of ['/wiki/Sandbox/editor', '/dashboard/profile']) {
    expect(await (await request.get(url)).text(), url).toContain(reason)
  }
})

test('a save fails, says why, and gives the text back', async ({ request }) => {
  await signInAs(request, 'mali')
  const pageRef = newPageRef()
  const response = await savePage(request, pageRef, 'My long edit', '')
  expect(response.status()).toBe(500)
  const text = await response.text()
  expect(text).toContain(reason)
  expect(text).toContain('My long edit')
  expect((await request.get(`/wiki/${pageRef}`)).status()).toBe(404)
})

test('reading and searching still work', async ({ request }) => {
  expect((await request.get('/wiki/Sandbox')).status()).toBe(200)
  expect(await (await request.get('/events')).text()).toContain('Stub Conf 1')
})
