# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Getting Started

Refer to the [README.md](./README.md) for project overview, quick start commands, and links to detailed documentation in the `docs/` folder.

## Architecture-Specific Guidance

**Packlets System**: This codebase uses a modular packlets architecture in `src/packlets/`:
- `backend/` - ONLY this packlet can access MongoDB and secrets. Frontend code MUST NOT import from here.
- All frontend-backend communication MUST go through the Elysia/Eden treaty client via `Astro.locals.backend`
- Cross-packlet dependencies should be minimized

**Security Boundaries**: Never directly access database or secrets from frontend code. Use the `Astro.locals.backend` Eden client exclusively.

**Development Patterns**:
- Check existing patterns and libraries before adding new dependencies
- Follow the packlets architecture - keep features self-contained
- Environment variables are strictly typed via Astro's env schema in `astro.config.mjs`
- Use pnpm (required package manager)

**Backend runs on Elysia 2 beta - do not "fix" its API shape from memory**: `src/packlets/backend/index.ts` uses `elysia@2.0.0-beta.x` and `@elysia/eden` (note the org rename from `@elysiajs/*`). This is a pre-release major version, published after most models' training data, so an unverified review may misdiagnose its API as buggy. Two concrete differences from the well-documented Elysia 0.x/1.x API:
- Route methods take `(path, hook, handler)` - the options/schema object comes *before* the handler, not after (`.get('/x', { query: schema }, ({ query }) => ...)`).
- The error lifecycle hook is `.error(fn)`, not `.onError(fn)`.
Before treating anything about the Elysia API as wrong, check `node_modules/elysia/dist/*.d.ts` (or the installed version in `package.json`) rather than relying on prior knowledge of older Elysia versions.

## Test Your Changes Locally

You can run the whole site without credentials, network access or a database. See [docs/stubs.md](./docs/stubs.md).

```bash
# Run the site on stubs. It stays in the foreground, so start it in the background
PORT=3000 pnpm dev:stubs

# Sign in as someone who can edit the wiki, then use the cookie
curl -L -c jar -b jar 'http://localhost:3000/__stubs/sign-in?as=mali'

# E2E tests that need no browser. Use this if you cannot install one
npx playwright test --project=http

# All E2E tests
npx playwright test
```

- Add a test in `tests/http/` when you change what a page or API answers. Use `tests/browser/` only for what needs JavaScript in the page.
- An error that starts with `[stubs]` or `[mongo stub]` names something the stubs do not cover yet. Add it there, do not work around it.
- `main` only accepts commits that passed `e2e` and `type-safety`. Push to `test/<name>` first to run them, then push the same commit to `main`.

## Key Commands Beyond README

```bash
# Type check entire codebase (recommended before commits)
npx astro check

# Single test runs
npx playwright test --headed  # Run with browser visible
```

## Wiki Editing Instructions for AI Agents

This project uses a sophisticated wiki-driven content management system. For comprehensive wiki documentation, see the [Wiki Guide](./docs/wiki-guide.md).

### Use `contentsgarten.py` to edit the live wiki

This is the best way for an agent. You need no browser and no sign-in, only a one-time approval from the user. See [Editing the wiki with an agent](./docs/wiki-agents.md).

```python
from contentsgarten import wiki  # curl -fO https://creatorsgarten.org/contentsgarten.py

with wiki.page("Events/bkkjs25", summary="Add the venue") as page:
    page.content = page.content.replace("TBA", "One Bangkok")
```

The rest of this section is for editing through the website in a browser.

### Prerequisites for AI Agents
**IMPORTANT**: Before attempting any wiki edits, you MUST:
1. **Ask the user to log in** with an account that has editing permissions
2. **Verify permissions** by checking if editor pages show edit controls (not read-only mode)  
3. **Refuse to edit** if user lacks proper permissions - tell them they must log in as the right user

The wiki editor pages will display the specific requirements and provide login links if permissions are insufficient.

### Quick Reference for AI Agents
- **Environment URLs**: `http://localhost:5173/` (dev) or `https://creatorsgarten.org/` (production)
- **Editor URL pattern**: `/wiki/[PageName]/editor`
- **Common editors**: `/wiki/WebsiteConfig/editor`, `/wiki/Events/[name]/editor`, `/wiki/People/[username]/editor`
- **Template browsing**: `/wiki/Template`

For detailed information about file structure, available templates, and content creation workflows, refer to the [Wiki Guide](./docs/wiki-guide.md).

### Wiki Editing Best Practices for AI Agents

**YAML Front Matter Schema**:
- **CRITICAL**: Read `src/functions/parseFrontMatter.ts` to understand the exact YAML schema requirements
- Key points from schema:
  - `eventpopId` is nested under `event:` section and should be a number (will be coerced)
  - `hosts` is nested under `event:` section as an array of strings
  - `date` must be ISO format (YYYY-MM-DD) and quoted in YAML
  - All event properties are nested under the `event:` key

**Browser Editing Efficiency**:
- Use `browser_type` tool to replace entire content rather than complex text selection
- When browser navigation fails, restart browser with `browser_close` then `browser_navigate`

**Wiki Templates and Examples**:
- Browse `/wiki/Template` to see available templates and their usage patterns
- Examine existing event pages (e.g., `/wiki/Events/bkkjs23/editor`) to understand structure and template usage
- Common templates include EventpopButton, EventBox, Person, Event - see actual pages for correct syntax and parameters