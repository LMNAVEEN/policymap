import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { load, starterFiles } from './helpers';

const TYPO = { file: 'TrustFrameworkBase.xml', find: '<IncludeTechnicalProfile ReferenceId="AAD-Common" />', replace: '<IncludeTechnicalProfile ReferenceId="AAD-Comon" />' };
const PRIVATE = /yourtenant|onmicrosoft|https?:\/\/|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Opens the guide for the planted typo from the problem list. */
async function openTypoGuide(page: Page) {
  await load(page, starterFiles('LocalAccounts', TYPO));
  await page.getByTestId('issue-toggle').click();
  const row = page.locator('.issue-rows li').filter({ hasText: 'Technical profile "AAD-Comon" is not defined' });
  await row.getByTestId('issue-guide').click();
  const guide = page.getByTestId('guide');
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('What is wrong');
  return guide;
}

async function turnOnAi(page: Page, model: string) {
  await page.getByTestId('ai-settings').click();
  const dialog = page.getByTestId('ai-dialog');
  await dialog.getByTestId('ai-enabled').check();
  await dialog.getByTestId('ai-find').click();
  await expect(dialog.getByTestId('ai-model')).toHaveValue(model);
  await dialog.getByTestId('ai-save').click();
  await expect(page.getByTestId('ai-settings')).toHaveText(`AI: ${model}`);
}

test('the AI is asked only after consent, gets no private values, and its fix is checked by code before Apply', async ({ page }) => {
  const sent: { messages: { role: string; content: string }[] }[] = [];
  await page.route('http://localhost:11434/api/tags', (route) => route.fulfill({ json: { models: [{ name: 'test-model' }] } }));
  await page.route('http://localhost:11434/api/chat', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        message: {
          content: JSON.stringify({
            explanation: 'The include points to AAD-Comon, a misspelling of AAD-Common.',
            fix: { summary: 'Correct the spelling', edits: [{ file: 'TrustFrameworkBase.xml', find: 'ReferenceId="AAD-Comon"', replace: 'ReferenceId="AAD-Common"' }] },
          }),
        },
      },
    });
  });

  const guide = await openTypoGuide(page);
  await expect(guide.getByTestId('ai-setup')).toBeVisible();
  await turnOnAi(page, 'test-model');

  // Asking shows what would be sent, and sends nothing yet.
  await guide.getByTestId('ai-ask').click();
  const consent = guide.getByTestId('ai-consent');
  await expect(consent).toContainText('which runs on this computer');
  await consent.getByText('Show exactly what is sent').click();
  const payload = consent.getByTestId('ai-payload');
  await expect(payload).toContainText('ReferenceId="AAD-Comon"');
  const shown = (await payload.textContent())!;
  expect(shown).not.toMatch(PRIVATE);
  expect(sent).toHaveLength(0);
  await page.screenshot({ path: 'test-results/ai-consent.png' });

  await consent.getByTestId('ai-send').click();
  const answer = guide.getByTestId('ai-answer');
  await expect(answer).toContainText('a misspelling of AAD-Common');
  expect(sent).toHaveLength(1);
  const text = sent[0]!.messages.map((m) => m.content).join('\n');
  // Exactly what was shown is what was sent.
  expect(sent[0]!.messages[1]!.content).toBe(shown);
  expect(text).not.toMatch(PRIVATE);

  // The fix was matched to the file and validated by code.
  await expect(answer.getByTestId('ai-recheck')).toContainText('errors 1 → 0');
  await expect(answer.getByTestId('diff')).toContainText('AAD-Common');
  await page.screenshot({ path: 'test-results/ai-answer.png' });
  await answer.getByTestId('ai-apply').click();
  await expect(page.getByTestId('notice')).toContainText('fixed');
  await expect(page.locator('.issue-toggle .count.error')).toHaveText('0');
});

test('a fix that does not match the file is refused and changes nothing', async ({ page }) => {
  await page.route('http://localhost:11434/api/tags', (route) => route.fulfill({ json: { models: [{ name: 'test-model' }] } }));
  await page.route('http://localhost:11434/api/chat', (route) =>
    route.fulfill({
      json: { message: { content: JSON.stringify({ explanation: 'Typo.', fix: { summary: 'x', edits: [{ file: 'TrustFrameworkBase.xml', find: '<Invented />', replace: '' }] } }) } },
    }),
  );
  const guide = await openTypoGuide(page);
  await turnOnAi(page, 'test-model');
  await guide.getByTestId('ai-ask').click();
  await guide.getByTestId('ai-send').click();
  await expect(guide.getByTestId('ai-fix-refused')).toContainText('not in the excerpt');
  await expect(guide.getByTestId('ai-apply')).toHaveCount(0);
  await expect(page.getByTestId('undo')).toBeDisabled();
});

test('an unreachable model server is reported plainly', async ({ page }) => {
  await page.route('http://localhost:11434/**', (route) => route.abort('connectionrefused'));
  const guide = await openTypoGuide(page);
  await page.getByTestId('ai-settings').click();
  const dialog = page.getByTestId('ai-dialog');
  await dialog.getByTestId('ai-enabled').check();
  await dialog.getByTestId('ai-find').click();
  await expect(dialog.getByTestId('ai-status')).toContainText('Is the model server running?');
  await dialog.getByTestId('ai-model').fill('llama3.2');
  await dialog.getByTestId('ai-save').click();
  await guide.getByTestId('ai-ask').click();
  await guide.getByTestId('ai-send').click();
  await expect(guide.getByTestId('ai-error')).toContainText('Could not reach');
});

/** Runs only with OLLAMA_MODEL set: the real model, called from the browser. */
test('a real local model answers from the browser', async ({ page }) => {
  test.skip(!process.env.OLLAMA_MODEL, 'set OLLAMA_MODEL to run against a local Ollama');
  test.setTimeout(180_000);
  const model = process.env.OLLAMA_MODEL!;
  const guide = await openTypoGuide(page);
  await turnOnAi(page, model.includes(':') ? model : `${model}:latest`);
  await guide.getByTestId('ai-ask').click();
  await guide.getByTestId('ai-send').click();
  await expect(guide.getByTestId('ai-answer')).toBeVisible({ timeout: 150_000 });
  console.log('answer:', await guide.getByTestId('ai-answer').innerText());
  await page.screenshot({ path: 'test-results/ai-real.png' });
});
