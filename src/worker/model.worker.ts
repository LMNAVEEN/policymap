/// <reference lib="webworker" />
import { CommandError, PolicyEditor } from '../core/edit';
import type { EditResult } from '../core/edit';
import type { WorkerMessage, WorkerRequest } from './protocol';

// Parsing, editing and validation run here, off the page's thread, so the map stays smooth.
const post = (message: WorkerMessage, transfer: Transferable[] = []) => self.postMessage(message, transfer);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

let editor: PolicyEditor | undefined;

/** Posts the model at once, then the schema result when it is ready. */
async function publish(revision: number, ms: number, edit?: EditResult) {
  const ed = editor!;
  post({ type: 'model', revision, snapshot: ed.snapshot(), ms, edit, history: ed.historyState() });
  const issues = await ed.checkSchema();
  if (ed === editor) post({ type: 'schema', revision, issues });
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  switch (req.type) {
    case 'load': {
      try {
        const t0 = performance.now();
        editor = new PolicyEditor(req.files);
        await publish(req.revision, performance.now() - t0);
      } catch (e) {
        post({ type: 'failed', revision: req.revision, error: errorText(e) });
      }
      return;
    }
    case 'command':
    case 'undo':
    case 'redo': {
      if (!editor) return;
      let edit: EditResult;
      try {
        edit = req.type === 'command' ? editor.run(req.command) : req.type === 'undo' ? editor.undo() : editor.redo();
      } catch (e) {
        if (!(e instanceof CommandError)) console.error(e);
        post({ type: 'rejected', revision: req.revision, error: errorText(e) });
        return;
      }
      await publish(req.revision, edit.ms, edit);
      return;
    }
    case 'preview':
    case 'fixes':
    case 'export': {
      const { requestId } = req;
      try {
        if (!editor) throw new Error('No files are loaded.');
        if (req.type === 'preview') post({ type: 'reply', requestId, preview: editor.preview(req.command) });
        else if (req.type === 'fixes') post({ type: 'reply', requestId, fixes: editor.fixes(req.issue) });
        else {
          const files = editor.exportFiles(!req.all);
          post({ type: 'reply', requestId, files }, files.map((f) => f.bytes.buffer as ArrayBuffer));
        }
      } catch (e) {
        post({ type: 'reply', requestId, error: errorText(e) });
      }
      return;
    }
  }
};
