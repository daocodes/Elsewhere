/** Little plane silhouette pointing right (+x), centered on (12, 12). */
export const PLANE_PATH =
  'M22 12 L20 11 L14 11 L9 3 L7 3 L10 11 L5 11 L3.5 8 L2.5 8 L3.5 12 L2.5 16 L3.5 16 L5 13 L10 13 L7 21 L9 21 L14 13 L20 13 Z';

export function PlaneIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="plane-icon">
      <path d={PLANE_PATH} fill="currentColor" />
    </svg>
  );
}
