import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { load, starterFiles } from './helpers';

// Each 3D test runs a browser drawing WebGL in software, which needs a lot of memory: one at a time.
test.describe.configure({ mode: 'default' });

const J = 'journey:SignUpOrSignIn';
const overview = (page: Page) => page.getByTestId('overview');
const item = (page: Page, key: string) => page.locator(`[data-testid="ov-item"][data-key="${key}"]`);

async function open3d(page: Page) {
  await page.getByTestId('mode-3d').click();
  await expect(overview(page)).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
}

test('the 3D overview shows policies and journeys, and opens the details of the one in focus', async ({ page }) => {
  await load(page, starterFiles('SocialAndLocalAccounts'));
  await open3d(page);
  await expect(page.locator('.overview canvas')).toBeVisible();
  // Six policies and four journeys, nothing else until something is in focus.
  await expect(overview(page)).toHaveAttribute('data-nodes', '10');
  await expect(overview(page)).toHaveAttribute('data-focus', '');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/overview-3d.png' });

  // Choosing a journey flies the camera to it and loads its steps and technical profiles.
  await item(page, J).click();
  await expect(overview(page)).toHaveAttribute('data-focus', J);
  await expect(overview(page)).toHaveAttribute('data-camera', J);
  expect(Number(await overview(page).getAttribute('data-nodes'))).toBeGreaterThan(20);
  await expect(item(page, `step:${J}#7`)).toBeVisible();
  await expect(page.getByTestId('details')).toContainText('SignUpOrSignIn');
  // Details read only here: editing happens in the 2D map.
  await expect(page.getByTestId('details')).toContainText('All editing happens in the 2D map');
  await page.waitForTimeout(3500); // the details settle, then the camera frames them
  await page.screenshot({ path: 'test-results/overview-3d-focus.png' });

  // Search flies to anything; a technical profile shows where it sits.
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Search technical profiles/).fill('Facebook-OAUTH');
  await page.keyboard.press('Enter');
  await expect(overview(page)).toHaveAttribute('data-camera', 'technicalProfile:Facebook-OAUTH');

  // A picture of the 3D view, straight from the renderer.
  await page.getByTestId('export').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-png').click()]);
  expect(download.suggestedFilename()).toBe('overview-3d.png');
  const png = readFileSync(await download.path());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.length).toBeGreaterThan(20_000);

  // The setting is kept, and "Edit in 2D" opens the same item in the editor.
  await page.getByTestId('details-edit-2d').click();
  await expect(page.getByTestId('map')).toBeVisible();
  await expect(page.locator('.details-title')).toHaveText('Facebook-OAUTH');
  await page.reload();
  await page.getByTestId('file-input').setInputFiles(starterFiles('SocialAndLocalAccounts'));
  await expect(page.getByTestId('map')).toBeVisible();
});

test('a break sends a red pulse from the broken step to the journeys and policies that depend on it', async ({ page }) => {
  // The step points at a technical profile that does not exist.
  await load(page, starterFiles('SocialAndLocalAccounts', { file: 'TrustFrameworkBase.xml', find: 'TechnicalProfileReferenceId="SelfAsserted-Social"', replace: 'TechnicalProfileReferenceId="SelfAsserted-Socia"' }));
  await open3d(page);
  await expect(item(page, J).locator('.ov-dot')).toHaveClass(/error/);
  await expect(item(page, 'policy:B2C_1A_signup_signin').locator('.ov-dot')).not.toHaveClass(/error/);

  // Open the problem from the list: the break panel opens and the pulse runs.
  await page.getByTestId('issue-toggle').click();
  await page.getByTestId('issues-panel').locator('li.error').filter({ hasText: 'SelfAsserted-Socia' }).first().getByTestId('issue-guide').click();
  await expect(page.getByTestId('ov-guide')).toBeVisible();
  await expect(page.getByTestId('ov-guide')).toContainText('SignUpOrSignIn');
  expect(Number(await overview(page).getAttribute('data-pulse'))).toBeGreaterThan(0);
  await expect(item(page, 'policy:B2C_1A_signup_signin').locator('.ov-dot')).not.toHaveClass(/error/);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/overview-3d-pulse.png' });

  // "Fix in the 2D map" goes to the guide card beside the broken step.
  await page.getByTestId('ov-fix').click();
  await expect(page.getByTestId('map')).toBeVisible();
  await expect(page.getByTestId('apply-fix')).toBeVisible();
});

test('with reduced motion the 3D overview holds still: no flights, no moving pulse', async ({ page }) => {
  await load(page, starterFiles('SocialAndLocalAccounts', { file: 'TrustFrameworkBase.xml', find: 'TechnicalProfileReferenceId="SelfAsserted-Social"', replace: 'TechnicalProfileReferenceId="SelfAsserted-Socia"' }));
  await page.getByLabel('Reduce motion').check();
  await open3d(page);
  await page.getByTestId('issue-toggle').click();
  await page.getByTestId('issues-panel').locator('li.error').first().getByTestId('issue-guide').click();
  await page.getByTestId('issue-toggle').click();
  await expect(page.getByTestId('ov-guide')).toBeVisible();
  expect(Number(await overview(page).getAttribute('data-pulse'))).toBeGreaterThan(0);

  // The break is shown in red, but nothing moves: two pictures a moment apart are the same.
  const canvas = page.locator('.overview canvas');
  await page.mouse.move(5, 5); // no hover highlight
  await page.waitForTimeout(300);
  const first = await canvas.screenshot();
  await page.waitForTimeout(700);
  const second = await canvas.screenshot();
  expect(second.equals(first)).toBe(true);
});

test('without WebGL the 3D button explains why and the 2D map stays', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type.startsWith('webgl')) return null;
      return (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...rest);
    } as typeof original;
    localStorage.setItem('policymap.view', '3d');
  });
  await load(page, starterFiles('SocialAndLocalAccounts'));
  await expect(page.getByTestId('mode-3d')).toBeDisabled();
  await expect(page.getByTestId('mode-3d')).toHaveAttribute('title', /needs WebGL/);
  await expect(page.getByTestId('map')).toBeVisible();
});
