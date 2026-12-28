import type { Page } from '@playwright/test'
import { newPageRef, readRevision, savePage, signInAs } from '../helpers.ts'
import { expect, test } from './test.ts'

const textField = (page: Page) => page.locator('textarea[name="content"]')
const banners = (page: Page) => page.locator('[data-wiki-draft]')

/** Opens the editor, and waits until its scripts run. */
async function openEditor(page: Page, pageRef: string) {
  await page.goto(`/wiki/${pageRef}/editor`)
  await expect(page.getByLabel('Use plain text editor')).toBeVisible()
}

/** Replaces the text like a person does. Browsers only warn after that. */
async function write(page: Page, text: string) {
  await textField(page).click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type(text)
}

/** Answers "Leave site?" with yes or no, and counts how often it came up. */
function answerWarnings(page: Page, leave: boolean) {
  const warnings = { count: 0 }
  page.on('dialog', async dialog => {
    if (dialog.type() === 'beforeunload') warnings.count++
    await (leave ? dialog.accept() : dialog.dismiss())
  })
  return warnings
}

/** Saves the page in another window. */
async function changeAsSomeoneElse(
  page: Page,
  pageRef: string,
  text = 'Changed by someone else'
) {
  const revision = await readRevision(page.request, pageRef)
  await savePage(page.request, pageRef, text, revision)
}

const save = (page: Page) =>
  page.getByRole('button', { name: 'Save changes' }).click()

const readClipboard = (page: Page) =>
  page.evaluate(() => navigator.clipboard.readText())

test('Warns before leaving, then offers the draft until it is saved', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  const warnings = answerWarnings(page, true)
  const pageRef = newPageRef()
  await openEditor(page, pageRef)
  await write(page, 'My long edit')
  await page.reload()
  expect(warnings.count).toBe(1)
  await expect(banners(page)).toHaveCount(1)
  await expect(textField(page)).toHaveValue('')

  // Leaving without a decision must not lose the draft.
  await page.reload()
  expect(warnings.count).toBe(1)
  await expect(banners(page)).toHaveCount(1)

  await page.getByRole('button', { name: 'Restore' }).click()
  await expect(textField(page)).toHaveValue('My long edit')
  await expect(banners(page)).toHaveCount(0)
  await save(page)
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('My long edit')).toBeVisible()
  expect(warnings.count).toBe(1)

  // The draft was saved, so a later change by someone else is no conflict.
  await changeAsSomeoneElse(page, pageRef)
  await openEditor(page, pageRef)
  await expect(textField(page)).toHaveValue('Changed by someone else')
  await expect(banners(page)).toHaveCount(0)
})

test('Keeps the old draft when someone types without a decision', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  answerWarnings(page, true)
  await openEditor(page, newPageRef())
  await write(page, 'First draft')
  await page.reload()
  await expect(banners(page)).toHaveCount(1)
  await write(page, 'Second draft')
  await page.reload()
  await expect(banners(page)).toHaveCount(2)

  // The newest is on top. Restoring one keeps the other, and what was typed.
  await write(page, 'Third draft')
  await banners(page).nth(1).getByRole('button', { name: 'Restore' }).click()
  await expect(textField(page)).toHaveValue('First draft')
  await expect(banners(page)).toHaveCount(2)
  await banners(page).first().getByRole('button', { name: 'Restore' }).click()
  await expect(textField(page)).toHaveValue('Third draft')

  for (const count of [1, 0]) {
    await banners(page).first().getByRole('button', { name: 'Discard' }).click()
    await expect(banners(page)).toHaveCount(count)
  }
  await page.reload()
  await expect(banners(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Restore' }).click()
  await expect(textField(page)).toHaveValue('Third draft')
})

test('Saves nothing after a change in the same place, and keeps the text', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signInAs(page.request, 'mali')
  answerWarnings(page, true)
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'Original', '')
  await openEditor(page, pageRef)
  await write(page, 'My long edit')
  await changeAsSomeoneElse(page, pageRef)
  await save(page)
  const notice = page.getByRole('alert')
  await expect(notice).toContainText('Nothing was saved')
  await expect(textField(page)).toHaveValue('My long edit')
  await notice.getByRole('button', { name: 'Copy my text' }).click()
  await expect(notice.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await readClipboard(page)).toBe('My long edit')

  // The new version comes with the draft, which can only be copied.
  await notice.getByRole('button', { name: 'Open the new version' }).click()
  await expect(textField(page)).toHaveValue('Changed by someone else')
  await expect(banners(page)).toContainText('changed the same part')
  await expect(page.getByRole('button', { name: 'Restore' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Copy draft' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await readClipboard(page)).toBe('My long edit')
})

test('Adds the changes to those of someone else, and saves both', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  const warnings = answerWarnings(page, true)
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'First\n\nMiddle\n\nLast', '')
  await openEditor(page, pageRef)
  await textField(page).fill('First, by me\n\nMiddle\n\nLast')
  // As a commit on GitHub, which the site does not know about yet
  await page.request.post(`/__stubs/wiki-commit?pageRef=${pageRef}`, {
    data: 'First\n\nMiddle\n\nLast, by someone else',
  })
  await save(page)
  await expect(page.getByRole('status')).toContainText('both changes')
  await expect(textField(page)).toHaveValue(
    'First, by me\n\nMiddle\n\nLast, by someone else'
  )

  // The next save starts from the version with both changes.
  await textField(page).fill('First\n\nMiddle\n\nLast, by someone else')
  await save(page)
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('Last, by someone else')).toBeVisible()
  await expect(page.getByText('First, by me')).toHaveCount(0)
  await openEditor(page, pageRef)
  await expect(banners(page)).toHaveCount(0)
  expect(warnings.count).toBe(0)
})

test('Adds a draft to a version that someone else has saved since then', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  answerWarnings(page, true)
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'First\n\nMiddle\n\nLast', '')
  await openEditor(page, pageRef)
  await write(page, 'My first\n\nMiddle\n\nLast')
  await page.reload()
  await expect(banners(page)).toHaveCount(1)
  await changeAsSomeoneElse(page, pageRef, 'First\n\nMiddle\n\nTheir last')
  await page.reload()
  await expect(banners(page)).toContainText('adds your changes')
  await page.getByRole('button', { name: 'Restore' }).click()
  await expect(textField(page)).toHaveValue('My first\n\nMiddle\n\nTheir last')
  await save(page)
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('Their last')).toBeVisible()
})

test('Keeps the text when the site does not answer', async ({ page }) => {
  await signInAs(page.request, 'mali')
  const pageRef = newPageRef()
  await openEditor(page, pageRef)
  await textField(page).fill('My long edit')
  // The save works, but the answer gets lost.
  await page.route('**/api/wiki/save', async route => {
    await route.fetch()
    await route.abort()
  })
  await save(page)
  await expect(page.getByRole('alert')).toContainText('did not answer')
  await expect(textField(page)).toHaveValue('My long edit')

  await page.unroute('**/api/wiki/save')
  await save(page)
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('My long edit')).toBeVisible()
})

test('Warns before a link on the site leaves the editor', async ({ page }) => {
  await signInAs(page.request, 'mali')
  const warnings = answerWarnings(page, false)
  await openEditor(page, newPageRef())
  await write(page, 'My long edit')
  // Astro's router handles this link, without loading a new page.
  await page.locator('a[href="/events"]:visible').first().click()
  await expect.poll(() => warnings.count).toBe(1)
  await expect(page).toHaveURL(/\/editor$/)
  await expect(textField(page)).toHaveValue('My long edit')
})

test('Keeps a draft from the rich editor', async ({ page }) => {
  await signInAs(page.request, 'mali')
  answerWarnings(page, true)
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'Hello', '')
  await openEditor(page, pageRef)
  await page.getByLabel('Use plain text editor').uncheck()
  await page.locator('.ProseMirror').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' from the rich editor')
  await page.reload()
  await page.getByRole('button', { name: 'Restore' }).click()
  await expect(textField(page)).toHaveValue('Hello from the rich editor')
})
