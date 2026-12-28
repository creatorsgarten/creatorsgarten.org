import { getApiBackend } from '$functions/getBackend'
import type { APIRoute } from 'astro'

export const GET: APIRoute = async Astro => {
  const { data: userInfo } = await getApiBackend(Astro).auth.getUserInfo.get()
  return new Response(JSON.stringify(userInfo), {
    headers: {
      'content-type': 'application/json',
    },
  })
}
