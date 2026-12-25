/** The wiki, as agents see it. */
import { contentsgarten } from '$constants/contentsgarten'
import { parseFrontMatter } from '$functions/parseFrontMatter'
import { timeRequest, type Timing } from '$functions/wiki/saveTimings'
import { saveWikiPage } from '$functions/wiki/saveWikiPage'
import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'
import { getEditAccess, getEditToken } from '../wiki/getEditAccess'
import { toWikiApiError } from '../wiki/toWikiApiError'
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

/** Tells whether an agent could save, without saving. */
export async function getEditPermission(key: string | undefined) {
  const { user } = await authenticateAgent(key)
  const timings: Timing[] = []
  const access = await getEditAccess(user, timings)
  if (!access.granted) return { ...access, timings }

  // The wiki has the last word.
  const start = performance.now()
  const { granted, reason } = await contentsgarten(
    access.token
  ).getEditPermission.query({ pageRef: 'MainPage' })
  timings.push({ name: 'ask wiki', ms: performance.now() - start })
  return { granted, reason, timings }
}

export async function savePage(
  key: string | undefined,
  input: z.infer<typeof savePageSchema>
) {
  const { coAuthor, user } = await authenticateAgent(key)
  const timings: Timing[] = []
  // The agent never gets to see this token.
  const wiki = contentsgarten(await getEditToken(user, timings))
  const { pageRef } = input
  const reading = readLinksBefore(input, timings)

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
  const warnings = await getWarnings(pageRef, await reading, timings).catch(
    error => {
      console.error('Unable to check the saved page:', error)
      return ['The page is saved, but checking it for mistakes failed.']
    }
  )
  return {
    revision: saved.revision ?? null,
    warnings,
    /** How long the steps took, in milliseconds. `a: b` is a part of `a`. */
    timings,
  }
}

/**
 * Finds what the page links to before the save, for the warnings. This does not
 * check the version. GitHub refuses a save that is based on an older one.
 */
async function readLinksBefore(
  { pageRef, oldRevision }: z.infer<typeof savePageSchema>,
  timings: Timing[]
) {
  const before = await timeRequest(
    timings,
    'read',
    contentsgarten().view.query({ pageRef, render: true })
  ).catch(() => null)
  return before?.file?.revision === oldRevision
    ? findPageLinks(before?.rendered?.html)
    : new Set<string>()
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
