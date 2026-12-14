import { expect, test } from '@playwright/test';
import { load, tenThousandLines } from './helpers';

// Headless Chrome draws WebGL in software unless told to use the graphics card; a frame rate
// measured that way shows how fast the CPU paints pixels, not how smooth the overview is.
test.use({ launchOptions: { args: [...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu', '--ignore-gpu-blocklist'] } });

const overview = (page: import('@playwright/test').Page) => page.getByTestId('overview');

test('turning the 3D overview of 10,000 lines stays smooth @perf', async ({ page }) => {
  await load(page, tenThousandLines());
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'none';
  });
  test.skip(/SwiftShader|none/i.test(renderer), `No graphics card available (${renderer}): a software renderer cannot show the real frame rate.`);
  await page.getByTestId('mode-3d').click();
  await expect(overview(page)).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
  // A journey in focus, with its details loaded.
  const journey = page.locator('[data-testid="ov-item"][data-key^="journey:"]').first();
  const key = (await journey.getAttribute('data-key'))!;
  await journey.click();
  await expect(overview(page)).toHaveAttribute('data-focus', key);
  await page.waitForTimeout(3000); // let the layout settle: this measures turning, not laying out

  await page.evaluate(() => {
    const w = window as unknown as { frames_: number[] };
    w.frames_ = [];
    let last = performance.now();
    const tick = (now: number) => {
      w.frames_.push(now - last);
      last = now;
      if (w.frames_.length < 300) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const box = (await overview(page).boundingBox())!;
  const x0 = box.x + box.width / 2;
  const y0 = box.y + box.height / 2;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 0; i < 90; i++) await page.mouse.move(x0 + Math.sin(i / 8) * 200, y0 + Math.cos(i / 11) * 60);
  await page.mouse.up();
  const frames = await page.evaluate(() => (window as unknown as { frames_: number[] }).frames_.slice(5));
  const sorted = [...frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  const fps = 1000 / (frames.reduce((a, b) => a + b, 0) / frames.length);
  console.log(`${renderer}`);
  console.log(`turning ${await overview(page).getAttribute('data-nodes')} items in 3D: ${fps.toFixed(0)} fps average, 95th percentile frame ${p95.toFixed(1)} ms`);
  expect(fps).toBeGreaterThan(55);
  expect(p95).toBeLessThan(25);
});
