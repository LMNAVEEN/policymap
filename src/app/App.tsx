import { MotionConfig } from 'motion/react';
import { Component, Suspense, lazy, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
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

/** three.js is large: it loads only when the 3D overview is first opened. */
const Overview3D = lazy(() => import('./overview/Overview3D'));

export function App() {
  const status = useMap((s) => s.status);
  const hasModel = useMap((s) => !!s.model);
  const reducedMotion = useMap((s) => s.reducedMotion);
  const mode = useMap((s) => s.mode);
  const fileInput = useRef<HTMLInputElement>(null);
  useKeyboard();

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      {hasModel && status !== 'failed' ? (
        <div className="shell" data-reduced-motion={reducedMotion}>
          <TopBar onLoadFiles={() => fileInput.current?.click()} />
          <div className="workspace">
            {mode === '3d' ? (
              <div className="map" data-testid="map-3d">
                <Fallback2d>
                  <Suspense fallback={<div className="ov-loading">Loading the 3D overview…</div>}>
                    <Overview3D />
                  </Suspense>
                </Fallback2d>
              </div>
            ) : (
              <div className="map" data-testid="map">
                <MapView />
              </div>
            )}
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

/** If the 3D overview cannot start (no WebGL, a driver problem), go back to the 2D map and say why. */
class Fallback2d extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    const s = useMap.getState();
    s.notify(`The 3D overview could not start (${error.message}). Showing the 2D map.`, 'error');
    s.setMode('2d');
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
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
      } else if (e.key === 'Enter' && s.selected && s.mode === '3d') {
        s.editIn2d(s.selected);
      } else if (e.key === 'Enter' && s.selected) {
        const node = s.model.nodes.get(s.selected);
        const view = node && drillFor(node);
        if (view) s.drill(view);
      } else if (e.key === 'Backspace' && s.mode === '2d') {
        if (currentView(s).level !== 'policies') s.up();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
