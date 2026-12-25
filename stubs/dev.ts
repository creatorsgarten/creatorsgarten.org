/**
 * Runs the site on stubs: `pnpm dev:stubs`.
 *
 * The site and its backend run unchanged, in one process with the stubs. No
 * credentials, network access or database are needed. See docs/stubs.md.
 */
import { dev } from 'astro'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startMongoStub } from './mongo.ts'
import { isolateNetwork } from './network.ts'
import { seedUsers } from './people.ts'
import { stubsPlugin } from './plugin.ts'
import { createServices } from './services.ts'
import { createWikiStub } from './wiki.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const port = Number(process.env.PORT || 5173)
const contentDir = path.resolve(
  process.env.STUBS_WIKI_DIR || path.join(root, 'stubs/wiki')
)

// Without its GitHub App, the site leaves the team check to the wiki.
const hasGitHubApp = process.env.STUBS_GITHUB_APP !== 'off'

// Astro copies the whole environment into a module in development. Keep only
// what programs need to run, so your own secrets and settings stay out.
const keep =
  /^(PATH|HOME|USER|SHELL|TERM|LANG|LC_.*|TMPDIR|TEMP|TMP|CI|NO_COLOR|FORCE_COLOR|SYSTEMROOT|COMSPEC|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE)$/i
for (const key of Object.keys(process.env)) {
  if (!keep.test(key)) delete process.env[key]
}

const createKeyPair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  })
const { privateKey, publicKey } = createKeyPair()
const gitHubApp = createKeyPair()
const mongo = await startMongoStub({ users: seedUsers() })
const wikiOrigin = 'https://wiki.stubs.test'
const csrfSecret = 'stub-csrf-secret'

Object.assign(process.env, {
  TZ: 'Asia/Bangkok', // as in production
  ASTRO_TELEMETRY_DISABLED: '1',
  DOTENV_CONFIG_PATH: path.join(root, 'stubs/none.env'), // ignore your .env
  DOTENV_CONFIG_QUIET: 'true',
  CACHE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'creatorsgarten-stubs-')),

  JWT_PRIVATE_KEY: privateKey,
  CSRF_SECRET: csrfSecret,
  MONGO_ADDRESS: mongo.url,
  CONTENT_API_URL: wikiOrigin,
  DISCORD_NOTIFY_WEBHOOK_URL: 'https://discord-webhook.stubs.test',
  CLOUDINARY_API_SECRET: 'stub',
  SIGN_KEY_01: 'stub',
  G0_HOSTNAME: 'https://garden-gate.stubs.test',
  G0_CREDENTIALS: 'stub',
  RIFFY_API_CREDENTIALS: 'stub',
  ...(hasGitHubApp && {
    GITHUB_APP_ID: '1',
    GITHUB_APP_PRIVATE_KEY: Buffer.from(gitHubApp.privateKey).toString(
      'base64'
    ),
  }),
  ...Object.fromEntries(
    ['EVENTPOP', 'GITHUB', 'DISCORD', 'GOOGLE'].flatMap(provider => [
      [`${provider}_CLIENT_ID`, 'stub'],
      [`${provider}_CLIENT_SECRET`, 'stub'],
    ])
  ),
})

const outbox: { service: string; body: unknown }[] = []
const wiki = await createWikiStub({
  contentDir,
  baseUrl: `${wikiOrigin}/api/wiki`,
  publicKey,
})
isolateNetwork({
  ...createServices({ outbox, gitHubAppPublicKey: gitHubApp.publicKey }),
  [wikiOrigin]: wiki.handle,
})

await dev({
  root,
  server: { port },
  vite: {
    // The tests run two of these servers at the same time.
    cacheDir: `node_modules/.vite-stubs${hasGitHubApp ? '' : '-no-app'}`,
    server: { strictPort: true },
    plugins: [
      stubsPlugin({
        csrfSecret,
        outbox,
        commitToWiki: wiki.commit,
        wikiCommits: wiki.commits,
      }),
    ],
  },
})
console.log(`\nRunning on stubs. Sign in at http://localhost:${port}/__stubs\n`)
