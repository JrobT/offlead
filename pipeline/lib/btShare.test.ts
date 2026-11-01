import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAreaFiles, type BtSectorsFile } from './postcodes';

// The ODbL share: the derived Northern Ireland database is public at /pc/<release>/BT.json,
// served from the brand site's public/ folder (docs/runbook.md, "Postcode data").
const PC = join(import.meta.dirname, '../../apps/web/brand/public/pc');
const BT_SECTORS = join(import.meta.dirname, '../data/bt-sectors.json');

describe('the public BT.json (ODbL share)', () => {
  it('is in the brand site and matches what the postcode build writes from bt-sectors.json', () => {
    const releases = readdirSync(PC, { withFileTypes: true }).filter((d) => d.isDirectory());
    expect(releases.length).toBe(1);
    const shared = readFileSync(join(PC, releases[0]!.name, 'BT.json'), 'utf8');
    const bt = JSON.parse(readFileSync(BT_SECTORS, 'utf8')) as BtSectorsFile;
    const built = buildAreaFiles([], bt).find((f) => f.area === 'BT')!;
    // If this fails, bt-sectors.json changed: copy the new apps/web/public/pc/<release>/BT.json
    // over the shared one and update the link in apps/web/src/legal/content.ts.
    expect(shared).toBe(JSON.stringify(built.shard));
  });
});
