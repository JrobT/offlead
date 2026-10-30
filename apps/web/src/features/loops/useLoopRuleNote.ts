import { bboxOfLines, ruleExposure, ruleNote, type Loop } from '@offlead/core';
import { useEffect, useState } from 'react';
import { configuredDogData } from '../../lib/dogData/config';
import { loadDogData } from '../../lib/dogData/load';
import { decodeLoopLine } from './polyline';

/** Margin round the loop when reading the tiles that hold its rules (m). */
const MARGIN_M = 20;

/**
 * What the mapped dog rules say about a loop (T38): `lead` when part of it is on ground or a way
 * that OSM marks `dog=leashed`, `conditions` when it is `dog:conditional`, otherwise null. It is
 * read from the same dog-data tiles the ranking used (the phone keeps them), so it works offline
 * once they are held, and says nothing (null) where there are none: no data is not "no rule".
 *
 * Not stored on the loop: `Loop` is a saved record, and a rule can change with the next weekly
 * build, so the note is worked out when the loop is shown.
 */
export function useLoopRuleNote(loop: Loop | null): 'lead' | 'conditions' | null {
  const id = loop?.id ?? null;
  const geometry = loop?.geometry ?? null;
  const [result, setResult] = useState<{
    id: string | null;
    note: 'lead' | 'conditions' | null;
  }>({ id: null, note: null });

  useEffect(() => {
    if (!id || !geometry) return;
    const urls = configuredDogData();
    if (!urls) return;
    const line = decodeLoopLine(geometry);
    if (line.length < 2) return;
    const controller = new AbortController();
    loadDogData(bboxOfLines([line], MARGIN_M), urls, { signal: controller.signal }).then(
      (dog) => setResult({ id, note: ruleNote(ruleExposure(line, dog.rules)) }),
      () => undefined,
    );
    return () => controller.abort();
  }, [id, geometry]);

  return result.id === id ? result.note : null;
}
