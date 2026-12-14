import { describe, expect, it } from 'vitest';
import { loadFile, loadWorkspace } from '../src/core/policy';
import { checkSchema, validateWorkspace } from '../src/core/validate';
import { tenThousandLines } from './starterPack';

/**
 * Target from claude.md: 10,000 lines load in under 2 seconds. Node is faster than a
 * browser tab, so this test uses a quarter of the budget to leave headroom.
 */
describe('performance', () => {
  const files = tenThousandLines();

  it('loads more than 10,000 lines in under 500 ms', () => {
    loadWorkspace(files); // warm up the JIT once
    const ws = loadWorkspace(files);
    const ms = bestOf3(() => loadWorkspace(files));
    console.log(`load: ${ws.graph.nodes.size} nodes, ${ws.graph.edges.length} edges in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(500);
  });

  /**
   * Target: an edit is validated in under 200 ms. Phase 4 will re-parse only the edited file,
   * but this already re-parses everything and runs every synchronous check, with headroom.
   */
  it('re-parses and checks 10,000 lines in under 100 ms', () => {
    const issues = validateWorkspace(loadWorkspace(files));
    const ms = bestOf3(() => validateWorkspace(loadWorkspace(files)));
    console.log(`load + checks: ${issues.length} issues in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(100);
  });

  it('schema-checks the largest file in under 200 ms', async () => {
    const base = loadFile(files.find((f) => f.path === 'TrustFrameworkBase.xml')!);
    expect(await checkSchema([base])).toEqual([]); // also loads the WebAssembly module
    let ms = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await checkSchema([base]);
      ms = Math.min(ms, performance.now() - t0);
    }
    console.log(`schema: ${base.lines.lineCount} lines in ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(200);
  });
});

/**
 * Fastest of three runs: measures what the code can do, not whether another test file
 * happened to be using the CPU at the same moment.
 */
function bestOf3(run: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    run();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
