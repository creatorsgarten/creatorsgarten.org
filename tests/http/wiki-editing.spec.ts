import { expect, test } from '@playwright/test'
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

test('a save tells the next visit which draft it can forget', async ({
  request,
}) => {
  await signInAs(request, 'mali')
  const pageRef = newPageRef()
  const save = (content: string, draft: string, revision = '') =>
    request.post(`/wiki/${pageRef}/editor`, {
      form: { pageRef, content, revision, draft },
      maxRedirects: 0,
    })
  const openEditor = async (pageRef: string) =>
    (await request.get(`/wiki/${pageRef}/editor`)).text()

  expect((await save('Saved', 'draft-one')).status()).toBe(302)
  expect(await openEditor(pageRef)).toContain('draft-one')
  expect(await openEditor(newPageRef())).not.toContain('draft-one')

  // The page exists now, so a save without a revision fails.
  expect((await save('Refused', 'draft-two')).status()).toBe(500)
  expect(await openEditor(pageRef)).not.toContain('draft-two')
})
