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
