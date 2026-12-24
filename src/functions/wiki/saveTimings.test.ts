import { expect, test } from 'vitest'
import { readServerTimings, toServerTimingHeader } from './saveTimings'

test('reads the steps, without the person', () => {
  const timings = readServerTimings([
    'start: 2026-01-01T00:00:00.000Z',
    '0.001s ~ 0.201s | authorize (took 0.200s)',
    '0.001s ~ 0.201s | cache(team:creatorsgarten/creators:member:42, ttl=300000) (MISS) (took 0.200s)',
    '0.201s ~ 1.701s | putFile (took 1.500s)',
    '1.702s | finish (total 1.702s))',
  ])
  expect(timings).toEqual([
    { name: 'authorize', ms: 200 },
    {
      name: 'cache(team:creatorsgarten/creators, ttl=300000) (MISS)',
      ms: 200,
    },
    { name: 'putFile', ms: 1500 },
  ])
  expect(toServerTimingHeader(timings.slice(2))).toBe(
    'step0;desc="putFile";dur=1500.0'
  )
})

test('works with a wiki server that sends no timings', () => {
  expect(readServerTimings(undefined)).toEqual([])
})
