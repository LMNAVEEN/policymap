import { useMemo, useState } from 'react';
import type { LoadRequest, LoadResult } from '../worker/protocol';

/** Phase 1 check page: load policy files and see what the parser and graph found. */
export function App() {
  const worker = useMemo(() => new Worker(new URL('../worker/model.worker.ts', import.meta.url), { type: 'module' }), []);
  const [result, setResult] = useState<LoadResult | null>(null);

  const load = async (list: FileList | null) => {
    if (!list?.length) return;
    const files = await Promise.all(
      [...list].filter((f) => f.name.toLowerCase().endsWith('.xml')).map(async (f) => ({ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
    );
    worker.onmessage = (e: MessageEvent<LoadResult>) => setResult(e.data);
    worker.postMessage({ type: 'load', files } satisfies LoadRequest);
  };

  return (
    <main>
      <h1>PolicyMap</h1>
      <p className="muted">Phases 1 and 2: parser, dependency graph and checks. Files stay in this browser.</p>
      <label className="drop">
        Choose policy files (.xml)
        <input type="file" multiple accept=".xml" onChange={(e) => load(e.target.files)} />
      </label>

      {result && (
        <>
          <h2>Files</h2>
          <table>
            <thead>
              <tr><th>File</th><th>Policy</th><th>Lines</th><th>Round trip</th><th>XML problems</th></tr>
            </thead>
            <tbody>
              {result.files.map((f) => (
                <tr key={f.path}>
                  <td>{f.path}</td>
                  <td>{f.policyId ?? <span className="warn">not a policy</span>}</td>
                  <td>{f.lines}</td>
                  <td>{f.roundTrips ? 'identical' : <span className="bad">differs</span>}</td>
                  <td>{f.xmlErrors.length ? <span className="bad">{f.xmlErrors.join('; ')}</span> : 'none'}</td>
                </tr>
              ))}
              {result.unreadable.map((f) => (
                <tr key={f.path}><td>{f.path}</td><td colSpan={4} className="bad">{f.error}</td></tr>
              ))}
            </tbody>
          </table>

          <h2>Graph</h2>
          <p>
            {Object.entries(result.nodeCounts).map(([k, v]) => `${v} ${k}`).join(' · ')} · {result.edgeCount} references ·
            parsed and checked in {result.ms.toFixed(0)} ms
          </p>
          <h2>Problems</h2>
          <p>{(['error', 'warning', 'info'] as const).map((s) => `${result.issues.filter((i) => i.severity === s).length} ${s}`).join(' · ')}</p>
          {result.issues.length > 0 && (
            <ul className="issues">
              {result.issues.map((i, n) => (
                <li key={n} className={i.severity}>
                  <span className="where">{i.file ? `${i.file}:${i.line}` : ''}</span> {i.message}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">These checks cannot prove a policy runs. Test in a B2C tenant before release.</p>
        </>
      )}
    </main>
  );
}
