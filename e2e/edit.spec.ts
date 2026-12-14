import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACK, card, load, starterFiles } from './helpers';

const errorCount = (page: Page) => page.locator('.issue-toggle .count.error');

/** Opens the profiles of step 3 of the sign-up journey and selects the profile it runs. */
async function openReadProfile(page: Page) {
  await load(page, starterFiles('LocalAccounts'));
  await card(page, 'policy:B2C_1A_signup_signin').dblclick();
  await card(page, 'journey:SignUpOrSignIn').dblclick();
  await card(page, 'step:journey:SignUpOrSignIn#3').dblclick();
  // The camera may still be moving to the new view; click until the profile is the one selected.
  await expect(async () => {
    await card(page, 'technicalProfile:AAD-UserReadUsingObjectId').click();
    await expect(page.locator('.details-title')).toHaveText('AAD-UserReadUsingObjectId', { timeout: 1000 });
  }).toPass();
  await expect(page.getByTestId('edit-section')).toBeVisible();
}

test('a breaking rename turns the path red, the guide proposes a checked fix, and Apply repairs it', async ({ page }) => {
  await openReadProfile(page);
  await expect(errorCount(page)).toHaveText('0');

  await page.getByTestId('rename-input').fill('AAD-ReadUser');
  await page.getByTestId('rename-refs').uncheck();
  await page.getByTestId('rename').click();

  // The guide opens beside the broken step, which turns red with its missing target.
  const guide = page.getByTestId('guide');
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('Rename technical profile AAD-UserReadUsingObjectId to AAD-ReadUser broke');
  await expect(guide).toContainText('Technical profile "AAD-UserReadUsingObjectId" is not defined');
  await expect(guide).toContainText('SignUpOrSignIn');
  await expect(card(page, 'step:journey:SignUpOrSignIn#3')).toHaveAttribute('data-impact', /broken|path/);
  await expect(card(page, 'missing:technicalProfile:AAD-UserReadUsingObjectId')).toHaveAttribute('data-impact', 'broken');
  await expect(errorCount(page)).not.toHaveText('0');

  // The fix was re-validated before it is offered, and its diff is shown.
  await expect(guide.getByTestId('recheck')).toContainText('→ 0');
  await expect(guide.getByTestId('diff')).toContainText('AAD-ReadUser');
  await page.screenshot({ path: 'test-results/guide.png' });
  await guide.getByTestId('apply-fix').click();

  await expect(guide).toBeHidden();
  await expect(page.getByTestId('notice')).toContainText('fixed');
  await expect(errorCount(page)).toHaveText('0');
  await expect(page.getByTestId('download').locator('.count')).toHaveText('1');

  // Undo and redo, from the keyboard and the buttons.
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('Control+z');
  await expect(errorCount(page)).not.toHaveText('0');
  await page.getByTestId('undo').click();
  await expect(errorCount(page)).toHaveText('0');
  await expect(page.getByTestId('download')).toBeDisabled();
  await page.getByTestId('redo').click();
  await expect(errorCount(page)).not.toHaveText('0');
  await page.keyboard.press('Control+y');
  await expect(errorCount(page)).toHaveText('0');
});

test('before a delete, the dialog lists everything that depends on the item', async ({ page }) => {
  await openReadProfile(page);
  await page.getByTestId('delete').click();
  const dialog = page.getByTestId('delete-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('dependents-count')).toContainText('items refer to it');
  await expect(dialog.getByTestId('dependents')).toContainText('Claims exchange · SignUpOrSignIn · AADUserReadWithObjectId');
  await expect(dialog).toContainText('Affected journeys');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  // Delete a step: the steps after it are renumbered, so no gap is left.
  await page.getByRole('navigation', { name: 'Zoom levels' }).getByRole('button', { name: /SignUpOrSignIn/ }).click();
  await expect(async () => {
    await card(page, 'step:journey:SignUpOrSignIn#3').click();
    await expect(page.locator('.details-title')).toContainText('Step 3', { timeout: 1000 });
  }).toPass();
  await page.getByTestId('delete').click();
  await page.getByTestId('confirm-delete').click();
  await expect(page.getByTestId('card').filter({ hasText: /^Step/ })).toHaveCount(3);
  await expect(card(page, 'step:journey:SignUpOrSignIn#4')).toHaveCount(0);
  await expect(page.locator('.issue-toggle .count.error')).toHaveText('0');
});

test('the XML of an item can be edited, checked and applied; the download changes only that line', async ({ page }) => {
  await openReadProfile(page);
  await page.getByTestId('edit-xml').click();
  const dialog = page.getByTestId('xml-dialog');
  const editor = dialog.getByTestId('monaco');
  await expect(editor.locator('.view-lines')).toContainText('AAD-UserReadUsingObjectId', { timeout: 15_000 });

  const path = join(PACK, 'LocalAccounts', 'TrustFrameworkBase.xml');
  const original = readFileSync(path, 'utf8');
  const open = '<TechnicalProfile Id="AAD-UserReadUsingObjectId">';

  // Type at the end of the first line: the opening tag.
  await editor.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.insertText('<!-- reviewed -->');
  await dialog.getByTestId('xml-check').click();
  await expect(dialog.getByTestId('xml-preview')).toContainText('Errors 0 → 0');
  await expect(dialog.getByTestId('diff')).toContainText('<!-- reviewed -->');
  await dialog.getByTestId('xml-apply').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('details').locator('.source')).toContainText('<!-- reviewed -->');

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  expect(file.suggestedFilename()).toBe('TrustFrameworkBase.xml');
  const saved = readFileSync(await file.path(), 'utf8');
  expect(saved).toBe(original.replace(open, `${open}<!-- reviewed -->`));
});

test('references can be added and removed from the details panel', async ({ page }) => {
  await openReadProfile(page);
  await page.getByTestId('reference-input').fill('email');
  await page.getByTestId('add-reference').click();
  await expect(page.getByTestId('notice')).toContainText('Add OutputClaim email');
  const details = page.getByTestId('details');
  await expect(details.locator('.source')).toContainText('<OutputClaim ClaimTypeReferenceId="email" />');
  await details.getByRole('button', { name: 'Remove email' }).click();
  await expect(details.locator('.source')).not.toContainText('ClaimTypeReferenceId="email"');
  await expect(page.getByTestId('download')).toBeDisabled();
});
