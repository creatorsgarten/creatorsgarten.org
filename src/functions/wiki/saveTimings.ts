export interface Timing {
  name: string
  ms: number
}

/**
 * Reads the lines that the wiki server sends as `perf`, such as
 * `0.001s ~ 0.345s | putFile (took 0.344s)`. Steps can contain other steps.
 */
export function readServerTimings(perf: string[] = []): Timing[] {
  return perf.flatMap(line => {
    const match = line.match(/\| (.*) \(took ([\d.]+)s\)$/)
    if (!match) return []
    // The team check has the GitHub ID of the user in its name.
    const name = match[1].replace(/:member:\d+/, '')
    return [{ name, ms: Number(match[2]) * 1000 }]
  })
}

/** Adds how long a request took, and each step that the wiki server reports. */
export async function timeRequest<T extends { perf?: string[] }>(
  timings: Timing[],
  name: string,
  request: Promise<T>
): Promise<T> {
  const start = performance.now()
  const result = await request
  timings.push({ name, ms: performance.now() - start })
  for (const step of readServerTimings(result.perf)) {
    timings.push({ name: `${name}: ${step.name}`, ms: step.ms })
  }
  return result
}

/** Shows up in the Timing tab of a request in the browser's developer tools. */
export function toServerTimingHeader(timings: Timing[]) {
  return timings
    .map(({ name, ms }, index) => {
      const description = name.replace(/[^\x20-\x7e]|["\\]/g, '')
      return `step${index};desc="${description}";dur=${ms.toFixed(1)}`
    })
    .join(', ')
}

/** When pages were saved, to find the first view after a save. */
const saves = new Map<string, number>()

export function noteSave(pageRef: string, timings: Timing[]) {
  saves.set(pageRef, Date.now())
  log('Wiki page saved', pageRef, timings)
}

/** Called when a page was not in the site's cache. */
export function noteFetch(pageRef: string, ms: number, perf?: string[]) {
  const savedAt = saves.get(pageRef)
  if (savedAt === undefined) return
  saves.delete(pageRef)
  if (Date.now() - savedAt > 60e3) return
  log('Wiki page viewed after save', pageRef, [
    { name: 'total', ms },
    ...readServerTimings(perf),
  ])
}

function log(event: string, pageRef: string, timings: Timing[]) {
  const steps = timings.map(({ name, ms }) => `${name} ${Math.round(ms)}ms`)
  console.log(`[wiki-timings] ${event}: ${pageRef} | ${steps.join(' | ')}`)
}
