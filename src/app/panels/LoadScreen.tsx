import { useState } from 'react';
import type { InputFile } from '../../core/policy';
import { startDemo } from '../demo/Tour';
import { useMap } from '../state/store';

/** Reads the chosen files' bytes. Only .xml files are kept; folder structure is dropped. */
export async function readFiles(files: Iterable<File>): Promise<InputFile[]> {
  const xml = [...files].filter((f) => f.name.toLowerCase().endsWith('.xml'));
  return Promise.all(xml.map(async (f) => ({ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
}

/** Files and folders dropped on the page, walking into folders. */
export async function droppedFiles(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items].map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return [...data.files];
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      out.push(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)));
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) await walk(child);
      }
    }
  };
  for (const entry of entries) await walk(entry);
  return out;
}

export function LoadScreen() {
  const status = useMap((s) => s.status);
  const error = useMap((s) => s.error);
  const load = useMap((s) => s.load);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState<string>();

  const accept = async (files: Iterable<File>) => {
    const inputs = await readFiles(files);
    if (!inputs.length) {
      setNote('No .xml files found. Choose your policy files, for example TrustFrameworkBase.xml.');
      return;
    }
    setNote(undefined);
    load(inputs);
  };

  return (
    <main
      className={dragging ? 'load-screen dragging' : 'load-screen'}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDragging(false);
        await accept(await droppedFiles(e.dataTransfer));
      }}
    >
      <div className="load-box">
        <h1>PolicyMap</h1>
        <p>See your Azure AD B2C custom policies as a map, and find what is broken.</p>
        <p className="muted">Drop policy files or a folder here. Files are read in this browser and are not uploaded.</p>
        <div className="load-buttons">
          <label className="button primary">
            Choose files
            <input type="file" multiple accept=".xml" onChange={(e) => e.target.files && accept(e.target.files)} data-testid="file-input" hidden />
          </label>
          <label className="button">
            Choose a folder
            <input
              type="file"
              webkitdirectory=""
              onChange={(e) => e.target.files && accept(e.target.files)}
              hidden
            />
          </label>
        </div>
        <p className="demo-line">
          New here? <button className="link" onClick={() => startDemo()} data-testid="demo">Try the guided demo</button> with Microsoft’s starter pack.
        </p>
        {status === 'loading' && <p className="muted" role="status">Reading policies…</p>}
        {status === 'failed' && <p className="error-text" role="alert">Could not read the files: {error}</p>}
        {note && <p className="warning-text" role="alert">{note}</p>}
      </div>
    </main>
  );
}
