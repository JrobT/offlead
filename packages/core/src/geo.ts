/** WGS84 point. */
export interface LatLng {
  lat: number;
  lng: number;
}

/** GeoJSON-order position: [lng, lat]. */
export type Position = [lng: number, lat: number];

/** A line as GeoJSON-order positions. */
export type Line = Position[];
