import { useEffect, useRef } from 'react';
import { getData } from '../lib/data';
import { whenIdle } from '../lib/idle';
import type { LatLng, RevealData } from '../types';
import { Globe, prepareLand, type LandStyle, type PreparedLand } from './globe';

interface Props {
  /** Wildcard style: no borders, no graticule, just land shapes. */
  wildcard: boolean;
  interactive: boolean;
  pin: LatLng | null;
  onPick: (ll: LatLng) => void;
  reveal: RevealData | null;
}

const LAND_STYLE: LandStyle = { fill: '#f8f1e1', stroke: '#cdbd98', strokeWidth: 0.6, graticule: true, ocean: '#d7e4e1' };
const WILDCARD_LAND_STYLE: LandStyle = { fill: '#efe4c8', stroke: null, strokeWidth: 0, graticule: false, ocean: '#cfdcd8' };

let countriesLand: PreparedLand | null = null;
let landPromise: Promise<PreparedLand> | null = null;
/** Load and prepare the borderless land layer once (shared by preload and the wildcard round). */
function loadLand(): Promise<PreparedLand> {
  landPromise ??= import('../data/land.json').then((mod) => prepareLand(mod.default as unknown as GeoJSON.FeatureCollection));
  return landPromise;
}

export function GameMap({ wildcard, interactive, pin, onPick, reveal }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const globe = useRef<Globe | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  // ---- create the globe once ------------------------------------------------
  useEffect(() => {
    if (!canvas.current || !overlay.current) return;
    countriesLand ??= prepareLand(getData().countries.map((c) => c.feature));
    const g = new Globe(canvas.current, overlay.current, LAND_STYLE, (ll) => onPickRef.current(ll));
    globe.current = g;
    // The wildcard basemap is a separate 400 KB file: fetch and prepare it in idle
    // time now, so the wildcard round opens on a drawn globe instead of a blank one.
    const cancelPreload = whenIdle(() => void loadLand(), 4000);
    // Dev-only handle for automated play-testing (scripts can pick exact lat/lngs).
    if (import.meta.env.DEV) (window as unknown as { __elsewhereGlobe: Globe }).__elsewhereGlobe = g;
    return () => {
      cancelPreload();
      g.destroy();
      globe.current = null;
    };
  }, []);

  // ---- basemap style --------------------------------------------------------
  useEffect(() => {
    const g = globe.current;
    if (!g) return;
    let cancelled = false;
    if (wildcard) {
      g.setLand(null, WILDCARD_LAND_STYLE);
      loadLand().then((land) => {
        if (!cancelled) globe.current?.setLand(land, WILDCARD_LAND_STYLE);
      });
    } else {
      g.setLand(countriesLand, LAND_STYLE);
    }
    return () => {
      cancelled = true;
    };
  }, [wildcard]);

  useEffect(() => {
    root.current?.classList.toggle('map--picking', interactive);
    globe.current?.setInteractive(interactive);
  }, [interactive]);

  // ---- player's pin ---------------------------------------------------------
  useEffect(() => {
    globe.current?.setPin(pin);
  }, [pin]);

  // ---- reveal overlay -------------------------------------------------------
  useEffect(() => {
    // Frame the interesting bits clear of the reveal sheet (which is already in the DOM by now):
    // a full-width sheet covers the bottom; a narrower floating card covers the right side.
    const inset = { bottom: 0, right: 0 };
    const sheet = reveal ? document.querySelector('.reveal-sheet') : null;
    if (sheet && root.current) {
      const s = sheet.getBoundingClientRect();
      const m = root.current.getBoundingClientRect();
      // Use the height, not its top: the sheet may still be mid slide-in from below.
      if (s.width > m.width * 0.6) inset.bottom = s.height + Math.max(0, m.bottom - s.bottom);
      else inset.right = Math.max(0, m.right - s.left);
    }
    globe.current?.setReveal(reveal, pin, inset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  return (
    <div ref={root} className={`map ${wildcard ? 'map--wildcard' : ''}`}>
      <canvas ref={canvas} className="globe-canvas" aria-label="Globe: drag to spin, tap to place your pin" />
      <div ref={overlay} className="globe-overlay" />
      <div className="globe-zoom">
        <button type="button" aria-label="Zoom in" onClick={() => globe.current?.zoomBy(1.6)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => globe.current?.zoomBy(1 / 1.6)}>
          −
        </button>
      </div>
      <div className="globe-attrib">Natural Earth</div>
    </div>
  );
}
