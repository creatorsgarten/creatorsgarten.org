import type { contentsgarten } from '$constants/contentsgarten'
import { purgeFileSystem } from '../fileSystem'
import { noteSave, readServerTimings, type Timing } from './saveTimings'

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
  const start = performance.now()
  const { revision, perf } = await wiki.save.mutate(input)
  const saved = performance.now()
  await purgeFileSystem(['wiki', pageRef])
  const purged = performance.now()

  const timings: Timing[] = [
    { name: 'total', ms: purged - start },
    { name: 'wiki server, with network', ms: saved - start },
    ...readServerTimings(perf).map(({ name, ms }) => ({
      name: `wiki server: ${name}`,
      ms,
    })),
    { name: 'purge site cache', ms: purged - saved },
  ]
  noteSave(pageRef, timings)
  return { revision, timings }
}
