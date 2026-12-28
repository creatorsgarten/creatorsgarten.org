# Local Stubs

Run the whole site on your machine with made-up data. You need no credentials, no network access and no database.

```bash
pnpm install
pnpm dev:stubs
```

Then open <http://localhost:5173/__stubs> to sign in. Set `PORT` to use another port with 4 digits.

## How it works

`stubs/dev.ts` starts the real site and the real backend in one process, and answers for every service they call:

| Service | Stand-in | File |
| --- | --- | --- |
| Wiki (`wiki.creatorsgarten.org`) | The real `contentsgarten` engine, on files from `stubs/wiki/` | `stubs/wiki.ts` |
| MongoDB | In-memory server that the real driver connects to | `stubs/mongo.ts` |
| Eventpop, GitHub, Discord and Google sign-in | A page where you pick an account, and their APIs | `stubs/plugin.ts`, `stubs/services.ts` |
| Videos, posters, social posts, inventory | Small fixed answers | `stubs/services.ts` |

- **Nothing leaves the server.** A call to a service without a stub fails with an error that names the service.
- **Your `.env` is not used.** Most of your environment variables are left out too.
- **Changes are kept in memory.** Restart the server to start over.

## People

| Sign in as | What they can do |
| --- | --- |
| `mali` | Edit the wiki. Has a username, a ticket and door access. |
| `nok` | Has GitHub connected, but is not in the `creators` team. |
| `ton` | Signs in for the first time, with nothing connected. |

The site has a made-up GitHub App that tells it who is in the team. Set `STUBS_GITHUB_APP=broken` to see what happens when GitHub refuses it.

Scripts and tests can go straight to `/__stubs/sign-in?as=mali&dest=/dashboard`.

## Try things that are hard to try in production

■ **Someone else edits the page you have open**

Save a change behind the site's back, as a commit on GitHub does:

```bash
curl --data '# Changed by someone else' 'http://localhost:5173/__stubs/wiki-commit?pageRef=Sandbox'
```

If you save your own edit after this, the editor merges both changes. If they are in the same place, nothing is saved.

■ **Use the real wiki content**

```bash
git clone https://github.com/creatorsgarten/wiki ../wiki
STUBS_WIKI_DIR=../wiki/wiki pnpm dev:stubs
```

Saving still only changes memory, not your clone.

## Tests

| Command | What it runs |
| --- | --- |
| `npx playwright test` | Everything, on stubs |
| `npx playwright test --project=http` | `tests/http/`: requests only, needs no browser |
| `npx playwright test --project=http-broken-app` | `tests/http-broken-app/`: the same, for a site whose GitHub App does not work |
| `npx playwright test --project=chromium` | `tests/browser/`: needs `npx playwright install chromium` |
| `pnpm test run` | Unit tests |

## What the stubs do not cover

- **Whether production still answers this way.** The stubs copy what the code expects today. If Eventpop or another service changes, these tests still pass.
- **Garden Zero door QR codes and Apple Wallet passes.** They need a Google service account.
- **Image uploads.** The browser sends them straight to Cloudinary.
- **The production build.** Stubs run on the development server, not on `pnpm build` and `server.mjs`.
- **Images, videos and link previews in your browser.** Pages still point to the real addresses. The browser tests block them.
- **All of MongoDB.** Only the commands and operators the site uses work. Others fail with an error that names them.

## Add a stub

1. Find the message that starts with `[stubs]` or `[mongo stub]` in the server's output.
2. For a web service, add its origin to `stubs/services.ts`. For MongoDB, add the operator to `stubs/mongo.ts` and test it in `stubs/mongo.test.ts`.
3. Return only the fields that the calling code reads.
