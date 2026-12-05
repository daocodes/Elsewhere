/**
 * Canvas tile layers for a smooth map.
 *
 * Both layers draw into 256px canvas tiles that Leaflet caches and moves with
 * CSS transforms, so panning, zooming and fly-to animations never redraw
 * vector geometry per frame (unlike one big L.canvas renderer, which redraws
 * everything after each move and shows blank edges while dragging).
 */
import L from 'leaflet';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { LatLng } from '../types';

const TILE = 256;
const MAX_LAT = 85.0511;

/** Web Mercator, normalized to [0, 1] world units. */
function project(lng: number, lat: number): [number, number] {
  const φ = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  return [(lng + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + φ / 2)) / Math.PI) / 2];
}

const dpr = () => Math.min(2, window.devicePixelRatio || 1);

function newTile(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  const r = dpr();
  canvas.width = canvas.height = TILE * r;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(r, 0, 0, r, 0, 0);
  return { canvas, ctx };
}

// ---------------------------------------------------------------------------
// Frame-budgeted tile scheduler
// ---------------------------------------------------------------------------
//
// After a zoom or fly-to, Leaflet asks for every visible tile at once. Drawing
// them all synchronously stalls the main thread for a noticeable hitch right
// as the animation lands. Instead, tiles are queued (Leaflet already requests
// them centre-first) and drawn a few per frame within a small time budget, so
// the map keeps animating and fills in progressively.

const FRAME_BUDGET_MS = 6;
interface TileJob {
  tile: HTMLElement;
  draw: () => void;
  done: L.DoneCallback;
}
const queue: TileJob[] = [];
let scheduled = false;

function pump() {
  scheduled = false;
  const start = performance.now();
  while (queue.length) {
    const job = queue.shift()!;
    try {
      job.draw();
      job.done(undefined, job.tile);
    } catch (err) {
      job.done(err as Error, job.tile);
    }
    if (performance.now() - start > FRAME_BUDGET_MS) break;
  }
  if (queue.length) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(pump);
}

function enqueue(job: TileJob) {
  queue.push(job);
  schedule();
}

/** Drop queued work for tiles Leaflet has thrown away. */
function dropQueued(tile: HTMLElement) {
  const i = queue.findIndex((j) => j.tile === tile);
  if (i >= 0) queue.splice(i, 1);
}

/** GridLayer whose tiles are drawn asynchronously through the shared scheduler. */
abstract class ScheduledTileLayer extends L.GridLayer {
  protected abstract drawTile(ctx: CanvasRenderingContext2D, coords: L.Coords): void;

  onAdd(map: L.Map): this {
    super.onAdd(map);
    this.on('tileunload', this.onTileUnload, this);
    return this;
  }

  onRemove(map: L.Map): this {
    super.onRemove(map); // unloads every tile first, which drops their queued work
    this.off('tileunload', this.onTileUnload, this);
    return this;
  }

  private onTileUnload(e: L.TileEvent) {
    dropQueued(e.tile);
  }

  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const { canvas, ctx } = newTile();
    enqueue({ tile: canvas, draw: () => this.drawTile(ctx, coords), done });
    return canvas;
  }
}

/** Tile origin (px) and world size (px) at this tile's zoom. */
function tileFrame(coords: L.Coords) {
  const n = 2 ** coords.z;
  return { scale: TILE * n, ox: coords.x * TILE, oy: coords.y * TILE, n };
}

// ---------------------------------------------------------------------------
// Basemap: polygons (+ optional graticule)
// ---------------------------------------------------------------------------

interface PreparedShape {
  rings: Float64Array[];
  bbox: [number, number, number, number]; // normalized minX, minY, maxX, maxY
}

function prepare(features: Feature<Polygon | MultiPolygon>[]): PreparedShape[] {
  return features.map((f) => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    const rings: Float64Array[] = [];
    for (const poly of polys) {
      for (const ring of poly) {
        const arr = new Float64Array(ring.length * 2);
        ring.forEach(([lng, lat], i) => {
          const [x, y] = project(lng, lat);
          arr[i * 2] = x;
          arr[i * 2 + 1] = y;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        });
        rings.push(arr);
      }
    }
    return { rings, bbox: [minX, minY, maxX, maxY] };
  });
}

export interface VectorStyle {
  fill: string;
  stroke: string | null;
  strokeWidth: number;
  graticule: boolean;
}

export class VectorTileLayer extends ScheduledTileLayer {
  private shapes: PreparedShape[];
  private style: VectorStyle;

  constructor(data: FeatureCollection | Feature<Polygon | MultiPolygon>[], style: VectorStyle, options: L.GridLayerOptions = {}) {
    super({ noWrap: true, keepBuffer: 4, updateWhenZooming: false, ...options });
    const features = (Array.isArray(data) ? data : data.features) as Feature<Polygon | MultiPolygon>[];
    this.shapes = prepare(features.filter((f) => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')));
    this.style = style;
  }

  protected drawTile(ctx: CanvasRenderingContext2D, coords: L.Coords) {
    const { scale, ox, oy, n } = tileFrame(coords);
    const pad = 2 / scale;
    const tx0 = coords.x / n - pad, ty0 = coords.y / n - pad, tx1 = (coords.x + 1) / n + pad, ty1 = (coords.y + 1) / n + pad;
    const s = this.style;

    if (s.graticule) drawGraticule(ctx, scale, ox, oy);

    ctx.fillStyle = s.fill;
    ctx.lineJoin = 'round';
    if (s.stroke) {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.strokeWidth;
    }
    for (const shape of this.shapes) {
      const [x0, y0, x1, y1] = shape.bbox;
      if (x1 < tx0 || x0 > tx1 || y1 < ty0 || y0 > ty1) continue;
      ctx.beginPath();
      for (const r of shape.rings) {
        const len = r.length;
        let lx = r[0] * scale - ox;
        let ly = r[1] * scale - oy;
        ctx.moveTo(lx, ly);
        // Skip vertices closer than ~0.7px to the last drawn one: a free level-of-detail at low zooms.
        for (let i = 2; i < len; i += 2) {
          const px = r[i] * scale - ox;
          const py = r[i + 1] * scale - oy;
          if (i < len - 2 && Math.abs(px - lx) + Math.abs(py - ly) < 0.7) continue;
          ctx.lineTo(px, py);
          lx = px;
          ly = py;
        }
        ctx.closePath();
      }
      ctx.fill('evenodd');
      if (s.stroke) ctx.stroke();
    }
  }
}

function drawGraticule(ctx: CanvasRenderingContext2D, scale: number, ox: number, oy: number) {
  ctx.save();
  ctx.strokeStyle = 'rgba(138, 167, 163, 0.45)';
  ctx.lineWidth = 0.7;
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  for (let lng = -150; lng <= 180; lng += 30) {
    const x = project(lng, 0)[0] * scale - ox;
    ctx.moveTo(x, -oy);
    ctx.lineTo(x, scale - oy);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    if (lat === 0) continue;
    const y = project(0, lat)[1] * scale - oy;
    ctx.moveTo(-ox, y);
    ctx.lineTo(scale - ox, y);
  }
  ctx.stroke();
  // Equator: solid and a touch stronger.
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(138, 167, 163, 0.6)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  const ey = project(0, 0)[1] * scale - oy;
  ctx.moveTo(-ox, ey);
  ctx.lineTo(scale - ox, ey);
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Heatmap: thousands of soft dots in one layer
// ---------------------------------------------------------------------------

const spriteCache = new Map<string, HTMLCanvasElement>();
function sprite(radius: number, rgb: string): HTMLCanvasElement {
  const key = `${radius}:${rgb}:${dpr()}`;
  let c = spriteCache.get(key);
  if (c) return c;
  const r = dpr();
  c = document.createElement('canvas');
  c.width = c.height = radius * 2 * r;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(radius * r, radius * r, 0, radius * r, radius * r, radius * r);
  g.addColorStop(0, `rgba(${rgb}, 0.26)`);
  g.addColorStop(0.55, `rgba(${rgb}, 0.12)`);
  g.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  spriteCache.set(key, c);
  return c;
}

export class HeatTileLayer extends ScheduledTileLayer {
  private xs: Float64Array;
  private ys: Float64Array;
  private radius: number;

  constructor(points: LatLng[], options: L.GridLayerOptions & { radius?: number } = {}) {
    super({ noWrap: true, keepBuffer: 4, updateWhenZooming: false, ...options });
    this.radius = options.radius ?? 9;
    this.xs = new Float64Array(points.length);
    this.ys = new Float64Array(points.length);
    points.forEach((p, i) => {
      const [x, y] = project(p.lng, p.lat);
      this.xs[i] = x;
      this.ys[i] = y;
    });
  }

  protected drawTile(ctx: CanvasRenderingContext2D, coords: L.Coords) {
    const { scale, ox, oy } = tileFrame(coords);
    // Dots grow a little as you zoom in so clusters stay readable.
    const r = Math.round(this.radius * Math.min(1.8, 1 + coords.z * 0.12));
    const img = sprite(r, '212, 87, 47');
    for (let i = 0; i < this.xs.length; i++) {
      const px = this.xs[i] * scale - ox;
      const py = this.ys[i] * scale - oy;
      if (px < -r || py < -r || px > TILE + r || py > TILE + r) continue;
      ctx.drawImage(img, px - r, py - r, r * 2, r * 2);
    }
  }
}
