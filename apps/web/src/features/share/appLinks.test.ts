import { describe, expect, it } from 'vitest';
import { deliverLoopPayload, parseLoopUrl, subscribeLoopPayload } from './appLinks';

describe('parseLoopUrl', () => {
  it('takes the payload from a loop link on our site', () => {
    expect(parseLoopUrl('https://offlead.uk/#/loop=AbC123')).toBe('AbC123');
  });

  it.each([
    ['a wrong host', 'https://example.com/#/loop=AbC123'],
    ['a wrong scheme', 'http://offlead.uk/#/loop=AbC123'],
    ['no fragment', 'https://offlead.uk/'],
    ['another fragment', 'https://offlead.uk/#/settings'],
    ['a malformed url', 'not a url'],
  ])('ignores %s', (_label, url) => {
    expect(parseLoopUrl(url)).toBeNull();
  });
});

describe('delivery', () => {
  it('gives every link to the listener, not just the first', () => {
    const got: string[] = [];
    const stop = subscribeLoopPayload((p) => got.push(p));
    deliverLoopPayload('one');
    deliverLoopPayload('two');
    stop();
    expect(got).toEqual(['one', 'two']);
  });

  it('keeps a cold-start link until something subscribes, once', () => {
    deliverLoopPayload('early');
    const first: string[] = [];
    const stop = subscribeLoopPayload((p) => first.push(p));
    stop();
    const second: string[] = [];
    subscribeLoopPayload((p) => second.push(p))();
    expect(first).toEqual(['early']);
    expect(second).toEqual([]);
  });
});
