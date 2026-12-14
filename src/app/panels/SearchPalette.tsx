import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { useMap } from '../state/store';
import { SearchIndex } from '../views/search';

/** Ctrl+K: type part of any Id or display name, press Enter to fly to it. */
export function SearchPalette() {
  const open = useMap((s) => s.searchOpen);
  return <AnimatePresence>{open && <Palette />}</AnimatePresence>;
}

function Palette() {
  const model = useMap((s) => s.model)!;
  const { jumpTo, setSearchOpen } = useMap.getState();
  const index = useMemo(() => new SearchIndex(model), [model]);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const hits = useMemo(() => index.search(query), [index, query]);

  const choose = (key: string | undefined) => key && jumpTo(key);

  return (
    <motion.div className="overlay" onMouseDown={() => setSearchOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        className="palette"
        role="dialog"
        aria-label="Search"
        onMouseDown={(e) => e.stopPropagation()}
        initial={{ y: -12, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: -12, opacity: 0 }}
        transition={{ duration: 0.16 }}
      >
        <input
          autoFocus
          placeholder="Search technical profiles, claims, journeys, steps…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, hits.length - 1));
            else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
            else if (e.key === 'Enter') choose(hits[active]?.key);
            else if (e.key === 'Escape') setSearchOpen(false);
            else return;
            e.preventDefault();
          }}
        />
        <ul className="hits" role="listbox">
          {hits.map((hit, i) => (
            <li
              key={hit.key}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'hit active' : 'hit'}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(hit.key)}
            >
              <span className="hit-title">{hit.title}</span>
              <span className="hit-detail">{hit.detail}</span>
            </li>
          ))}
          {query && hits.length === 0 && <li className="hit empty">Nothing matches “{query}”.</li>}
        </ul>
      </motion.div>
    </motion.div>
  );
}
