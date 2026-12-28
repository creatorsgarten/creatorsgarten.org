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
  await page.route('**/api/wiki/save', async route => {
    saves++
    await new Promise(resolve => setTimeout(resolve, 1000))
    await route.continue()
  })
  await page.goto(`/wiki/${pageRef}/editor`)
  await expect(page.getByLabel('Use plain text editor')).toBeVisible()
  await page.locator('textarea[name="content"]').fill('Saved only once')
  const button = page.locator('[data-wiki-editor] [type="submit"]')
  await expect(button).toHaveText('Save changes')
  await button.evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(button).toHaveText('Saving…')
  await expect(button).toBeDisabled()
  await expect(page).toHaveURL(new RegExp(`/wiki/${pageRef}$`))
  await expect(page.getByText('Saved only once')).toBeVisible()
  expect(saves).toBe(1)

  // The Back button gives the editor with the new version.
  await page.goBack()
  await expect(button).toHaveText('Save changes')
  await expect(button).toBeEnabled()
  await expect(page.locator('textarea[name="content"]')).toHaveValue(
    'Saved only once'
  )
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
