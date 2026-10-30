// England's open access land (T41), read from `access-gb.pmtiles` like the dog pins: HTTP range
// requests through the Worker's `GET /data/:file` (never the bucket), decoded with core, and kept
// in the same small tile cache. Only the loops screen imports this, so it is not in the first
// load.
//
// It never throws for a bad archive or a failed request: no access-land data is a normal state
// (no config, outside England, offline with the tiles not held), and the loop shows no banner and
// no claim. Only an abort rejects.
import { accessLandFromTile, type AccessLandFeature, type BBox } from '@offlead/core';
import type { DogDataUrls } from './config';
import { pmtilesSource, readTiles, type LoadDogDataOptions } from './load';

/**
 * The open access land polygons in an area, from the tiles that cover it. Nothing about the area
 * goes anywhere but a range request for the archive's tiles, which the Worker answers without
 * logging the range (docs/audits/privacy.md): the loop itself never leaves the phone for this.
 */
export async function loadAccessLand(
  bbox: BBox,
  urls: DogDataUrls | null,
  options: LoadDogDataOptions = {},
): Promise<AccessLandFeature[]> {
  if (!urls) return [];
  const open = options.open ?? pmtilesSource;
  const { signal } = options;
  const parts = await open(urls.access)
    .then((source) =>
      readTiles<AccessLandFeature[]>(urls.access, source, bbox, accessLandFromTile, [], signal),
    )
    .catch((): AccessLandFeature[][] => []);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return parts.flat();
}
