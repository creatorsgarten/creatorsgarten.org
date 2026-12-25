/** The wiki, as agents see it. */
import { contentsgarten } from '$constants/contentsgarten'
import { parseFrontMatter } from '$functions/parseFrontMatter'
import { timeRequest, type Timing } from '$functions/wiki/saveTimings'
import { saveWikiPage } from '$functions/wiki/saveWikiPage'
import type { AuthenticatedUser } from '$types/AuthenticatedUser'
import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'
import { ApiError } from '../apiError'
import { mintIdToken } from '../auth/mintIdToken'
import { getEditAccess, type EditAccess } from '../wiki/getEditAccess'
import { changedMeanwhile, toWikiApiError } from '../wiki/toWikiApiError'
import { authenticateAgent } from './keys'

// Same as in Contentsgarten
const pageRefRegex = /^[A-Z0-9][A-Za-z0-9_/-]*$/

const pageRefSchema = z
  .string()
  .regex(
    pageRefRegex,
    'A page name starts with a capital letter or a digit, and has only letters, digits, and _/-'
  )

export const getPageSchema = z.object({ pageRef: pageRefSchema })

export const searchSchema = z.object({
  prefix: z.string().optional(),
  match: z
    .record(
      z.string(),
      z.union([z.string(), z.array(z.string()), z.literal(true)])
    )
    .optional(),
})

export const savePageSchema = z.object({
  pageRef: pageRefSchema,
  content: z.string(),
  /** The revision that the change is based on. Leave it out for a new page. */
  oldRevision: z.string().optional(),
  summary: z
    .string()
    .trim()
    .min(1, 'Say what you changed')
    .max(200)
    .regex(/^[^\r\n]*$/, 'Must be a single line'),
})

export async function getPage(pageRef: string) {
  const page = await contentsgarten().view.query({ pageRef, revalidate: true })
  return {
    pageRef,
    exists: page.file?.revision !== undefined,
    revision: page.file?.revision ?? null,
    /** The page as it is stored */
    content: page.file?.content ?? '',
    /** The Markdown that is left after Liquid has run */
    rendered: page.content,
    /** 200, 301 for a redirect, 404, or 500 if the page cannot be rendered */
    status: page.status,
  }
}

export async function searchPages(query: z.infer<typeof searchSchema>) {
  const { results } = await contentsgarten().search.query(query)
  return results.map(({ pageRef, frontMatter, lastModified }) => ({
    pageRef,
    frontMatter,
    lastModified,
  }))
}

/**
 * Tells whether an agent could save, without saving. It also tells who checks
 * the team, because that is not visible otherwise.
 */
export async function getEditPermission(key: string | undefined) {
  const { user } = await authenticateAgent(key)
  const timings: Timing[] = []
  const access = await getEditAccess(user, timings)
  const checkedBy = access.granted === 'ask-wiki' ? 'wiki' : 'site'
  if (access.granted === false) {
    return { granted: false, reason: access.reason, checkedBy, timings }
  }
  const wiki = contentsgarten(await getWikiToken(user, access))
  const start = performance.now()
  const { granted, reason } = await wiki.getEditPermission.query({
    pageRef: 'MainPage',
  })
  timings.push({ name: 'ask wiki', ms: performance.now() - start })
  // Says why the site could not check the team, such as an answer from GitHub.
  const problem = access.granted === 'ask-wiki' ? access.problem : undefined
  return { granted, reason, checkedBy, problem, timings }
}

/** The wiki trusts tokens from this site. The agent never gets to see them. */
const getWikiToken = async (
  user: AuthenticatedUser,
  access: Exclude<EditAccess, { granted: false }>
) =>
  access.granted === true
    ? access.token
    : (
        await mintIdToken(
          user,
          'https://wiki.creatorsgarten.org',
          undefined,
          []
        )
      ).idToken

export async function savePage(
  key: string | undefined,
  input: z.infer<typeof savePageSchema>
) {
  const { coAuthor, user } = await authenticateAgent(key)
  if (!user.connections.github) {
    throw new ApiError({
      code: 'FORBIDDEN',
      message: `${user.name} has no GitHub account connected to the site`,
    })
  }

  const timings: Timing[] = []
  const access = await getEditAccess(user, timings)
  if (access.granted === false) {
    throw new ApiError({ code: 'FORBIDDEN', message: access.reason })
  }

  const wiki = contentsgarten(await getWikiToken(user, access))
  const { pageRef } = input

  const reading = readLinksBefore(input, timings, access.granted === 'ask-wiki')
  // A failed save must not leave this behind as an unhandled error.
  reading.catch(() => {})
  if (access.granted === 'ask-wiki') await reading

  const saved = await saveWikiPage(wiki, {
    pageRef,
    newContent: input.content,
    oldRevision: input.oldRevision,
    summary: input.summary,
    coAuthor,
  }).catch(error => {
    throw toWikiApiError(error)
  })
  timings.push(...saved.timings)

  // The page is saved. From here on, nothing may make this look like a failure.
  const warnings = await getWarnings(
    pageRef,
    await reading.catch(() => new Set<string>()),
    timings
  ).catch(error => {
    console.error('Unable to check the saved page:', error)
    return ['The page is saved, but checking it for mistakes failed.']
  })
  return {
    revision: saved.revision ?? null,
    warnings,
    /** How long the steps took, in milliseconds. `a: b` is a part of `a`. */
    timings,
  }
}

/**
 * Finds what the page links to before the save. It does not have to be done
 * first: GitHub refuses a save that is based on an older version.
 */
async function readLinksBefore(
  { pageRef, oldRevision }: z.infer<typeof savePageSchema>,
  timings: Timing[],
  askGitHub: boolean
) {
  const { file, rendered } = await timeRequest(
    timings,
    'read',
    contentsgarten().view.query({
      pageRef,
      revalidate: askGitHub,
      render: true,
    })
  )
  if (file?.revision === oldRevision) return findPageLinks(rendered?.html)
  if (askGitHub) throw changedMeanwhile()
  return new Set<string>()
}

/** Finds likely mistakes. They never stop a save, because undoing is easy. */
async function getWarnings(
  pageRef: string,
  linksBefore: Set<string>,
  timings: Timing[]
) {
  const page = await timeRequest(
    timings,
    'first view',
    contentsgarten().view.query({ pageRef, render: true })
  )
  if (page.status === 500) {
    // The content is the error in a code block. Leave out the stack trace.
    const reason = page.content.match(/```\n(.*)/)?.[1] ?? page.content
    return [`The page cannot be shown now: ${reason}`]
  }
  if (page.status !== 200) return []

  const warnings: string[] = []
  const frontMatter = parseFrontMatter(page.frontMatter)
  if (!frontMatter.success) {
    warnings.push(
      fromZodError(frontMatter.error, { prefix: 'Front matter' }).message
    )
  }

  const newLinks = [...findPageLinks(page.rendered?.html)].filter(
    link => !linksBefore.has(link) && !link.startsWith('Special/')
  )
  const linked = newLinks.filter(link => pageRefRegex.test(link))
  const found = new Set(
    linked.length > 0
      ? (await contentsgarten().search.query({ pageRef: linked })).results.map(
          result => result.pageRef
        )
      : []
  )
  for (const link of newLinks) {
    if (!found.has(link)) {
      warnings.push(`Links to ${link}, which does not exist yet`)
    }
  }
  return warnings
}

const findPageLinks = (html = '') =>
  new Set([...html.matchAll(/href="\/wiki\/([^"?#]+)/g)].map(match => match[1]))
