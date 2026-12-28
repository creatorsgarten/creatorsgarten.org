import type { Page } from '@playwright/test'
import { newPageRef, savePage, signInAs } from '../helpers.ts'
import { expect, test } from './test.ts'

test('Signs in through the Eventpop page and lands on the dashboard', async ({
  page,
}) => {
  await page.goto('/auth/login?dest=/dashboard')
  await page.getByRole('link', { name: 'Continue as mali' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByText('Mali Stub')).toBeVisible()
})

test('Edits a wiki page in the plain editor and saves it', async ({ page }) => {
  await signInAs(page.request, 'mali')
  const pageRef = newPageRef()
  await page.goto(`/wiki/${pageRef}/editor`)
  await expect(page.getByLabel('Use plain text editor')).toBeChecked()
  await page.locator('textarea[name="content"]').fill('Written in a browser')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('Written in a browser')).toBeVisible()
})

test('Shows that a save is under way, and saves only once', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  const pageRef = newPageRef()
  let saves = 0
  await page.route(`**/wiki/${pageRef}/editor`, async route => {
    if (route.request().method() === 'POST') {
      saves++
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    await route.continue()
  })
  await page.goto(`/wiki/${pageRef}/editor`)
  await expect(page.getByLabel('Use plain text editor')).toBeVisible()
  await page.locator('textarea[name="content"]').fill('Saved only once')
  const button = page.locator('[data-wiki-editor] [type="submit"]')
  await expect(button).toHaveText('Save changes')
  // Playwright waits for a page that is loading, so click and look inside it.
  const whileSaving = await button.evaluate((button: HTMLButtonElement) => {
    button.click()
    const { textContent, disabled } = button
    button.click()
    return { textContent, disabled }
  })
  expect(whileSaving).toEqual({ textContent: 'Saving…', disabled: true })
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('Saved only once')).toBeVisible()
  expect(saves).toBe(1)

  await page.goBack()
  await expect(button).toHaveText('Save changes')
  await expect(button).toBeEnabled()
})

test('Gives the button back when the browser restores the editor', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  await page.goto(`/wiki/${newPageRef()}/editor`)
  const button = page.locator('[data-wiki-editor] [type="submit"]')
  // Playwright turns off the cache that the Back button uses, so stop the form
  // here and send the event that the browser would send.
  await page.evaluate(() =>
    window.addEventListener('submit', event => event.preventDefault())
  )
  await button.click()
  await expect(button).toHaveText('Saving…')
  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true })
    )
  )
  await expect(button).toHaveText('Save changes')
  await expect(button).toBeEnabled()
})

test('Gives the text back when someone else changed the page', async ({
  page,
}) => {
  await signInAs(page.request, 'mali')
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'Original', '')
  await page.goto(`/wiki/${pageRef}/editor`)
  await page.request.post(`/__stubs/wiki-commit?pageRef=${pageRef}`, {
    data: 'Changed by someone else',
  })
  // The options appear once the page's scripts run. They reset the text field.
  await expect(page.getByLabel('Use plain text editor')).toBeVisible()
  await page.locator('textarea[name="content"]').fill('My long edit')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Unable to save the wiki page')).toBeVisible()
  await expect(page.getByText('My long edit')).toBeVisible()
})

test('Edits a wiki page in the rich editor and saves it', async ({ page }) => {
  await signInAs(page.request, 'mali')
  const pageRef = newPageRef()
  await savePage(page.request, pageRef, 'Hello', '')
  await page.goto(`/wiki/${pageRef}/editor`)
  await page.getByLabel('Use plain text editor').uncheck()
  await page.locator('.ProseMirror').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' from the rich editor')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('Hello from the rich editor')).toBeVisible()
})

for (const [kind, prepare] of Object.entries({
  'page that does not exist yet': async () => {},
  'page that has been emptied': async (page: Page, pageRef: string) => {
    await page.request.post(`/__stubs/wiki-commit?pageRef=${pageRef}`)
  },
})) {
  test(`Writes a ${kind} in the rich editor`, async ({ page }) => {
    await signInAs(page.request, 'mali')
    const pageRef = newPageRef()
    await prepare(page, pageRef)
    await page.goto(`/wiki/${pageRef}/editor`)
    await page.getByLabel('Use plain text editor').uncheck()
    await page.locator('.ProseMirror').click({ timeout: 5000 })
    await page.keyboard.type('No longer empty')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
    await expect(page.getByText('No longer empty')).toBeVisible()
  })
}
