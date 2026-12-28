import type { contentsgarten } from '$constants/contentsgarten'
import { purgeFileSystem } from '../fileSystem'
import { noteSave, timeRequest, type Timing } from './saveTimings'

type Wiki = ReturnType<typeof contentsgarten>

/**
 * Saves a page and logs how long each step took. The log has the name of the
 * page, but not who saved it.
 */
export async function saveWikiPage(
  wiki: Wiki,
  input: Parameters<Wiki['save']['mutate']>[0]
) {
  const { pageRef } = input
  const timings: Timing[] = []
  const { revision } = await timeRequest(
    timings,
    'save',
    wiki.save.mutate(input)
  )
  const start = performance.now()
  await purgeFileSystem(['wiki', pageRef])
  timings.push({ name: 'clear site cache', ms: performance.now() - start })

  noteSave(pageRef, timings)
  return { revision, timings }
}
