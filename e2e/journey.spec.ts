import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { card, load, starterFiles } from './helpers';

const J = 'journey:SignUpOrSignIn';
const step = (page: Page, n: number) => card(page, `step:${J}#${n}`);

async function openJourney(page: Page) {
  await load(page, starterFiles('SocialAndLocalAccounts'));
  await card(page, 'policy:B2C_1A_signup_signin').dblclick();
  await card(page, J).dblclick();
  await expect(step(page, 7)).toBeVisible();
}

test('simulating a user shows which steps run and which are skipped, and why', async ({ page }) => {
  await openJourney(page);
  await page.getByTestId('sim-open').click();
  const sim = page.getByTestId('simulator');
  await expect(sim).toBeVisible();

  // The animation reveals one step at a time.
  await expect(step(page, 1)).toHaveAttribute('data-sim', 'ran');
  await expect(step(page, 7)).toHaveAttribute('data-sim', 'hidden');
  await expect(step(page, 3)).toHaveAttribute('data-sim', 'ran', { timeout: 5000 });
  await page.screenshot({ path: 'test-results/sim-playing.png' });

  // A returning local user: the sign-up and social steps are skipped.
  await sim.getByTestId('sim-preset').filter({ hasText: 'Sign in with an existing account' }).click();
  await sim.getByTestId('sim-all').click();
  const states = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((n) => step(page, n).getAttribute('data-sim')));
  expect(states).toEqual(['ran', 'skipped', 'skipped', 'skipped', 'ran', 'skipped', 'end']);
  await expect(sim.getByTestId('sim-outcome')).toHaveText('Ends with a token: 3 steps run, 4 skipped.');
  await expect(sim.getByTestId('sim-steps')).toContainText('Skipped: authenticationSource is "localAccountAuthentication".');

  // Changing one value changes the path: a new Facebook user fills in the profile page.
  await sim.getByRole('combobox').selectOption({ label: 'Continue with Facebook' });
  await sim.getByTestId('sim-account').uncheck();
  await sim.getByTestId('sim-all').click();
  await expect(step(page, 4)).toHaveAttribute('data-sim', 'ran');
  await expect(step(page, 5)).toHaveAttribute('data-sim', 'skipped');
  await page.screenshot({ path: 'test-results/sim-done.png' });
});

test('with reduced motion the whole path shows at once', async ({ page }) => {
  await openJourney(page);
  await page.getByLabel('Reduce motion').check();
  await page.getByTestId('sim-open').click();
  await expect(step(page, 7)).toHaveAttribute('data-sim', 'end');
  await expect(page.getByTestId('sim-play')).toBeDisabled();
});
