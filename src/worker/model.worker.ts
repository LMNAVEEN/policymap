/// <reference lib="webworker" />
import { loadWorkspace } from '../core/policy';
import { makeSnapshot } from '../core/snapshot';
import { checkSchema, validateWorkspace } from '../core/validate';
import type { LoadRequest, WorkerMessage } from './protocol';

// Parsing and validation run here, off the page's thread, so the map stays smooth.
const post = (message: WorkerMessage) => self.postMessage(message);

self.onmessage = async (event: MessageEvent<LoadRequest>) => {
  const { files, revision } = event.data;
  try {
    const t0 = performance.now();
    const ws = loadWorkspace(files);
    const issues = validateWorkspace(ws);
    post({ type: 'model', revision, snapshot: makeSnapshot(ws, files, issues), ms: performance.now() - t0 });
    post({ type: 'schema', revision, issues: await checkSchema(ws.files) });
  } catch (e) {
    post({ type: 'failed', revision, error: e instanceof Error ? e.message : String(e) });
  }
};
