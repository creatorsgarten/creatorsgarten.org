import { expect, test, type APIRequestContext } from '@playwright/test'
import { newPageRef, readRevision, savePage, signInAs } from '../helpers.ts'

test('visitors see the editor in read-only mode', async ({ request }) => {
  const html = await (await request.get('/wiki/Sandbox/editor')).text()
  expect(html).toContain('read-only mode')
})

test('someone outside the "creators" team cannot save', async ({ request }) => {
  await signInAs(request, 'nok')
  const pageRef = newPageRef()
  const html = await (await request.get(`/wiki/${pageRef}/editor`)).text()
  expect(html).toContain('Joined the &quot;creators&quot; team in GitHub')

  const response = await savePage(request, pageRef, 'Not allowed', '')
  expect(response.status()).toBe(500)
  expect(await response.text()).toContain('"creators" team')
  expect((await request.get(`/wiki/${pageRef}`)).status()).toBe(404)
})

test('a member creates a page, then changes it', async ({ request }) => {
  await signInAs(request, 'mali')
  const pageRef = newPageRef()

  const created = await savePage(request, pageRef, '# First version', '')
  expect(created.status()).toBe(302)
  const timings = created.headers()['server-timing']
  expect(timings).toContain('desc="save: putFile";dur=1500.0')
  expect(timings).toContain('desc="check team"')
  expect(await (await request.get(`/wiki/${pageRef}`)).text()).toContain(
    'First version'
  )

  const revision = await readRevision(request, pageRef)
  const changed = await savePage(request, pageRef, '# Second one', revision)
  expect(changed.status()).toBe(302)
  const html = await (await request.get(`/wiki/${pageRef}`)).text()
  expect(html).toContain('Second one')
  expect(html).not.toContain('First version')
})

test('saving over a newer change fails and gives the text back', async ({
  request,
}) => {
  await signInAs(request, 'mali')
  const pageRef = newPageRef()
  await savePage(request, pageRef, 'Original', '')
  const revision = await readRevision(request, pageRef)
  await request.post(`/__stubs/wiki-commit?pageRef=${pageRef}`, {
    data: 'Changed by someone else',
  })

  const response = await savePage(request, pageRef, 'My long edit', revision)
  expect(response.status()).toBe(500)
  const text = await response.text()
  expect(text).toContain('The page has changed since you read it')
  expect(text).toContain('My long edit')
})

test.describe('saving through the API', () => {
  const save = (request: APIRequestContext, data: object) =>
    request.post('/api/wiki/save', { data })

  test('answers with the new revision', async ({ request }) => {
    await signInAs(request, 'mali')
    const pageRef = newPageRef()
    const created = await save(request, { pageRef, content: 'First' })
    expect(created.status()).toBe(200)
    expect(created.headers()['server-timing']).toContain('desc="save"')
    const { revision } = await created.json()
    expect(revision).toBe(await readRevision(request, pageRef))

    const changed = await save(request, {
      pageRef,
      content: 'Second',
      oldRevision: revision,
    })
    expect(changed.status()).toBe(200)
    const html = await (await request.get(`/wiki/${pageRef}`)).text()
    expect(html).toContain('Second')
  })

  test('answers with the latest version after a conflict', async ({
    request,
  }) => {
    await signInAs(request, 'mali')
    const pageRef = newPageRef()
    const input = { pageRef, content: 'Original' }
    const { revision } = await (await save(request, input)).json()
    await request.post(`/__stubs/wiki-commit?pageRef=${pageRef}`, {
      data: 'Changed on GitHub',
    })

    // Also when they think that the page does not exist yet
    for (const oldRevision of [revision, undefined]) {
      const response = await save(request, { ...input, oldRevision })
      expect(response.status()).toBe(409)
      const { latest } = await response.json()
      expect(latest.content).toBe('Changed on GitHub')
      expect(latest.revision).not.toBe(revision)
      // The site forgets the old version too.
      expect(await readRevision(request, pageRef)).toBe(latest.revision)
    }
  })

  test('refuses an empty page', async ({ request }) => {
    await signInAs(request, 'mali')
    const pageRef = newPageRef()
    const { revision } = await (
      await save(request, { pageRef, content: 'Original' })
    ).json()
    const input = { pageRef, content: '', oldRevision: revision }
    expect((await save(request, input)).status()).toBe(400)
    expect(await readRevision(request, pageRef)).toBe(revision)
  })

  test('refuses other people and other sites', async ({ request }) => {
    const input = { pageRef: newPageRef(), content: 'Not allowed' }
    expect((await save(request, input)).ok()).toBe(false)

    await signInAs(request, 'nok')
    const refused = await save(request, input)
    expect(refused.status()).toBe(403)
    expect((await refused.json()).error).toContain('"creators" team')

    await signInAs(request, 'mali')
    const fromAnotherSite = await request.post('/api/wiki/save', {
      headers: { 'content-type': 'text/plain' },
      data: JSON.stringify(input),
    })
    expect(fromAnotherSite.status()).toBe(400)
    expect((await request.get(`/wiki/${input.pageRef}`)).status()).toBe(404)
  })
})
