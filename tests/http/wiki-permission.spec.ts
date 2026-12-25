import { expect, test } from '@playwright/test'
import { newPageRef, signInAs } from '../helpers.ts'

test('the profile form saves the page', async ({ request }) => {
  await signInAs(request, 'mali')
  await request.post('/__stubs/wiki-commit?pageRef=People/mali', {
    data: '---\nperson:\n  name: Mali Stub\n---\n\nHello\n',
  })
  const html = await (await request.get('/dashboard/profile')).text()
  expect(html).toContain('Save Profile')

  const intro = `Hello ${Math.random()}`
  const saved = await request.post('/dashboard/profile/update', {
    form: { intro },
    maxRedirects: 0,
  })
  expect(saved.headers().location).toContain('success=profile-updated')
  const page = await request.get(
    '/api/backend/wikiAgents/getPage?pageRef=People/mali'
  )
  expect((await page.json()).content).toContain(intro)
})

test('the editor tells what is missing', async ({ request }) => {
  const editor = async () =>
    (await request.get(`/wiki/${newPageRef()}/editor`)).text()
  expect(await editor()).toMatch(/You('|&#39;)re not logged in/)
  await signInAs(request, 'nok')
  expect(await editor()).toMatch(/You should be in the ("|&quot;)creators/)
  await signInAs(request, 'mali')
  expect(await editor()).not.toContain('read-only mode')
})

test('someone outside the team gets no further than the site', async ({
  request,
}) => {
  await signInAs(request, 'nok')
  const { cookies } = await request.storageState()
  const login = cookies.find(cookie => cookie.name === 'authgarten')!.value
  const response = await request.post('/api/backend/wiki/savePage', {
    headers: { authorization: `Bearer ${login}` },
    data: { pageRef: newPageRef(), content: 'Hi' },
  })
  expect(response.status()).toBe(403)
  const body = await response.json()
  // The wiki would have said "You are not allowed to edit this page".
  expect(body.error).toMatch(/^You should be in the "creators" team/)
})
