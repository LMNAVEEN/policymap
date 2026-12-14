import { describe, expect, it } from 'vitest';
import { loadFile, loadWorkspace } from '../src/core/policy';
import { checkSchema, validateWorkspace } from '../src/core/validate';
import { folder } from './starterPack';

/**
 * Target from claude.md: 10,000 lines load in under 2 seconds. Node is faster than a
 * browser tab, so this test uses a quarter of the budget to leave headroom.
 */
describe('performance', () => {
  const files = tenThousandLines();

  it('loads more than 10,000 lines in under 500 ms', () => {
    loadWorkspace(files); // warm up the JIT once
    const t0 = performance.now();
    const ws = loadWorkspace(files);
    const ms = performance.now() - t0;
    console.log(`load: ${ws.graph.nodes.size} nodes, ${ws.graph.edges.length} edges in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(500);
  });

  /**
   * Target: an edit is validated in under 200 ms. Phase 4 will re-parse only the edited file,
   * but this already re-parses everything and runs every synchronous check, with headroom.
   */
  it('re-parses and checks 10,000 lines in under 100 ms', () => {
    validateWorkspace(loadWorkspace(files));
    const t0 = performance.now();
    const issues = validateWorkspace(loadWorkspace(files));
    const ms = performance.now() - t0;
    console.log(`load + checks: ${issues.length} issues in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(100);
  });

  it('schema-checks the largest file in under 200 ms', async () => {
    const base = loadFile(files.find((f) => f.path === 'TrustFrameworkBase.xml')!);
    await checkSchema([base]); // load the WebAssembly module once
    const t0 = performance.now();
    expect(await checkSchema([base])).toEqual([]);
    const ms = performance.now() - t0;
    console.log(`schema: ${base.lines.lineCount} lines in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(200);
  });
});

/** The MFA starter pack plus copies of its base policy under new ids, past 10,000 lines. */
function tenThousandLines() {
  const source = folder('SocialAndLocalAccountsWithMfa').files;
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const files = [...source];
  let lines = source.reduce((n, f) => n + decoder.decode(f.bytes).split('\n').length, 0);
  const baseText = decoder.decode(source.find((f) => f.path === 'TrustFrameworkBase.xml')!.bytes);
  for (let i = 0; lines < 10_000; i++) {
    const text = baseText.replace('PolicyId="B2C_1A_TrustFrameworkBase"', `PolicyId="B2C_1A_Copy${i}"`);
    files.push({ path: `Copy${i}.xml`, bytes: new TextEncoder().encode(text) });
    lines += text.split('\n').length;
  }
  expect(lines).toBeGreaterThanOrEqual(10_000);
  return files;
}
