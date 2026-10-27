import { describe, expect, it } from 'vitest';
import { AliasSelector, type AliasPair } from './alias';

const pair = (over: Partial<AliasPair>): AliasPair => ({
  osId: 'OS1',
  osName: 'Victoria Park',
  osmId: 'osm:w1',
  covOs: 0.93,
  iou: 0.9,
  ...over,
});

describe('AliasSelector', () => {
  it("aliases an OS park to its own OSM park, not the nature reserve that contains it (reviewer's case)", () => {
    const s = new AliasSelector();
    // OSM park: 93% of the OS site, almost the same shape.
    s.offer(pair({ osmId: 'osm:w10', covOs: 0.93, iou: 0.88 }));
    // OSM nature reserve: the OS site is 100% inside it, but it is huge.
    s.offer(pair({ osmId: 'osm:r20', covOs: 1, iou: 0.02 }));
    expect(s.byOsm().get('osm:w10')?.aliases).toEqual(['os:OS1']);
    expect(s.byOsm().has('osm:r20')).toBe(false);
    // Same answer whichever order the OSM polygons arrive in.
    const rev = new AliasSelector();
    rev.offer(pair({ osmId: 'osm:r20', covOs: 1, iou: 0.02 }));
    rev.offer(pair({ osmId: 'osm:w10', covOs: 0.93, iou: 0.88 }));
    expect(rev.byOsm().has('osm:w10')).toBe(true);
    expect(rev.byOsm().has('osm:r20')).toBe(false);
  });

  it('ignores coverage of 80% or less', () => {
    const s = new AliasSelector();
    s.offer(pair({ covOs: 0.8 }));
    s.offer(pair({ covOs: 0.5 }));
    expect(s.size).toBe(0);
  });

  it('breaks exact ties on the lower OSM id', () => {
    const s = new AliasSelector();
    s.offer(pair({ osmId: 'osm:w9', iou: 0.5 }));
    s.offer(pair({ osmId: 'osm:w3', iou: 0.5 }));
    expect([...s.byOsm().keys()]).toEqual(['osm:w3']);
  });

  it('groups several OS sites under one OSM park and offers an OS name to carry over', () => {
    const s = new AliasSelector();
    s.offer(pair({ osId: 'B', osName: null, iou: 0.95 }));
    s.offer(pair({ osId: 'A', osName: 'Gladstone Park', iou: 0.7 }));
    const entry = s.byOsm().get('osm:w1');
    expect(entry?.aliases).toEqual(['os:A', 'os:B']);
    expect(entry?.fallbackName).toBe('Gladstone Park');
  });
});
