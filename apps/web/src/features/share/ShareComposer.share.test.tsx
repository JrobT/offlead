import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareImage, ShareProvider } from '../../lib/platform/types';
import { londonWalk } from './fixtures/londonWalk';

// T18: the composer with a share provider. The renderer and the share-image
// builder are lazy chunks that need a real canvas, so both are stand-ins.
const { renderCard, canvasToBlob, buildShareImage } = vi.hoisted(() => ({
  renderCard: vi.fn(async () => ({})),
  canvasToBlob: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
  buildShareImage: vi.fn(
    async (opts: { stories: boolean; fileName: string }): Promise<ShareImage> => ({
      png: new Blob(['card'], { type: 'image/png' }),
      fileName: opts.fileName,
      ...(opts.stories ? { sticker: new Blob(['sticker'], { type: 'image/png' }) } : {}),
    }),
  ),
}));
vi.mock('./renderCard', () => ({ renderCard, canvasToBlob }));
vi.mock('./shareImage', () => ({ buildShareImage }));

const { ShareComposer } = await import('./ShareComposer');

function provider(stories: boolean) {
  return {
    canShareToStories: vi.fn<ShareProvider['canShareToStories']>(async () => stories),
    shareToStories: vi.fn<ShareProvider['shareToStories']>(async () => undefined),
    shareSheet: vi.fn<ShareProvider['shareSheet']>(async () => undefined),
    saveImage: vi.fn<ShareProvider['saveImage']>(async () => undefined),
  };
}

const slider = () => screen.getByRole('slider', { name: 'Card preview' });
async function settled() {
  await waitFor(() => expect(slider().getAttribute('data-drawing')).toBe('false'));
}

beforeEach(() => {
  buildShareImage.mockClear();
});
afterEach(cleanup);

describe('ShareComposer with share delivery', () => {
  it('has no "Share to Stories" without a provider', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    expect(screen.queryByRole('button', { name: 'Share to Stories' })).toBeNull();
  });

  it('builds the Stories assets and hands them to the provider', async () => {
    const share = provider(true);
    render(<ShareComposer data={londonWalk} share={share} timeZone="Europe/London" units="mi" />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Share to Stories' }));
    await waitFor(() => expect(share.shareToStories).toHaveBeenCalledTimes(1));
    expect(buildShareImage).toHaveBeenCalledWith(
      expect.objectContaining({
        stories: true,
        data: londonWalk,
        units: 'mi',
        timeZone: 'Europe/London',
        photo: null,
        fileName: expect.stringMatching(/^offlead-walk-\d{4}-\d{2}-\d{2}\.png$/),
      }),
    );
    const image = share.shareToStories.mock.calls[0]?.[0] as ShareImage;
    expect(image.sticker).toBeInstanceOf(Blob);
  });

  it('skips the sticker where there are no Stories (the web)', async () => {
    const share = provider(false);
    render(<ShareComposer data={londonWalk} share={share} />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Share to Stories' }));
    await waitFor(() => expect(share.shareToStories).toHaveBeenCalledTimes(1));
    expect(buildShareImage).toHaveBeenCalledWith(expect.objectContaining({ stories: false }));
    expect((share.shareToStories.mock.calls[0]?.[0] as ShareImage).sticker).toBeUndefined();
  });

  it('saves through the provider', async () => {
    const share = provider(true);
    render(<ShareComposer data={londonWalk} share={share} timeZone="Europe/London" />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    await waitFor(() => expect(share.saveImage).toHaveBeenCalledTimes(1));
    const [image, name] = share.saveImage.mock.calls[0] as [ShareImage, string];
    expect(name).toMatch(/^offlead-walk-\d{4}-\d{2}-\d{2}\.png$/);
    expect(image.fileName).toBe(name);
    expect(await screen.findByText('Image saved.')).toBeTruthy();
  });

  it('reports a failed share in plain words', async () => {
    const share = provider(true);
    share.shareToStories.mockRejectedValueOnce(new Error('boom'));
    render(<ShareComposer data={londonWalk} share={share} />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Share to Stories' }));
    expect(await screen.findByText("Couldn't share the image. Try again.")).toBeTruthy();
  });

  it('does not share the photo style before a photo is chosen', async () => {
    const share = provider(true);
    render(<ShareComposer data={londonWalk} share={share} />);
    await settled();
    fireEvent.click(screen.getByRole('radio', { name: 'Photo' }));
    const button = await screen.findByRole('button', { name: 'Share to Stories' });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(true));
  });
});
