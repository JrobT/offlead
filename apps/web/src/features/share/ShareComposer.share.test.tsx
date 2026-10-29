import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareImage, ShareProvider } from '../../lib/platform/types';
import { londonWalk } from './fixtures/londonWalk';

// T18: the composer with a share provider. The renderer and the share-image
// builder are lazy chunks that need a real canvas, so both are stand-ins.
const { renderCard, canvasToBlob, buildShareImage } = vi.hoisted(() => ({
  renderCard: vi.fn(async () => ({})),
  canvasToBlob: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
  buildShareImage: vi.fn(async (opts: { fileName: string }): Promise<ShareImage> => ({
    png: new Blob(['card'], { type: 'image/png' }),
    fileName: opts.fileName,
  })),
}));
vi.mock('./renderCard', () => ({ renderCard, canvasToBlob }));
vi.mock('./shareImage', () => ({ buildShareImage }));

const { ShareComposer } = await import('./ShareComposer');

function provider() {
  return {
    shareSheet: vi.fn<ShareProvider['shareSheet']>(async () => undefined),
    saveImage: vi.fn<ShareProvider['saveImage']>(async () => undefined),
    shareFile: vi.fn<ShareProvider['shareFile']>(async () => undefined),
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
  it('has no "Share" without a provider', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('has no "Share to Stories" button anywhere', async () => {
    render(<ShareComposer data={londonWalk} share={provider()} />);
    await settled();
    expect(screen.queryByText(/stories/i)).toBeNull();
  });

  it('hands the full story-sized card to the system share sheet', async () => {
    const share = provider();
    render(<ShareComposer data={londonWalk} share={share} timeZone="Europe/London" />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(share.shareSheet).toHaveBeenCalledTimes(1));
    expect(buildShareImage).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: expect.stringMatching(/^offlead-walk-\d{4}-\d{2}-\d{2}\.png$/),
      }),
    );
    const [image, title] = share.shareSheet.mock.calls[0] as [ShareImage, string];
    expect(image.png).toBeInstanceOf(Blob);
    expect(title).toBe('My walk on Offlead');
  });

  it('saves through the provider', async () => {
    const share = provider();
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
    const share = provider();
    share.shareSheet.mockRejectedValueOnce(new Error('boom'));
    render(<ShareComposer data={londonWalk} share={share} />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByText("Couldn't share the image. Try again.")).toBeTruthy();
  });

  it('does not share the photo style before a photo is chosen', async () => {
    const share = provider();
    render(<ShareComposer data={londonWalk} share={share} />);
    await settled();
    fireEvent.click(screen.getByRole('radio', { name: 'Photo' }));
    const button = await screen.findByRole('button', { name: 'Share' });
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(true));
  });
});
