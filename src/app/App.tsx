import { MotionConfig } from 'motion/react';
import { useEffect, useRef } from 'react';
import { Tour } from './demo/Tour';
import { Dialogs, NoticeToast } from './edit/Dialogs';
import { MapView } from './map/MapView';
import { DetailPanel } from './panels/DetailPanel';
import { IssuesPanel } from './panels/IssuesPanel';
import { LoadScreen, readFiles } from './panels/LoadScreen';
import { SearchPalette } from './panels/SearchPalette';
import { TopBar } from './panels/TopBar';
import { currentView, useMap } from './state/store';
import { drillFor } from './views/buildView';

export function App() {
  const status = useMap((s) => s.status);
  const hasModel = useMap((s) => !!s.model);
  const reducedMotion = useMap((s) => s.reducedMotion);
  const fileInput = useRef<HTMLInputElement>(null);
  useKeyboard();

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      {hasModel && status !== 'failed' ? (
        <div className="shell" data-reduced-motion={reducedMotion}>
          <TopBar onLoadFiles={() => fileInput.current?.click()} />
          <div className="workspace">
            <div className="map" data-testid="map">
              <MapView />
            </div>
            <DetailPanel />
          </div>
          <IssuesPanel />
          <footer className="limit">These checks cannot prove a policy runs. Test in a B2C tenant before release.</footer>
          <SearchPalette />
          <Dialogs />
          <NoticeToast />
          <Tour />
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".xml"
            hidden
            onChange={async (e) => {
              if (e.target.files) {
                const files = await readFiles(e.target.files);
                if (files.length) useMap.getState().load(files);
              }
              e.target.value = '';
            }}
          />
        </div>
      ) : (
        <LoadScreen />
      )}
    </MotionConfig>
  );
}

/**
 * Ctrl+K or / to search, Escape to close or deselect, Enter to open, Backspace to go up a level,
 * Ctrl+Z to undo, Ctrl+Y or Ctrl+Shift+Z to redo.
 */
function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useMap.getState();
      if (!s.model) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (s.dialog || s.tour !== undefined && e.key === 'Escape') return; // dialogs and the tour handle their own keys
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !typing && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
        e.preventDefault();
        if (e.key === 'y' || e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        s.setSearchOpen(true);
      } else if (typing || s.searchOpen) {
        return;
      } else if (e.key === 'Escape') {
        if (s.guide) s.closeGuide();
        else s.select(undefined);
      } else if (e.key === 'Enter' && s.selected) {
        const node = s.model.nodes.get(s.selected);
        const view = node && drillFor(node);
        if (view) s.drill(view);
      } else if (e.key === 'Backspace') {
        if (currentView(s).level !== 'policies') s.up();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
