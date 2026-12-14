import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/languages/definitions/xml/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';

// Only the core editor and the XML language are loaded, and only when this dialog first opens.
self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme('policymap', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#1c1f24',
    'editor.lineHighlightBackground': '#23272e',
    'editorLineNumber.foreground': '#6b727c',
    'editorCursor.foreground': '#8ecae6',
    'editor.selectionBackground': '#8ecae633',
  },
});

export default function XmlEditor({ value, eol, onChange }: { value: string; eol: '\n' | '\r\n'; onChange: (v: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  useEffect(() => {
    const model = monaco.editor.createModel(value, 'xml');
    model.setEOL(eol === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
    const editor = monaco.editor.create(host.current!, {
      model,
      theme: 'policymap',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      scrollBeyondLastLine: false,
      renderWhitespace: 'boundary',
      tabSize: 2,
      detectIndentation: true,
    });
    editor.focus();
    const sub = model.onDidChangeContent(() => changed.current(model.getValue()));
    return () => {
      sub.dispose();
      editor.dispose();
      model.dispose();
    };
    // The editor owns its text once created.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className="monaco-host" data-testid="monaco" />;
}
