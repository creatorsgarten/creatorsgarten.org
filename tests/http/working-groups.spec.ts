import { expect, test } from '@playwright/test'
import { connectAccount, signInAs } from '../helpers.ts'

test('a member creates a group and someone joins with the invite link', async ({
  request,
  playwright,
  baseURL,
}) => {
  await signInAs(request, 'mali')
  const { cookies } = await request.storageState()
  const token = cookies.find(cookie => cookie.name === 'authgarten')!.value
  const name = `stub${Math.random().toString(36).slice(2, 8)}`
  const created = await request.post('/api/backend/workingGroups/create', {
    data: { name },
    headers: { authorization: `Bearer ${token}` },
  })
  expect(created.status()).toBe(200)

  const invitePage = await request.post(`/wg/${name}/invite`, { form: {} })
  const key = (await invitePage.text()).match(/join\?key=([\w-]+)/)![1]

  const nok = await playwright.request.newContext({ baseURL })
  await signInAs(nok, 'nok')
  const joinUrl = `/wg/${name}/join?key=${key}`
  const join = async () => (await nok.post(joinUrl, { form: {} })).text()
  expect(await join()).toContain('You must fulfill all requirements')

  await connectAccount(nok, 'discord', 'nok')
  await connectAccount(nok, 'google', 'nok')
  expect(await join()).toContain('You have successfully joined')
  const members = await nok.get(joinUrl, { maxRedirects: 0 })
  expect(members.headers().location).toBe(`/wg/${name}/members`)
  await nok.dispose()
})
