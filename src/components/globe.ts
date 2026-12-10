/**
 * A spinnable orthographic globe drawn on one canvas, with HTML markers on top.
 *
 * Drag to spin (with inertia), wheel / pinch / buttons to zoom, tap to pick.
 * Land is pre-simplified into a few levels of detail so a full redraw per frame
 * stays cheap while spinning; the full-detail outlines are used when zoomed in.
 */
import { geoArea, geoCentroid, geoCircle, geoDistance, geoGraticule10, geoInterpolate, geoOrthographic, geoPath } from 'd3-geo';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import type { LatLng, RevealData } from '../types';

const R_EARTH_KM = 6371;
const DEG = Math.PI / 180;
const MIN_ZOOM = 0.8;
const MAX_ZOOM = 40;
/** Largest zoom the reveal camera will choose on its own (players can go further). */
const MAX_REVEAL_ZOOM = 9;
/** Simplification tolerances (degrees) for the land levels of detail; 0 = full detail. */
const LOD_TOLERANCES = [0.6, 0.25, 0.1, 0];

export interface LandStyle {
  fill: string;
  stroke: string | null;
  strokeWidth: number;
  graticule: boolean;
  ocean: string;
}

// ---------------------------------------------------------------------------
// Land preparation
// ---------------------------------------------------------------------------

/** One polygon (outer ring + holes), culled and drawn on its own. */
interface PreparedPart {
  /** Rings (lng/lat) per LOD level; null when the polygon collapses at that level. */
  lods: (Position[][] | null)[];
  /** The same rings as flat xyz unit vectors, for the fast unclipped path. */
  xyz: (Float64Array[] | null)[];
  /** Bounding cap: centre unit vector and angular radius. */
  centre: [number, number, number];
  radius: number;
}

export interface PreparedLand {
  parts: PreparedPart[];
}

function unit(lng: number, lat: number): [number, number, number] {
  const λ = lng * DEG, φ = lat * DEG;
  return [Math.cos(φ) * Math.cos(λ), Math.cos(φ) * Math.sin(λ), Math.sin(φ)];
}

/** d3-geo wants clockwise exterior rings (spherical winding); GeoJSON files usually carry the opposite. */
function rewind(poly: Position[][]): Position[][] {
  return geoArea({ type: 'Polygon', coordinates: poly }) > 2 * Math.PI ? poly.map((r) => [...r].reverse()) : poly;
}

function simplifyRing(ring: Position[], tol: number): Position[] | null {
  if (tol === 0) return ring;
  const out: Position[] = [ring[0]];
  let [lx, ly] = ring[0];
  for (let i = 1; i < ring.length - 1; i++) {
    const [x, y] = ring[i];
    if (Math.abs(x - lx) + Math.abs(y - ly) < tol) continue;
    out.push(ring[i]);
    lx = x;
    ly = y;
  }
  out.push(ring[ring.length - 1]);
  return out.length >= 4 ? out : null;
}

export function prepareLand(data: FeatureCollection | Feature[]): PreparedLand {
  const feats = (Array.isArray(data) ? data : data.features).filter(
    (f): f is Feature<Polygon | MultiPolygon> => !!f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'),
  );
  const parts: PreparedPart[] = [];
  for (const f of feats) {
    for (const raw of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const poly = rewind(raw);
      const lods = LOD_TOLERANCES.map((tol) => {
        const outer = simplifyRing(poly[0], tol);
        if (!outer) return null;
        const rings = [outer];
        for (const hole of poly.slice(1)) {
          const h = simplifyRing(hole, tol);
          if (h) rings.push(h);
        }
        // Simplifying a sliver can flip its winding, which would flood the whole globe.
        if (tol > 0 && geoArea({ type: 'Polygon', coordinates: rings }) > 2 * Math.PI) return null;
        return rings;
      });
      const xyz = lods.map((rings) =>
        rings
          ? rings.map((ring) => {
              const a = new Float64Array(ring.length * 3);
              ring.forEach(([lng, lat], i) => a.set(unit(lng, lat), i * 3));
              return a;
            })
          : null,
      );
      const [clng, clat] = geoCentroid({ type: 'Polygon', coordinates: poly });
      let radius = 0;
      for (const [lng, lat] of poly[0]) radius = Math.max(radius, geoDistance([clng, clat], [lng, lat]));
      parts.push({ lods, xyz, centre: unit(clng, clat), radius });
    }
  }
  return { parts };
}

/**
 * Canvas-path proxy that drops vertices closer than `minPx` to the last one
 * drawn: a free screen-space level of detail on top of the LOD levels.
 */
class ThinPath {
  private lx = 0;
  private ly = 0;
  constructor(
    private ctx: CanvasRenderingContext2D,
    private minPx: number,
  ) {}
  moveTo(x: number, y: number) {
    this.ctx.moveTo(x, y);
    this.lx = x;
    this.ly = y;
  }
  lineTo(x: number, y: number) {
    if (Math.abs(x - this.lx) + Math.abs(y - this.ly) < this.minPx) return;
    this.ctx.lineTo(x, y);
    this.lx = x;
    this.ly = y;
  }
  closePath() {
    this.ctx.closePath();
  }
  arc(x: number, y: number, r: number, a0: number, a1: number) {
    this.ctx.arc(x, y, r, a0, a1);
  }
}

// ---------------------------------------------------------------------------
// Markers (HTML on top of the canvas)
// ---------------------------------------------------------------------------

interface Marker {
  el: HTMLElement;
  v: [number, number, number];
  ll: LatLng;
}

function el(html: string, className: string, z: number): HTMLElement {
  const d = document.createElement('div');
  d.className = `globe-marker ${className}`;
  d.style.zIndex = String(z);
  d.innerHTML = html;
  return d;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

interface Camera {
  lng: number;
  lat: number;
  zoom: number;
  /** Shift of the globe's centre, px (keeps reveal points clear of the reveal sheet). */
  offsetX: number;
  offsetY: number;
}

interface Flight {
  from: Camera;
  to: Camera;
  start: number;
  duration: number;
  interp: (t: number) => [number, number];
  hop: number;
  onEnd?: () => void;
}

const EQUATOR: GeoJSON.LineString = { type: 'LineString', coordinates: Array.from({ length: 145 }, (_, i) => [-180 + i * 2.5, 0]) };

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// ---------------------------------------------------------------------------
// Globe
// ---------------------------------------------------------------------------

export class Globe {
  private ctx: CanvasRenderingContext2D;
  // No adaptive resampling: land outlines are already dense, and it was most of the
  // per-frame cost. The few long lines (equator, circles) are densified up front.
  private projection = geoOrthographic().clipAngle(90).precision(0);
  private path = geoPath(this.projection);
  private w = 0;
  private h = 0;
  private dpr = 1;
  private cam: Camera = { lng: 5, lat: 22, zoom: 1, offsetX: 0, offsetY: 0 };

  private land: PreparedLand | null = null;
  private style: LandStyle;
  private pin: Marker | null = null;
  private markers: Marker[] = [];
  private reveal: { data: RevealData; pin: LatLng | null } | null = null;
  private heat: Float64Array | null = null;
  private heatAlpha = 0;
  private heatFadeStart = 0;
  private heatSprite: HTMLCanvasElement | null = null;

  private interactive = false;
  private autoSpin = true;
  private flight: Flight | null = null;
  private velocity = { x: 0, y: 0 };
  private frame = 0;
  private lastTick = 0;
  private ro: ResizeObserver;

  // Pointer state
  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: { startX: number; startY: number; startT: number; moved: boolean; multi: boolean; pinchDist: number; pinchZoom: number } | null = null;
  private samples: { x: number; y: number; t: number }[] = [];

  constructor(
    private canvas: HTMLCanvasElement,
    private overlay: HTMLElement,
    style: LandStyle,
    private onPick: (ll: LatLng) => void,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.style = style;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.overlay.replaceChildren();
  }

  // ---- public API ----------------------------------------------------------

  setLand(land: PreparedLand | null, style: LandStyle) {
    this.land = land;
    this.style = style;
    this.invalidate();
  }

  setInteractive(on: boolean) {
    this.interactive = on;
    // Hold the globe still while the player is choosing; drift gently otherwise.
    this.autoSpin = !on && !this.reveal;
    this.invalidate();
  }

  setPin(ll: LatLng | null) {
    this.pin?.el.remove();
    this.pin = null;
    if (ll) {
      this.pin = { el: el('<div class="pin"><span></span></div>', 'globe-marker--pin', 4), v: unit(ll.lng, ll.lat), ll };
      this.overlay.append(this.pin.el);
    }
    this.invalidate();
  }

  /**
   * Show (or clear) the reveal overlay and fly the camera to frame it, keeping
   * clear of the reveal sheet (`inset`: px it covers along the bottom or right edge).
   */
  setReveal(data: RevealData | null, pin: LatLng | null, inset: { bottom: number; right: number } = { bottom: 0, right: 0 }) {
    for (const m of this.markers) m.el.remove();
    this.markers = [];
    this.heat = null;
    this.heatAlpha = 0;
    this.reveal = data ? { data, pin } : null;

    if (!data) {
      this.autoSpin = !this.interactive;
      this.flyTo({ lng: this.cam.lng, lat: 22, zoom: 1, offsetX: 0, offsetY: 0 }, 700);
      return;
    }
    this.autoSpin = false;
    this.velocity = { x: 0, y: 0 };

    const add = (html: string, cls: string, z: number, p: LatLng) => {
      const m = { el: el(html, cls, z), v: unit(p.lng, p.lat), ll: p };
      this.overlay.append(m.el);
      this.markers.push(m);
    };
    for (const p of data.extraPoints) add(`<div class="dot"></div><div class="map-label map-label--above">${escapeHtml(p.label)}</div>`, 'globe-marker--dot', 2, p);
    if (data.snapped)
      add(`<div class="dot"></div><div class="map-label map-label--truth map-label--below">${escapeHtml(data.snapped.label)}</div>`, 'globe-marker--dot', 3, data.snapped);
    if (data.truth)
      add(`<div class="truth">★</div><div class="map-label map-label--truth map-label--below-far">${escapeHtml(data.truth.label)}</div>`, 'globe-marker--truth', 5, data.truth);

    if (data.heat.length) {
      const h = new Float64Array(data.heat.length * 3);
      data.heat.forEach((p, i) => h.set(unit(p.lng, p.lat), i * 3));
      this.heat = h;
    }

    // ---- frame the interesting points ----
    const focus: LatLng[] = [];
    if (pin) focus.push(pin);
    if (data.truth) focus.push(data.truth);
    if (data.snapped) focus.push(data.snapped);
    focus.push(...data.extraPoints);
    const top = 50;
    const avail = Math.max(80, Math.min(this.w - inset.right - 80, this.h - top - inset.bottom - 30) / 2);
    const offsetX = -inset.right / 2;
    const offsetY = (top - inset.bottom) / 2;
    const base = this.baseRadius();

    let target: Camera;
    if (data.circleKm && pin) {
      const ang = Math.min(Math.PI / 2, (data.circleKm * 1.15) / R_EARTH_KM);
      target = { lng: pin.lng, lat: pin.lat, zoom: this.clampReveal(avail / Math.sin(ang) / base), offsetX, offsetY };
    } else if (focus.length) {
      const [lng, lat] = centreOf(focus);
      const spread = Math.max(0.2, ...focus.map((p) => geoDistance([lng, lat], [p.lng, p.lat])));
      const zoom = spread > 1.35 ? avail / base : this.clampReveal((avail * 0.92) / Math.sin(spread) / base);
      target = { lng, lat, zoom, offsetX, offsetY };
    } else {
      target = { ...this.cam, zoom: 1, offsetX, offsetY };
    }
    // The crowd heatmap fades in once the camera settles, which reads as a reveal.
    this.flyTo(target, 950, () => {
      this.heatFadeStart = performance.now();
      this.invalidate();
    });
  }

  zoomBy(factor: number) {
    const to = { ...this.cam, zoom: clamp(this.cam.zoom * factor, MIN_ZOOM, MAX_ZOOM) };
    this.flyTo(to, 250);
  }

  /** Dev helper: pick a lat/lng as if the player had tapped it. */
  pickAt(ll: LatLng) {
    if (this.interactive) this.onPick(ll);
  }

  // ---- camera ----------------------------------------------------------------

  private baseRadius() {
    return Math.max(60, Math.min(this.w * 0.46, this.h * 0.42));
  }

  private clampReveal(z: number) {
    return clamp(z, 1, MAX_REVEAL_ZOOM);
  }

  private flyTo(to: Camera, duration: number, onEnd?: () => void) {
    const from = { ...this.cam };
    const angle = geoDistance([from.lng, from.lat], [to.lng, to.lat]);
    this.flight = {
      from,
      to,
      start: performance.now(),
      duration: duration * (angle > 1 ? 1.25 : 1),
      interp: geoInterpolate([from.lng, from.lat], [to.lng, to.lat]),
      // Pull back a little mid-flight on long hops, like a plane climbing.
      hop: angle > 0.5 ? Math.min(0.7, angle * 0.35) : 0,
      onEnd,
    };
    this.velocity = { x: 0, y: 0 };
    this.invalidate();
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.w = r.width;
    this.h = r.height;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.heatSprite = null;
    this.invalidate();
  }

  private invalidate() {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = 0;
    const dt = this.lastTick ? Math.min(64, now - this.lastTick) : 16;
    this.lastTick = now;
    let animating = false;

    if (this.flight) {
      const f = this.flight;
      const t = Math.min(1, (now - f.start) / f.duration);
      const e = easeInOut(t);
      const [lng, lat] = f.interp(e);
      const logZ = Math.log(f.from.zoom) + (Math.log(f.to.zoom) - Math.log(f.from.zoom)) * e - f.hop * Math.sin(Math.PI * e);
      this.cam = {
        lng,
        lat,
        zoom: Math.exp(logZ),
        offsetX: f.from.offsetX + (f.to.offsetX - f.from.offsetX) * e,
        offsetY: f.from.offsetY + (f.to.offsetY - f.from.offsetY) * e,
      };
      if (t >= 1) {
        this.flight = null;
        f.onEnd?.();
      } else animating = true;
    } else if (!this.gesture && (Math.abs(this.velocity.x) > 0.005 || Math.abs(this.velocity.y) > 0.005)) {
      this.panBy(this.velocity.x * dt, this.velocity.y * dt);
      const decay = Math.pow(0.94, dt / 16);
      this.velocity.x *= decay;
      this.velocity.y *= decay;
      animating = true;
    } else if (this.autoSpin && !this.gesture) {
      this.cam.lng += dt * 0.004;
      animating = true;
    }

    if (this.heat && this.heatFadeStart && this.heatAlpha < 1) {
      this.heatAlpha = Math.min(1, (now - this.heatFadeStart) / 500);
      animating = true;
    }

    this.draw(!!this.gesture || animating);
    if (animating) this.invalidate();
    else this.lastTick = 0;
  };

  private panBy(dx: number, dy: number) {
    const degPerPx = 1 / (this.scale() * DEG);
    this.cam.lng = wrap(this.cam.lng - dx * degPerPx);
    this.cam.lat = clamp(this.cam.lat + dy * degPerPx, -85, 85);
  }

  private scale() {
    return this.baseRadius() * this.cam.zoom;
  }

  // ---- drawing -----------------------------------------------------------------

  private draw(moving: boolean) {
    const { ctx, w, h, dpr } = this;
    const scale = this.scale();
    const cx = w / 2 + this.cam.offsetX, cy = h / 2 + this.cam.offsetY;
    this.projection.scale(scale).translate([cx, cy]).rotate([-this.cam.lng, -this.cam.lat]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const s = this.style;
    const path = this.path.context(ctx);

    // Soft drop shadow under the sphere.
    ctx.save();
    ctx.shadowColor = 'rgba(43, 33, 24, 0.28)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, scale, 0, 2 * Math.PI);
    ctx.fillStyle = s.ocean;
    ctx.fill();
    ctx.restore();

    if (s.graticule) {
      ctx.beginPath();
      path(geoGraticule10());
      ctx.strokeStyle = 'rgba(120, 155, 150, 0.35)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.beginPath();
      path(EQUATOR);
      ctx.strokeStyle = 'rgba(120, 155, 150, 0.6)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    if (this.land) {
      // Pick the coarsest level whose error stays under ~1px (~2px while moving).
      const pxPerDeg = scale * DEG;
      const maxErr = moving ? 2 : 0.8;
      let lod = LOD_TOLERANCES.length - 1;
      for (let i = 0; i < LOD_TOLERANCES.length; i++) {
        if (LOD_TOLERANCES[i] * pxPerDeg <= maxErr) {
          lod = i;
          break;
        }
      }
      const c = unit(this.cam.lng, this.cam.lat);
      const thin = new ThinPath(ctx, moving ? 1 : 0.6);
      const landPath = this.path.context(thin as unknown as CanvasRenderingContext2D);
      // View-space rows for the fast path (see rotation()): screen x = y′, screen y = −z′.
      const λ = -this.cam.lng * DEG, φ = -this.cam.lat * DEG;
      const cl = Math.cos(λ), sl = Math.sin(λ), cp = Math.cos(φ), sp = Math.sin(φ);
      const zx = cl * sp, zy = -sl * sp;
      ctx.beginPath();
      for (const part of this.land.parts) {
        const ang = Math.acos(clamp(c[0] * part.centre[0] + c[1] * part.centre[1] + c[2] * part.centre[2], -1, 1));
        if (ang - part.radius > Math.PI / 2) continue; // entirely on the far side
        if (ang + part.radius < Math.PI / 2 - 0.01) {
          // Entirely on the near side: no clipping needed, so skip d3's stream.
          const rings = part.xyz[lod];
          if (!rings) continue;
          for (const r of rings) {
            for (let i = 0; i < r.length; i += 3) {
              const x = cx + (r[i] * sl + r[i + 1] * cl) * scale;
              const y = cy - (r[i] * zx + r[i + 1] * zy + r[i + 2] * cp) * scale;
              if (i === 0) thin.moveTo(x, y);
              else thin.lineTo(x, y);
            }
            thin.closePath();
          }
        } else {
          const rings = part.lods[lod];
          if (rings) landPath({ type: 'Polygon', coordinates: rings });
        }
      }
      this.path.context(ctx);
      ctx.fillStyle = s.fill;
      ctx.fill('evenodd');
      if (s.stroke) {
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = s.strokeWidth;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }

    // Shading: lit from the upper left, darker toward the limb.
    const g = ctx.createRadialGradient(cx - scale * 0.35, cy - scale * 0.4, scale * 0.1, cx, cy, scale);
    g.addColorStop(0, 'rgba(255, 252, 240, 0.22)');
    g.addColorStop(0.6, 'rgba(255, 252, 240, 0)');
    g.addColorStop(1, 'rgba(60, 50, 35, 0.16)');
    ctx.beginPath();
    ctx.arc(cx, cy, scale, 0, 2 * Math.PI);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(43, 33, 24, 0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (this.reveal) this.drawReveal(scale, cx, cy);
    this.placeMarkers(cx, cy, scale);
  }

  private drawReveal(scale: number, cx: number, cy: number) {
    const { ctx } = this;
    const path = this.path;
    const { data, pin } = this.reveal!;

    if (this.heat && this.heatAlpha > 0) {
      const r = Math.round(9 * clamp(Math.sqrt(scale / 350), 1, 1.8));
      if (!this.heatSprite || this.heatSprite.width !== r * 2 * this.dpr) this.heatSprite = heatSprite(r, this.dpr);
      const rot = rotation(this.cam.lng, this.cam.lat);
      ctx.globalAlpha = this.heatAlpha;
      const h = this.heat;
      for (let i = 0; i < h.length; i += 3) {
        // Rotate into view space: x toward the viewer, y right, z up.
        const [x, y, z] = rot(h[i], h[i + 1], h[i + 2]);
        if (x <= 0.02) continue;
        ctx.drawImage(this.heatSprite, cx + y * scale - r, cy - z * scale - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
    }

    if (data.circleKm && pin) {
      ctx.beginPath();
      path(geoCircle().center([pin.lng, pin.lat]).radius(data.circleKm / R_EARTH_KM / DEG).precision(1)());
      ctx.fillStyle = 'rgba(31, 111, 120, 0.08)';
      ctx.fill();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = '#1f6f78';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.lineCap = 'round';
    for (const line of data.lines) {
      ctx.beginPath();
      for (const part of line.points) path({ type: 'LineString', coordinates: part.map((p) => [p.lng, p.lat]) });
      if (line.kind === 'guess') {
        ctx.setLineDash([2, 7]);
        ctx.strokeStyle = '#2b2118';
        ctx.lineWidth = 2.5;
      } else {
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(194, 73, 43, 0.85)';
        ctx.lineWidth = 3;
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  private placeMarkers(cx: number, cy: number, scale: number) {
    const rot = rotation(this.cam.lng, this.cam.lat);
    const place = (m: Marker) => {
      const [x, y, z] = rot(...m.v);
      const visible = x > 0.03;
      m.el.style.visibility = visible ? 'visible' : 'hidden';
      if (visible) m.el.style.transform = `translate(${(cx + y * scale).toFixed(1)}px, ${(cy - z * scale).toFixed(1)}px)`;
    };
    for (const m of this.markers) place(m);
    if (this.pin) place(this.pin);
  }

  // ---- input ---------------------------------------------------------------------

  private onDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.flight = null;
    this.velocity = { x: 0, y: 0 };
    this.autoSpin = false;
    if (this.pointers.size === 1) {
      this.gesture = { startX: e.clientX, startY: e.clientY, startT: performance.now(), moved: false, multi: false, pinchDist: 0, pinchZoom: 1 };
      this.samples = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
    } else if (this.gesture && this.pointers.size === 2) {
      this.gesture.multi = true;
      this.gesture.pinchDist = this.pinchDistance();
      this.gesture.pinchZoom = this.cam.zoom;
    }
    this.canvas.classList.add('is-dragging');
  };

  private onMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev || !this.gesture) return;
    const g = this.gesture;
    if (this.pointers.size >= 2) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const d = this.pinchDistance();
      if (g.pinchDist > 0) this.cam.zoom = clamp((g.pinchZoom * d) / g.pinchDist, MIN_ZOOM, MAX_ZOOM);
      this.invalidate();
      return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > 6) g.moved = true;
    if (!g.moved) return;
    this.panBy(dx, dy);
    const now = performance.now();
    this.samples.push({ x: e.clientX, y: e.clientY, t: now });
    while (this.samples.length > 2 && now - this.samples[0].t > 80) this.samples.shift();
    this.invalidate();
  };

  private onUp = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (this.pointers.size > 0) {
      // Lifting one finger of a pinch: carry on as a fresh drag from the remaining one.
      const [p] = this.pointers.values();
      this.samples = [{ x: p.x, y: p.y, t: performance.now() }];
      g.pinchDist = 0;
      return;
    }
    this.gesture = null;
    this.canvas.classList.remove('is-dragging');
    if (e.type === 'pointercancel') return this.invalidate();

    if (!g.moved && !g.multi && performance.now() - g.startT < 600) {
      this.tap(e);
    } else if (g.moved && !g.multi) {
      const s0 = this.samples[0], s1 = this.samples[this.samples.length - 1];
      const dt = s1.t - s0.t;
      if (dt > 0 && performance.now() - s1.t < 60) this.velocity = { x: (s1.x - s0.x) / dt, y: (s1.y - s0.y) / dt };
    }
    this.invalidate();
  };

  private tap(e: PointerEvent) {
    if (!this.interactive) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const scale = this.scale();
    const cx = this.w / 2 + this.cam.offsetX, cy = this.h / 2 + this.cam.offsetY;
    if (Math.hypot(x - cx, y - cy) > scale) return; // tapped space
    this.projection.scale(scale).translate([cx, cy]).rotate([-this.cam.lng, -this.cam.lat]);
    const ll = this.projection.invert!([x, y]);
    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return;
    this.onPick({ lat: ll[1], lng: wrap(ll[0]) });
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.flight = null;
    this.autoSpin = false;
    const unitPx = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    this.cam.zoom = clamp(this.cam.zoom * Math.exp((-e.deltaY * unitPx) / 500), MIN_ZOOM, MAX_ZOOM);
    this.invalidate();
  };

  private pinchDistance() {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function wrap(lng: number) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/** Rotation taking world unit vectors into view space with (lng, lat) facing the viewer (+x). */
function rotation(lng: number, lat: number) {
  const cl = Math.cos(-lng * DEG), sl = Math.sin(-lng * DEG);
  const cp = Math.cos(-lat * DEG), sp = Math.sin(-lat * DEG);
  return (x: number, y: number, z: number): [number, number, number] => {
    // Spin about z by −lng, then tilt about y by −lat.
    const x1 = x * cl - y * sl;
    const y1 = x * sl + y * cl;
    return [x1 * cp - z * sp, y1, x1 * sp + z * cp];
  };
}

/** Spherical mean of some points (falls back to the first when they cancel out). */
function centreOf(points: LatLng[]): [number, number] {
  let x = 0, y = 0, z = 0;
  for (const p of points) {
    const v = unit(p.lng, p.lat);
    x += v[0];
    y += v[1];
    z += v[2];
  }
  const n = Math.hypot(x, y, z);
  if (n < 1e-6) return [points[0].lng, points[0].lat];
  return [Math.atan2(y, x) / DEG, Math.asin(z / n) / DEG];
}

function heatSprite(radius: number, dpr: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = radius * 2 * dpr;
  const ctx = c.getContext('2d')!;
  const R = radius * dpr;
  const g = ctx.createRadialGradient(R, R, 0, R, R, R);
  g.addColorStop(0, 'rgba(212, 87, 47, 0.26)');
  g.addColorStop(0.55, 'rgba(212, 87, 47, 0.12)');
  g.addColorStop(1, 'rgba(212, 87, 47, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

