import { contentsgarten } from '$constants/contentsgarten'
import { getHash, readFileSystem, writeFileSystem } from '../fileSystem'

import { noteFetch } from './saveTimings'

import type { ContentsgartenOutput } from '$types/ContentsgartenOutput'

type TRPCResponse = ContentsgartenOutput['view']
interface MarkdownResponse<T = Record<string, string>>
  extends Omit<TRPCResponse, 'frontMatter'> {
  frontMatter: T
}

export const getMarkdownFromSlug = async <Frontmatter = Record<string, string>>(
  slug: string
): Promise<MarkdownResponse<Frontmatter>> => {
  const cacheKey = ['wiki', slug]

  try {
    const cachedMarkdownResponse =
      await readFileSystem<MarkdownResponse<Frontmatter>>(cacheKey)

    if (cachedMarkdownResponse !== null) return cachedMarkdownResponse.data
    else throw new Error('cache-miss')
  } catch (e) {
    const start = performance.now()
    const fetchedMarkdownResponse = (await contentsgarten().view.query({
      pageRef: slug,
      withFile: true,
      revalidate: false,
      render: true,
    })) as MarkdownResponse<Frontmatter>
    noteFetch(slug, performance.now() - start, fetchedMarkdownResponse.perf)

    if (fetchedMarkdownResponse.status === 200)
      await writeFileSystem(cacheKey, fetchedMarkdownResponse)

    return fetchedMarkdownResponse
  }
}

export function getContentHash(
  response: Pick<MarkdownResponse, 'content' | 'status' | 'file'>
) {
  return [
    response.status,
    getHash([response.content], 'md5'),
    response.file?.revision || 'no-revision',
  ].join('.')
}
