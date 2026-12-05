import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { getData } from '../lib/data';
import { whenIdle } from '../lib/idle';
import type { LatLng, RevealData } from '../types';
import { HeatTileLayer, VectorTileLayer, type VectorStyle } from './mapLayers';

interface Props {
  /** Wildcard style: no borders, no graticule, just land shapes. */
  wildcard: boolean;
  interactive: boolean;
  pin: LatLng | null;
  onPick: (ll: LatLng) => void;
  reveal: RevealData | null;
}

const WORLD = L.latLngBounds([-85, -180], [85, 180]);
const VIEW = L.latLngBounds([-56, -168], [76, 180]);
/**
 * Optional raster basemap, e.g. CARTO Positron no-labels (needs a CARTO API key):
 *   VITE_TILE_URL=https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png?api_key=…
 * Without it the basemap is drawn from the bundled Natural Earth countries: no key,
 * no labels, works offline.
 */
const TILE_URL = import.meta.env.VITE_TILE_URL as string | undefined;
const TILE_ATTRIBUTION = (import.meta.env.VITE_TILE_ATTRIBUTION as string | undefined) ??
  '© <a href="https://www.openstreetmap.org/copyright">OSM</a> © <a href="https://carto.com/attributions">CARTO</a>';

const LAND_STYLE: VectorStyle = { fill: '#f8f1e1', stroke: '#cdbd98', strokeWidth: 0.8, graticule: true };
const WILDCARD_LAND_STYLE: VectorStyle = { fill: '#efe4c8', stroke: '#e2d5b4', strokeWidth: 0.8, graticule: false };

const pinIcon = L.divIcon({ className: 'pin-icon', html: '<div class="pin"><span></span></div>', iconSize: [30, 40], iconAnchor: [15, 38] });
const truthIcon = L.divIcon({ className: 'truth-icon', html: '<div class="truth">★</div>', iconSize: [34, 34], iconAnchor: [17, 17] });
const dotIcon = L.divIcon({ className: 'dot-icon', html: '<div class="dot"></div>', iconSize: [12, 12], iconAnchor: [6, 6] });

let landPromise: Promise<VectorTileLayer> | null = null;
/** Load and prepare the borderless land layer once (shared by preload and the wildcard round). */
function loadLand(): Promise<VectorTileLayer> {
  landPromise ??= import('../data/land.json').then(
    (mod) => new VectorTileLayer(mod.default as unknown as GeoJSON.FeatureCollection, WILDCARD_LAND_STYLE, { bounds: WORLD }),
  );
  return landPromise;
}

export function GameMap({ wildcard, interactive, pin, onPick, reveal }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const base = useRef<L.Layer | null>(null);
  const land = useRef<L.Layer | null>(null);
  const heat = useRef<L.Layer | null>(null);
  const pinLayer = useRef(L.layerGroup());
  const revealLayer = useRef(L.layerGroup());
  const onPickRef = useRef(onPick);
  const interactiveRef = useRef(interactive);
  onPickRef.current = onPick;
  interactiveRef.current = interactive;

  // ---- create the map once ------------------------------------------------
  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, {
      zoomControl: false,
      attributionControl: true,
      worldCopyJump: false,
      maxBounds: WORLD,
      maxBoundsViscosity: 1,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      minZoom: 0,
      maxZoom: 9,
      doubleClickZoom: false,
      tapHold: false,
    } as L.MapOptions);
    m.attributionControl.setPrefix(false);
    L.control.zoom({ position: 'topright' }).addTo(m);
    base.current = TILE_URL
      ? L.tileLayer(TILE_URL, { subdomains: 'abcd', noWrap: true, bounds: WORLD, maxZoom: 19, attribution: TILE_ATTRIBUTION })
      : new VectorTileLayer(getData().countries.map((c) => c.feature), LAND_STYLE, { attribution: 'Natural Earth', bounds: WORLD });
    // Heatmap sits above the basemap but below reveal lines and markers.
    m.createPane('heat').style.zIndex = '350';
    revealLayer.current.addTo(m);
    pinLayer.current.addTo(m);

    const fitMin = () => {
      // Let players zoom out until the world's width fills the screen, never further.
      // Web Mercator: the world is 256·2^z px wide.
      const w = m.getSize().x;
      if (w > 0) m.setMinZoom(Math.max(0, Math.floor(Math.log2(w / 256) * 4) / 4));
    };
    fitMin();
    m.fitBounds(VIEW);
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (!interactiveRef.current) return;
      const w = e.latlng.wrap();
      onPickRef.current({ lat: w.lat, lng: w.lng });
    });
    const ro = new ResizeObserver(() => {
      m.invalidateSize();
      fitMin();
    });
    ro.observe(el.current);
    map.current = m;
    // The wildcard basemap is a separate 400 KB file: fetch and prepare it in idle
    // time now, so the wildcard round opens on a drawn map instead of a blank one.
    const cancelPreload = whenIdle(() => void loadLand(), 4000);
    // Dev-only handle for automated play-testing (scripts can click exact lat/lngs).
    if (import.meta.env.DEV) (window as unknown as { __elsewhereMap: L.Map }).__elsewhereMap = m;
    return () => {
      cancelPreload();
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // ---- basemap style --------------------------------------------------------
  useEffect(() => {
    const m = map.current;
    if (!m || !base.current) return;
    let cancelled = false;
    if (wildcard) {
      base.current.remove();
      if (land.current) land.current.addTo(m);
      else
        loadLand().then((layer) => {
          if (cancelled || !map.current) return;
          land.current = layer;
          layer.addTo(map.current);
        });
    } else {
      land.current?.remove();
      base.current.addTo(m);
    }
    return () => {
      cancelled = true;
    };
  }, [wildcard]);

  useEffect(() => {
    el.current?.classList.toggle('map--picking', interactive);
  }, [interactive]);

  // ---- player's pin ---------------------------------------------------------
  useEffect(() => {
    const layer = pinLayer.current;
    layer.clearLayers();
    if (pin) L.marker([pin.lat, pin.lng], { icon: pinIcon, interactive: false, keyboard: false }).addTo(layer);
  }, [pin]);

  // ---- reveal overlay -------------------------------------------------------
  useEffect(() => {
    const m = map.current;
    const layer = revealLayer.current;
    layer.clearLayers();
    heat.current?.remove();
    heat.current = null;
    if (!m) return;
    if (!reveal) {
      m.flyToBounds(VIEW, { duration: 0.6 });
      return;
    }

    // The crowd heatmap is drawn once the camera settles, so its tiles render
    // a single time at the final zoom (and fade in, which reads as a reveal).
    const heatLayer = new HeatTileLayer(reveal.heat, { pane: 'heat', bounds: WORLD });
    let added = false;
    const addHeat = () => {
      if (added || heat.current !== null) return;
      added = true;
      heatLayer.addTo(m);
      heat.current = heatLayer;
    };
    m.once('moveend', addHeat);
    const fallback = window.setTimeout(addHeat, 1200);

    if (reveal.circleKm && pin) {
      L.circle([pin.lat, pin.lng], {
        radius: reveal.circleKm * 1000,
        color: '#1f6f78',
        weight: 2,
        dashArray: '6 6',
        fillColor: '#1f6f78',
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(layer);
    }

    for (const line of reveal.lines) {
      L.polyline(
        line.points.map((part) => part.map((p) => [p.lat, p.lng] as [number, number])),
        line.kind === 'guess'
          ? { color: '#2b2118', weight: 2.5, dashArray: '2 7', lineCap: 'round', interactive: false }
          : { color: '#c2492b', weight: 3, opacity: 0.85, interactive: false },
      ).addTo(layer);
    }

    for (const p of reveal.extraPoints) {
      L.marker([p.lat, p.lng], { icon: dotIcon, interactive: false })
        .bindTooltip(p.label, { permanent: true, direction: 'top', offset: [0, -6], className: 'map-label' })
        .addTo(layer);
    }

    if (reveal.truth) {
      L.marker([reveal.truth.lat, reveal.truth.lng], { icon: truthIcon, interactive: false, zIndexOffset: 500 })
        .bindTooltip(reveal.truth.label, { permanent: true, direction: 'bottom', offset: [0, 12], className: 'map-label map-label--truth' })
        .addTo(layer);
    }
    if (reveal.snapped) {
      L.marker([reveal.snapped.lat, reveal.snapped.lng], { icon: dotIcon, interactive: false, zIndexOffset: 400 })
        .bindTooltip(reveal.snapped.label, { permanent: true, direction: 'bottom', offset: [0, 6], className: 'map-label map-label--truth' })
        .addTo(layer);
    }

    // Frame the interesting bits above the reveal sheet (which is already in the DOM by now).
    const sheet = document.querySelector('.reveal-sheet');
    const bottomInset = sheet ? sheet.getBoundingClientRect().height : 0;
    const focus: L.LatLngExpression[] = [];
    if (pin) focus.push([pin.lat, pin.lng]);
    if (reveal.truth) focus.push([reveal.truth.lat, reveal.truth.lng]);
    if (reveal.snapped) focus.push([reveal.snapped.lat, reveal.snapped.lng]);
    for (const p of reveal.extraPoints) focus.push([p.lat, p.lng]);
    const opts = { paddingTopLeft: [40, 50] as L.PointTuple, paddingBottomRight: [40, bottomInset + 30] as L.PointTuple, duration: 0.9 };
    if (reveal.circleKm && pin) {
      m.flyToBounds(L.latLng(pin.lat, pin.lng).toBounds(reveal.circleKm * 2000 * 2.2), { ...opts, maxZoom: 5 });
    } else if (focus.length >= 2) {
      m.flyToBounds(L.latLngBounds(focus), { ...opts, maxZoom: 4.5 });
    } else if (focus.length === 1) {
      m.flyToBounds(L.latLng(focus[0] as [number, number]).toBounds(2_500_000), { ...opts, maxZoom: 4.5 });
    } else {
      m.flyToBounds(VIEW, opts);
    }
    return () => {
      m.off('moveend', addHeat);
      window.clearTimeout(fallback);
      added = true;
    };
  }, [reveal]);

  return <div ref={el} className={`map ${wildcard ? 'map--wildcard' : ''}`} />;
}
