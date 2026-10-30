import { accessLandMetres, bboxOfLines, crossesAccessLand, type Loop } from '@offlead/core';
import { useEffect, useState } from 'react';
import { loadAccessLand } from '../../lib/dogData/access';
import { configuredDogData } from '../../lib/dogData/config';
import { decodeLoopLine } from './polyline';

/** Margin round the loop when reading the tiles that hold the land (m). */
const MARGIN_M = 20;

/**
 * Whether a loop crosses England's open access land (T41): at least ACCESS_LAND_MIN_M (about
 * 100 m) of it is inside. Worked out on the phone from the access-land tiles (the same dog-data
 * path as the pins, through `GET /data/:file`); the loop itself is never sent anywhere (decision
 * 67). False until the tiles arrive, and wherever there are none (no config, offline without
 * them, outside England): no data is never read as "no lead rule", and the card then says
 * nothing about it.
 *
 * Not stored on the loop: `Loop` is a saved record, and the layer is rebuilt now and then, so it
 * is worked out when the loop is shown (like `useLoopRuleNote`).
 */
export function useAccessLand(loop: Loop | null): boolean {
  const id = loop?.id ?? null;
  const geometry = loop?.geometry ?? null;
  const [result, setResult] = useState<{ id: string | null; crosses: boolean }>({
    id: null,
    crosses: false,
  });

  useEffect(() => {
    if (!id || !geometry) return;
    const urls = configuredDogData();
    if (!urls) return;
    const line = decodeLoopLine(geometry);
    if (line.length < 2) return;
    const controller = new AbortController();
    loadAccessLand(bboxOfLines([line], MARGIN_M), urls, { signal: controller.signal }).then(
      (land) => setResult({ id, crosses: crossesAccessLand(accessLandMetres(line, land)) }),
      () => undefined,
    );
    return () => controller.abort();
  }, [id, geometry]);

  return result.id === id ? result.crosses : false;
}
