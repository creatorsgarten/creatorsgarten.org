import { contentsgarten } from '$constants/contentsgarten'
import { purgeFileSystem } from '$functions/fileSystem'
import { backendErrorMessage } from '$functions/getBackend'
import { toServerTimingHeader } from '$functions/wiki/saveTimings'
import type { APIRoute } from 'astro'
import { z } from 'zod'

const inputSchema = z.object({
  pageRef: z.string().min(1),
  content: z.string(),
  oldRevision: z.string().optional(),
})

/**
 * Saves a page for the editor. When the page has changed since `oldRevision`,
 * this answers with the latest version, so that the editor can merge it.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  // Other sites cannot send this content type.
  const isJson = request.headers.get('content-type')?.includes('json')
  const input = inputSchema.safeParse(await request.json().catch(() => null))
  if (!isJson || !input.success) {
    return Response.json({ error: 'Invalid input' }, { status: 400 })
  }
  const { pageRef, content } = input.data
  // The wiki cannot show an empty page.
  if (!content) {
    return Response.json({ error: 'A page cannot be empty' }, { status: 400 })
  }

  const { data, error } = await locals.backend.wiki.savePage.post(input.data)
  // The backend does this after a save, but in development it can be on another
  // server. After a conflict, the page in the cache is an old one.
  // Eden only knows about 422 here.
  const status = Number(error?.status ?? 200)
  if (status === 200 || status === 409) await purgeFileSystem(['wiki', pageRef])
  if (!error) {
    return Response.json(
      { revision: data.revision },
      { headers: { 'Server-Timing': toServerTimingHeader(data.timings) } }
    )
  }

  const message = backendErrorMessage(error, 'Something went wrong')
  if (status !== 409) {
    console.error('Unable to save a wiki page:', status, error.value)
    return Response.json({ error: message }, { status })
  }
  const latest = await contentsgarten()
    .view.query({ pageRef, revalidate: true })
    .catch(error => console.error('Unable to read the latest page:', error))
  return Response.json(
    {
      error: message,
      latest: latest && {
        content: latest.file?.content ?? '',
        revision: latest.file?.revision,
      },
    },
    { status }
  )
}
