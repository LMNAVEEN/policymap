import { describe, expect, it } from 'vitest';
import { loadWorkspace, saveFile } from '../src/core/policy';
import { starterFolders } from './starterPack';

const folders = starterFolders();

describe('round trip on every starter pack folder', () => {
  it('finds all starter pack folders', () => {
    expect(folders.length).toBeGreaterThanOrEqual(11);
  });

  describe.each(folders.map((f) => [f.name, f] as const))('%s', (_, folder) => {
    const ws = loadWorkspace(folder.files);

    it('reads every file', () => {
      expect(ws.unreadable).toEqual([]);
      expect(ws.files).toHaveLength(folder.files.length);
    });

    it.each(folder.files.map((f) => [f.path, f] as const))('%s: saves byte-identical and well formed', (path, input) => {
      const file = ws.files.find((f) => f.path === path)!;
      expect(file.doc.errors).toEqual([]);
      expect(file.policy).not.toBeNull();
      const out = saveFile(file);
      expect(Buffer.from(out).equals(Buffer.from(input.bytes))).toBe(true);
    });
  });
});
