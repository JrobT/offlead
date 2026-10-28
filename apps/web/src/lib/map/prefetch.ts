// Contract stub (Orchestrator). T14 implements tile prefetch for the loop's
// bounding box so the map works offline mid-walk. T12 calls it when a walk
// starts; it must never throw or block recording.
import type { Loop } from '@offlead/core';

export async function prefetchLoopTiles(loop: Loop): Promise<void> {
  void loop;
}
