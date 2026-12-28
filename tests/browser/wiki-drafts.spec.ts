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
async function changeAsSomeoneElse(page: Page, pageRef: string) {
  const revision = await readRevision(page.request, pageRef)
  await savePage(page.request, pageRef, 'Changed by someone else', revision)
}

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
  await page.getByRole('button', { name: 'Save changes' }).click()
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

test('Keeps the draft when a save fails because of a newer change', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await signInAs(page.request, 'mali')
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'Original', '')
  await openEditor(page, pageRef)
  await write(page, 'My long edit')
  await changeAsSomeoneElse(page, pageRef)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Unable to save the wiki page')).toBeVisible()

  await openEditor(page, pageRef)
  await expect(banners(page)).toContainText('someone has saved this page')
  await expect(textField(page)).toHaveValue('Changed by someone else')
  await page.getByRole('button', { name: 'Copy draft' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'My long edit'
  )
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
