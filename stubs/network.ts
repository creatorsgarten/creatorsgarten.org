/**
 * Keeps the stubbed site on this machine: `fetch` goes to the stubs, and every
 * other outside connection is refused with an error that says what was called.
 */
import { registerHooks } from 'node:module'
import net from 'node:net'
import type { Handler } from './services.ts'

const localHosts = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::'])

export function isolateNetwork(services: Record<string, Handler>) {
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (localHosts.has(url.hostname.replace(/^\[|\]$/g, ''))) {
      return realFetch(input, init)
    }
    const handler = services[url.origin]
    if (!handler) {
      const message = `[stubs] No stub for ${request.method} ${url.origin}${url.pathname}. Add it in stubs/services.ts.`
      warnOnce(message)
      throw new TypeError(message)
    }
    return handler(request, url)
  }

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        specifier === 'undici' &&
        context.parentURL?.includes('/@urami/core/')
      ) {
        return {
          url: new URL('./undici.ts', import.meta.url).href,
          shortCircuit: true,
        }
      }
      return nextResolve(specifier, context)
    },
  })

  // Libraries that do not use `fetch`, such as Sentry's, end up here.
  const realConnect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
    const [first] = Array.isArray(args[0]) ? args[0] : args
    const host =
      typeof first === 'object' && first !== null
        ? (first.host ?? (first.path ? undefined : 'localhost'))
        : typeof args[1] === 'string'
          ? args[1]
          : undefined
    if (host && !localHosts.has(host)) {
      const message = `[stubs] Refused a connection to ${host}`
      warnOnce(message)
      process.nextTick(() => this.destroy(new Error(message)))
      return this
    }
    return realConnect.apply(this, args as Parameters<typeof realConnect>)
  } as typeof realConnect
}

const warned = new Set<string>()
function warnOnce(message: string) {
  if (warned.has(message)) return
  warned.add(message)
  console.warn(message)
}
