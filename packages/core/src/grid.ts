import type { LatLng } from './geo';

/**
 * Loop requests name a grid square of about 500 m, never the walker's position
 * (decision 67): the Worker plans around the square's centre and the app starts
 * each loop at its point nearest the walker.
 *
 * Fixed steps in degrees keep the squares the same for every client, so loops
 * can be cached per square. 0.0045° of latitude is 500 m; 0.0075° of longitude
 * is 460–530 m across Great Britain (50° to 58° N).
 */
export const GRID_LAT_DEG = 0.0045;
export const GRID_LNG_DEG = 0.0075;

/** A grid square by column (x, from longitude) and row (y, from latitude). */
export interface GridCell {
  x: number;
  y: number;
}

/** The square a point is in. */
export function cellOf(point: LatLng): GridCell {
  return { x: Math.floor(point.lng / GRID_LNG_DEG), y: Math.floor(point.lat / GRID_LAT_DEG) };
}

/** The centre of a square. */
export function cellCentre(cell: GridCell): LatLng {
  return { lat: (cell.y + 0.5) * GRID_LAT_DEG, lng: (cell.x + 0.5) * GRID_LNG_DEG };
}

/** A stable text key for a square, for caches: `x,y`. */
export function cellKey(cell: GridCell): string {
  return `${cell.x},${cell.y}`;
}
