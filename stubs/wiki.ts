/**
 * The wiki API, served by the real `contentsgarten` engine on in-memory
 * storage. Templates, search, permissions and saving run the same code as
 * wiki.creatorsgarten.org. Only GitHub and MongoDB behind it are replaced.
 */
import { Contentsgarten, handleContentsgartenRestRequest } from 'contentsgarten'
import jwt from 'jsonwebtoken'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gitHubAccounts, type GitHubAccount } from './people.ts'

type Config = ConstructorParameters<typeof Contentsgarten>[0]
type PageDatabase = Config['pageDatabase']
type PageData = Awaited<ReturnType<PageDatabase['save']>>
type PageDatabaseQuery = Parameters<PageDatabase['queryPages']>[0]

interface StoredFile {
  content: Buffer
  lastModified: string
  authors: number[]
}

interface Commit {
  path: string
  message: string
  /** GitHub login of the person who saved */
  user?: string
  coAuthor?: string
  /** Whether the wiki went by an edit token, and did not check the team. */
  editToken?: boolean
}

/**
 * The live wiki adds the summary and the co-author of a save to the commit, and
 * answers with timings, but the version of `contentsgarten` on npm does not do
 * so yet. Until we install one that does (see `PUT /page`), do the same here.
 */
const sentDetails = new AsyncLocalStorage<{
  summary?: string
  coAuthor?: string
  editToken?: boolean
}>()

const samplePerf = [
  'start: 2026-01-01T00:00:00.000Z',
  '0.000s ~ 0.200s | authorize (took 0.200s)',
  '0.000s ~ 0.200s | cache(team:creatorsgarten/creators:member:1, ttl=300000) (MISS) (took 0.200s)',
  '0.200s ~ 1.700s | putFile (took 1.500s)',
  '1.700s | finish (total 1.700s))',
]

export async function createWikiStub(options: {
  /** Folder with the initial `<PageRef>.md` files. It is never written to. */
  contentDir: string
  baseUrl: string
  /** Verifies the site's own tokens, in PEM format. */
  publicKey: string
}) {
  const files = readContent(options.contentDir)
  const commits: Commit[] = []
  const wiki = new Contentsgarten({
    storage: createStorage(files, commits),
    pageDatabase: createPageDatabase(),
    pageFilePrefix: 'wiki/',
    pageFileExtension: '.md',
    auth: {
      async getAuthState(authToken) {
        if (!authToken) {
          return { authenticated: false, reason: 'No credential provided' }
        }
        // Same rule as the live wiki: a token from this site, from someone who
        // has connected their GitHub account.
        const claims = jwt.verify(authToken, options.publicKey, {
          algorithms: ['RS256'],
        }) as jwt.JwtPayload
        const id = claims.connections?.github?.id
        if (!id) {
          return {
            authenticated: false,
            reason: 'The current user did not log in with GitHub',
          }
        }
        return {
          authenticated: true,
          user: { id, name: claims.name, uid: String(claims.uid) },
          claims,
        }
      },
    },
    teamResolver: {
      checkMembership: async (_ctx, userId, team) =>
        team === 'creatorsgarten/creators' &&
        Boolean(findAccount(userId)?.isCreator),
    },
    authorizer: async ({ gitHub, user, claims }) => {
      // Same rule as the live wiki: a token that is only for the wiki, and says
      // that this person may edit. The team check is for the older tokens.
      const { iss, aud, scope } = claims as jwt.JwtPayload
      if (
        iss === 'https://creatorsgarten.org' &&
        aud === 'https://wiki.creatorsgarten.org' &&
        scope === 'wiki:edit'
      ) {
        const details = sentDetails.getStore()
        if (details) details.editToken = true
        return { granted: true }
      }
      return (await gitHub.isUserInTeam(user, 'creatorsgarten', 'creators'))
        ? { granted: true }
        : {
            granted: false,
            reason:
              'You should be in the "creators" team to edit the wiki. To join, submit a PR to https://github.com/creatorsgarten/configuration/blob/main/index.ts',
          }
    },
  })
  const { pathname } = new URL(options.baseUrl)
  const handleRequest = handleContentsgartenRestRequest(wiki, pathname)
  const handle = async (request: Request) => {
    if (request.method !== 'PUT') return handleRequest(request)
    const { summary, coAuthor } = await request.clone().json()
    const details = { summary, coAuthor }
    const response = await sentDetails.run(details, () =>
      handleRequest(request)
    )
    if (!response.ok) return response
    return Response.json({ perf: samplePerf, ...(await response.json()) })
  }

  // Search reads the page database, which the engine fills when it loads a page.
  for (const filePath of files.keys()) {
    const pageRef = filePath.slice('wiki/'.length, -'.md'.length)
    const query = new URLSearchParams({ pageRef, revalidate: 'true' })
    await handle(new Request(`${options.baseUrl}/page?${query}`))
  }

  return {
    handle,
    /** What has been saved through the wiki, oldest first. */
    commits,
    /** Changes a page the way a commit on GitHub does, behind the site's back. */
    commit(pageRef: string, content: string) {
      files.set(`wiki/${pageRef}.md`, {
        content: Buffer.from(content),
        lastModified: new Date().toISOString(),
        authors: [gitHubAccounts.spare.id],
      })
    },
  }
}

const findAccount = (id: number) =>
  Object.values<GitHubAccount>(gitHubAccounts).find(
    account => account.id === id
  )

const findLogins = (ids: number[]) =>
  ids.flatMap(id => findAccount(id)?.login ?? [])

function readContent(contentDir: string) {
  const files = new Map<string, StoredFile>()
  for (const file of fs.readdirSync(contentDir, {
    recursive: true,
    encoding: 'utf8',
  })) {
    if (!file.endsWith('.md')) continue
    files.set(`wiki/${file.split(path.sep).join('/')}`, {
      content: fs.readFileSync(path.join(contentDir, file)),
      lastModified: '2026-01-01T00:00:00.000Z',
      authors: [gitHubAccounts.mali.id],
    })
  }
  return files
}

/** The revision is the Git blob hash, as in GitHub's contents API. */
function getRevision(content: Buffer) {
  return createHash('sha1')
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest('hex')
}

function createStorage(
  files: Map<string, StoredFile>,
  commits: Commit[]
): Config['storage'] {
  return {
    async getFile(_ctx, filePath) {
      const file = files.get(filePath)
      if (!file) return undefined
      return {
        content: file.content,
        revision: getRevision(file.content),
        lastModified: file.lastModified,
        lastModifiedBy: findLogins(file.authors.slice(-1)),
      }
    },
    async putFile(_ctx, filePath, { content, revision, userId, message }) {
      // GitHub refuses a write that is not based on the latest revision.
      const existing = files.get(filePath)
      if (existing && !revision) {
        throw gitHubError(422, `Invalid request. "sha" wasn't supplied.`)
      }
      if (
        revision &&
        (!existing || getRevision(existing.content) !== revision)
      ) {
        throw gitHubError(409, `${filePath} does not match ${revision}`)
      }
      const file: StoredFile = {
        content,
        lastModified: new Date().toISOString(),
        authors: [...(existing?.authors ?? []), ...(userId ? [userId] : [])],
      }
      files.set(filePath, file)
      const { summary, coAuthor, editToken } = sentDetails.getStore() ?? {}
      commits.push({
        path: filePath,
        message:
          summary && !message.includes(summary)
            ? `${message}: ${summary}`
            : message,
        user: findLogins(userId ? [userId] : [])[0],
        coAuthor,
        editToken,
      })
      return {
        revision: getRevision(content),
        lastModified: file.lastModified,
        lastModifiedBy: findLogins(file.authors.slice(-1)),
      }
    },
    async listFiles() {
      return [...files.keys()]
    },
    async listContributors(_ctx, filePath) {
      const logins = findLogins(files.get(filePath)?.authors ?? [])
      return {
        contributors: [...new Set(logins)].map(login => ({
          login,
          avatarUrl: '/images/garten.jpg',
          contributions: logins.filter(l => l === login).length,
        })),
      }
    },
  }
}

function gitHubError(status: number, message: string) {
  return Object.assign(new Error(message), { status })
}

function createPageDatabase(): PageDatabase {
  const pages = new Map<string, PageData>()
  const existing = () =>
    [...pages]
      .filter(([, page]) => page.data !== null)
      .sort(([, a], [, b]) => Number(b.lastModified) - Number(a.lastModified))
  return {
    async getCached(pageRef) {
      return pages.get(pageRef) ?? null
    },
    async save(pageRef, page) {
      pages.set(pageRef, page)
      return page
    },
    async getRecentlyChangedPages() {
      return existing()
        .slice(0, 50)
        .map(([pageRef, page]) => ({
          pageRef,
          lastModified: page.lastModified!,
        }))
    },
    async queryPages(query) {
      const results = existing()
        .filter(([pageRef, page]) => matchesQuery(pageRef, page, query))
        .map(([pageRef, page]) => ({
          pageRef,
          lastModified: page.lastModified,
          frontMatter: page.aux.frontmatter,
        }))
      return { count: results.length, results }
    },
    async checkTypo(normalized) {
      return existing()
        .filter(([, page]) => page.aux.normalized === normalized)
        .map(([pageRef]) => pageRef)
        .slice(0, 10)
    },
  }
}

function matchesQuery(
  pageRef: string,
  page: PageData,
  query: PageDatabaseQuery
) {
  if (query.prefix && !pageRef.startsWith(query.prefix)) return false
  if (query.pageRef && ![query.pageRef].flat().includes(pageRef)) return false
  const keyValues = new Set(page.aux.keyValues)
  return Object.entries(query.match ?? {}).every(([key, value]) =>
    value === true
      ? keyValues.has(`${key}:*`)
      : [value].flat().some(v => keyValues.has(`${key}=${v}`))
  )
}
