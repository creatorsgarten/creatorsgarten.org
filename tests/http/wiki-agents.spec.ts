import { expect, test, type APIRequestContext } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { newPageRef, signInAs } from '../helpers.ts'

const coAuthor = 'Test agent <agent@example.com>'

/** Each test is an agent on its own machine, running the real Python file. */
class Agent {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-agent-'))
  private url: string

  constructor(url: string) {
    this.url = url
  }

  private run(args: string[]) {
    const result = spawnSync('python3', args, {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        PYTHONPATH: path.resolve('public'),
        PYTHONDONTWRITEBYTECODE: '1',
        CONTENTSGARTEN_URL: this.url,
        CONTENTSGARTEN_HOME: this.home,
        CONTENTSGARTEN_CO_AUTHOR: coAuthor,
      },
    })
    return { ok: result.status === 0, output: result.stdout + result.stderr }
  }

  script(code: string) {
    return this.run(['-c', `from contentsgarten import *\n${code}`])
  }

  cli(...args: string[]) {
    return this.run(['public/contentsgarten.py', ...args])
  }

  edit(pageRef: string, change: string, summary = 'Try something') {
    return this.script(
      `with wiki.page("${pageRef}", summary="${summary}") as page:\n    ${change}`
    )
  }

  /** Asks for access, and returns the link that a person would open. */
  requestAccess() {
    const { output } = this.cli('pair')
    const link = output.match(/Open (\S+)/)?.[1]
    if (!link) throw new Error(`No link in: ${output}`)
    return link
  }

  async pair(request: APIRequestContext) {
    await signInAs(request, 'mali')
    const response = await approve(request, this.requestAccess())
    expect(await response.text()).toContain('Approved.')
  }
}

async function approve(request: APIRequestContext, link: string) {
  const html = await (await request.get(link)).text()
  const signature = html.match(/name="signature" value="([^"]*)"/)?.[1]
  return request.post(link, { form: { signature: signature ?? '' } })
}

const undoCommand = (output: string) =>
  output.match(/undo ([0-9a-f]{8})/)?.[1] ?? ''

const history = async (request: APIRequestContext, pageRef: string) =>
  (await request.get(`/__stubs/wiki-history?pageRef=${pageRef}`)).json()

const commitAsSomeoneElse = (
  request: APIRequestContext,
  pageRef: string,
  data: string
) => request.post(`/__stubs/wiki-commit?pageRef=${pageRef}`, { data })

let agent: Agent
test.beforeEach(({ baseURL }) => {
  agent = new Agent(baseURL!)
})
test.afterEach(() => fs.rmSync(agent.home, { recursive: true }))

test('an agent pairs, creates a page, changes it, and undoes that', async ({
  request,
}) => {
  const pageRef = newPageRef()
  const create = () =>
    agent.edit(pageRef, 'page.content = "# Lunch\\n\\nTBA\\n"', 'Plan lunch')

  // Without approval, the script stops and shows the link and the code.
  const refused = create()
  expect(refused.ok).toBe(false)
  const link = refused.output.match(/Open (\S+)/)![1]
  const code = new URL(link).searchParams.get('code')!
  expect(refused.output).toContain(`shows the code ${code}`)
  expect(await history(request, pageRef)).toEqual([])
  expect(create().output).toContain(link) // the same request, not a new one

  await signInAs(request, 'mali')
  const html = await (await request.get(link)).text()
  expect(html).toContain('Test agent &lt;agent@example.com&gt;')
  expect(html).toContain(code)
  await approve(request, link)

  // The same script now goes through, and the site shows it at once.
  expect(create().output).toContain(`Created ${pageRef}: Plan lunch`)
  const url = `/wiki/${pageRef}`
  expect(await (await request.get(url)).text()).toContain('TBA')

  const changed = agent.edit(
    pageRef,
    'page.content = page.content.replace("TBA", "Noodles")',
    'Add the menu'
  )
  expect(changed.output).toContain('-TBA\n+Noodles')
  expect(await (await request.get(url)).text()).toContain('Noodles')

  const undone = agent.cli('undo', undoCommand(changed.output))
  expect(undone.output).toContain('-Noodles\n+TBA')
  expect(await (await request.get(url)).text()).toContain('TBA')
  expect(await history(request, pageRef)).toMatchObject(
    ['Plan lunch', 'Add the menu', 'Undo: Add the menu'].map(summary => ({
      path: `wiki/${pageRef}.md`,
      message: `Update page ${pageRef}: ${summary}`,
      user: 'stub-mali',
      coAuthor,
    }))
  )
  expect(agent.cli('undo').output).toContain('Add the menu')
})

test('nothing is saved after an exception, or without a change', async ({
  request,
}) => {
  await agent.pair(request)
  const pageRef = newPageRef()

  const failed = agent.edit(pageRef, 'page.content = "Half done"; 1 / 0')
  expect(failed.ok).toBe(false)
  expect(failed.output).toContain('ZeroDivisionError')

  const unchanged = agent.edit(pageRef, 'pass')
  expect(unchanged.ok).toBe(true)
  expect(unchanged.output).toContain('nothing is saved')

  expect(await history(request, pageRef)).toEqual([])
})

test('a change by someone else is not overwritten', async ({ request }) => {
  await agent.pair(request)
  const pageRef = newPageRef()
  const saved = agent.edit(pageRef, 'page.content = "One"')
  const commit = (text: string) =>
    `import urllib.request; urllib.request.urlopen(wiki.url + "/__stubs/wiki-commit?pageRef=${pageRef}", b"${text}")`

  const late = agent.edit(
    pageRef,
    `page.content = "Two"; ${commit('Someone else')}`
  )
  expect(late.ok).toBe(false)
  expect(late.output).toContain('Conflict')
  expect(late.output).toContain('Run your script again')

  const undo = agent.cli('undo', undoCommand(saved.output))
  expect(undo.ok).toBe(false)
  expect(undo.output).toContain('has changed since that edit')
  expect(agent.script(`print(wiki.read("${pageRef}").content)`).output).toBe(
    'Someone else\n'
  )
})

test('a new page is not created over one that appeared meanwhile', async ({
  request,
}) => {
  await agent.pair(request)
  const pageRef = newPageRef()
  const late = agent.edit(
    pageRef,
    `page.content = "Mine"; import urllib.request; urllib.request.urlopen(wiki.url + "/__stubs/wiki-commit?pageRef=${pageRef}", b"Theirs")`
  )
  expect(late.output).toContain('Conflict')
  expect(await history(request, pageRef)).toEqual([])
})

test('line endings stay as they are', async ({ request }) => {
  await agent.pair(request)
  const pageRef = newPageRef()
  await commitAsSomeoneElse(request, pageRef, 'One\r\nTwo\r\nThree\r\n')

  const saved = agent.edit(
    pageRef,
    'page.content = page.content.replace("One\\nTwo", "1\\n2")'
  )
  expect(saved.output).toContain('-One\n-Two\n+1\n+2')
  const { content } = await (
    await request.get(`/api/backend/wikiAgents/getPage?pageRef=${pageRef}`)
  ).json()
  expect(content).toBe('1\r\n2\r\nThree\r\n')
})

test('a save says how long it took, step by step on request', async ({
  request,
}) => {
  await agent.pair(request)
  const pageRef = newPageRef()
  const short = agent.edit(pageRef, 'page.content = "One"')
  expect(short.output).toMatch(/Took \d+\.\d s/)
  expect(short.output).not.toContain('putFile')

  const { output } = agent.script(`
import os
os.environ["CONTENTSGARTEN_TIMINGS"] = "1"
with wiki.page("${pageRef}", summary="Try something") as page:
    page.content = "Two"`)
  expect(output).toMatch(/\d ms  read\n/)
  if (test.info().project.name === 'http') {
    expect(output).toMatch(/\d ms  check team\n/)
  } else {
    expect(output).not.toContain('check team')
  }
  expect(output).toContain('1500 ms  save: putFile')
  expect(output).toMatch(/\d ms  first view: /)
  expect(output).not.toContain('member')
})

test('likely mistakes give warnings, but are saved', async ({ request }) => {
  await agent.pair(request)
  const pageRef = newPageRef()
  const linked = agent.edit(
    pageRef,
    'page.content = "---\\nevent: { name: Party, date: tomorrow }\\n---\\n[[MainPage]] [[NoSuchPage]]"'
  )
  expect(linked.output).toContain('※ Links to NoSuchPage')
  expect(linked.output).not.toContain('Links to MainPage')
  expect(linked.output).toContain('YYYY-MM-DD')

  // Only new broken links are worth a warning.
  const again = agent.edit(pageRef, 'page.content += "\\nMore"')
  expect(again.output).not.toContain('NoSuchPage, which')

  const broken = agent.edit(pageRef, 'page.content = "{% if %}"')
  expect(broken.output).toContain(
    '※ The page cannot be shown now: invalid value expression'
  )
  expect(broken.output).not.toContain('    at ')
  expect(agent.cli('undo', undoCommand(broken.output)).ok).toBe(true)
  expect((await request.get(`/wiki/${pageRef}`)).status()).toBe(200)
})

test('reading, rendering and searching need no approval', async () => {
  const { output } = agent.script(`
page = wiki.read("Events/stubconf1")
print("render 'EventBox'" in page.content, "render 'EventBox'" in page.rendered)
print("Schedule" in page.rendered, page.rendered.startswith("---"))
print(wiki.read("NoSuchPage"))
for hit in wiki.search(prefix="Events", match={"event.name": "Stub Conf 1"}):
    print(hit.ref, hit.front_matter["event"]["location"])
`)
  expect(output).toBe(
    [
      'True False',
      'True False',
      '<Page NoSuchPage (does not exist)>',
      'Events/stubconf1 Stub Hall',
      '',
    ].join('\n')
  )
})

test('cancelling stops the agent at once', async ({ request }) => {
  await agent.pair(request)
  const pageRef = newPageRef()
  expect(agent.edit(pageRef, 'page.content = "One"').ok).toBe(true)

  const html = await (await request.get('/dashboard/agents')).text()
  const { key } = Object.values<{ key: string }>(
    JSON.parse(fs.readFileSync(path.join(agent.home, 'keys.json'), 'utf8'))
  )[0]
  expect(html).toContain('Test agent &lt;agent@example.com&gt;')
  expect(html).not.toContain(key)
  const { createHash } = await import('node:crypto')
  const id = createHash('sha256').update(key).digest('hex')

  const save = () =>
    request.post('/api/backend/wikiAgents/savePage', {
      headers: { authorization: `Bearer ${key}` },
      data: { pageRef: newPageRef(), content: 'Hi', summary: 'Say hi' },
    })
  expect((await save()).status()).toBe(200)

  // Someone else cannot cancel it, even if they know its ID.
  await signInAs(request, 'nok')
  await request.post('/dashboard/agents', { form: { id } })
  expect((await save()).status()).toBe(200)

  await signInAs(request, 'mali')
  await request.post('/dashboard/agents', { form: { id } })
  expect((await save()).status()).toBe(401)
  expect(agent.edit(pageRef, 'page.content = "Two"').output).toContain(
    'needs your approval'
  )
})

test('an agent can check its permission without saving', async ({
  request,
}) => {
  const url = '/api/backend/wikiAgents/getEditPermission'
  expect((await request.get(url)).status()).toBe(401)
  await agent.pair(request)
  const { key } = Object.values<{ key: string }>(
    JSON.parse(fs.readFileSync(path.join(agent.home, 'keys.json'), 'utf8'))
  )[0]
  const response = await request.get(url, {
    headers: { authorization: `Bearer ${key}` },
  })
  expect(await response.json()).toMatchObject({
    granted: true,
    checkedBy: test.info().project.name === 'http' ? 'site' : 'wiki',
  })
})

test('a key works for nothing but the wiki', async ({ request }) => {
  await agent.pair(request)
  const { key } = Object.values<{ key: string }>(
    JSON.parse(fs.readFileSync(path.join(agent.home, 'keys.json'), 'utf8'))
  )[0]
  const headers = { authorization: `Bearer ${key}` }
  const user = await request.get('/api/backend/auth/getAuthenticatedUser', {
    headers,
  })
  expect(await user.json()).toBeNull()
  const agents = await request.get('/api/backend/wikiAgents/listAgents', {
    headers,
  })
  expect(agents.status()).toBe(401)
})

test.describe('approving', () => {
  test('needs someone who is signed in', async ({ request }) => {
    const response = await request.get(agent.requestAccess(), {
      maxRedirects: 0,
    })
    expect(response.headers().location).toMatch(/^\/auth\/login/)
  })

  test('works once per code', async ({ request }) => {
    await signInAs(request, 'mali')
    const link = agent.requestAccess()
    await approve(request, link)
    expect(await (await approve(request, link)).text()).toContain(
      'expired or was already used'
    )
  })

  test('needs the form that was made for this person and code', async ({
    request,
  }) => {
    const link = agent.requestAccess()
    await signInAs(request, 'nok')
    const html = await (await request.get(link)).text()
    const signature = html.match(/name="signature" value="([^"]*)"/)![1]

    await signInAs(request, 'mali')
    for (const wrong of [signature, '']) {
      const response = await request.post(link, { form: { signature: wrong } })
      expect(await response.text()).toContain('out of date')
    }
  })

  test('does not work with a token that is meant for another site', async ({
    request,
  }) => {
    await signInAs(request, 'mali')
    const code = new URL(agent.requestAccess()).searchParams.get('code')!
    const cookies = (await request.storageState()).cookies
    const session = cookies.find(c => c.name === 'authgarten')!.value
    const { idToken } = await (
      await request.post('/api/backend/auth/mintIdToken', {
        headers: { authorization: `Bearer ${session}` },
        data: { audience: 'https://other.example.com', scopes: [] },
      })
    ).json()
    const response = await request.get(
      `/api/backend/wikiAgents/getRequest?code=${code}`,
      { headers: { authorization: `Bearer ${idToken}` } }
    )
    expect(response.status()).toBe(401)
  })

  test('does not give the agent more than the person has', async ({
    request,
  }) => {
    await signInAs(request, 'nok')
    await approve(request, agent.requestAccess())
    const pageRef = newPageRef()
    const refused = agent.edit(pageRef, 'page.content = "Hi"')
    expect(refused.ok).toBe(false)
    expect(refused.output).toContain('"creators" team')
    expect(await history(request, pageRef)).toEqual([])
  })
})

test('an agent has to say who it is, without posing as a GitHub user', () => {
  const nobody = agent.cli('pair', '--co-author', 'Test agent')
  expect(nobody.output).toContain(
    'coAuthor: The co-author must look like: Claude <noreply@'
  )
  for (const forged of [
    'X <1+someone@users.noreply.github.com>',
    'X <x@example.com>\nCo-authored-by: Y <y@example.com>',
    'X <x@example.com> <y@example.com>',
  ]) {
    expect(agent.cli('pair', '--co-author', forged).ok).toBe(false)
  }

  // A new name needs a new request, because the person approves the name too.
  const first = agent.requestAccess()
  expect(agent.requestAccess()).toBe(first)
  const renamed = agent.cli('pair', '--co-author', 'Other <other@example.com>')
  expect(renamed.output).toContain('Other <other@example.com> needs')
  expect(renamed.output).not.toContain(first)
})

test('a summary cannot add lines to a commit', async ({ request }) => {
  const saved = await request.post('/api/backend/wikiAgents/savePage', {
    data: { pageRef: newPageRef(), content: '', summary: 'A\nB' },
  })
  expect(saved.status()).toBe(400)
  expect(await saved.json()).toEqual({
    error: 'summary: Must be a single line',
  })

  expect(agent.script('wiki.read("lunch")').output).toContain(
    'pageRef: A page name starts with a capital letter'
  )
})
