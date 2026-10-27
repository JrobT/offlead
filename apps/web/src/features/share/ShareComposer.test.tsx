import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { londonWalk } from './fixtures/londonWalk';

// The renderer is a lazy chunk and needs a real canvas; the composer is tested
// against a stand-in that records how it is called.
const renderCard = vi.fn<(data: unknown, opts: unknown) => Promise<unknown>>(async () => ({}));
const canvasToBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
vi.mock('./renderCard', () => ({ renderCard, canvasToBlob }));

const { ShareComposer } = await import('./ShareComposer');

const lastOptions = () => renderCard.mock.calls.at(-1)?.[1] as Record<string, unknown>;
const slider = () => screen.getByRole('slider', { name: 'Card layouts' });
const photoFile = () => new File(['x'], 'walk.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  renderCard.mockClear();
  canvasToBlob.mockClear();
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(globalThis, 'createImageBitmap');
});

async function settled() {
  await waitFor(() => expect(slider().getAttribute('data-drawing')).toBe('false'));
}

describe('ShareComposer', () => {
  it('starts on the route layout in the graphic style', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    expect(slider().getAttribute('aria-valuetext')).toBe('Route layout, 1 of 3');
    expect(lastOptions()).toMatchObject({ layout: 'route', style: 'graphic', units: 'km' });
    expect(screen.getByRole('radio', { name: 'Graphic' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Photo' })).toBeTruthy();
  });

  it('moves between layouts with the arrow keys, stopping at the ends', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'stats' }));
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'teemo' }));
    expect(slider().getAttribute('aria-valuetext')).toBe('Teemo layout, 3 of 3');
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(slider().getAttribute('aria-valuenow')).toBe('3');
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'stats' }));
    fireEvent.keyDown(slider(), { key: 'Home' });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'route' }));
  });

  it('swipes between layouts', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    fireEvent.pointerDown(slider(), { clientX: 300, clientY: 400 });
    fireEvent.pointerUp(slider(), { clientX: 120, clientY: 410 });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'stats' }));
    // A mostly vertical drag is a scroll, not a swipe.
    fireEvent.pointerDown(slider(), { clientX: 200, clientY: 100 });
    fireEvent.pointerUp(slider(), { clientX: 120, clientY: 500 });
    expect(slider().getAttribute('aria-valuenow')).toBe('2');
    fireEvent.pointerDown(slider(), { clientX: 100, clientY: 400 });
    fireEvent.pointerUp(slider(), { clientX: 300, clientY: 400 });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'route' }));
  });

  it('picks a layout from the chips', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    fireEvent.click(screen.getByRole('radio', { name: 'Teemo' }));
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'teemo' }));
  });

  it('passes the units through', async () => {
    render(<ShareComposer data={londonWalk} units="mi" />);
    await settled();
    expect(lastOptions()).toMatchObject({ units: 'mi' });
  });

  it('offers a photo picker that accepts images, once the photo style is chosen', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    expect(screen.queryByRole('button', { name: 'Choose photo' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Photo' }));
    expect(await screen.findByRole('button', { name: 'Choose photo' })).toBeTruthy();
    expect(screen.getByText('Pick a photo to use as the background.')).toBeTruthy();
    const input = screen.getByTestId('photo-input') as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toBe('image/*');
  });

  it('draws the chosen photo full-bleed in the photo style', async () => {
    const bitmap = { width: 1600, height: 1200, close: vi.fn() };
    globalThis.createImageBitmap = vi.fn(async () => bitmap) as unknown as typeof createImageBitmap;
    render(<ShareComposer data={londonWalk} />);
    await settled();
    fireEvent.click(screen.getByRole('radio', { name: 'Photo' }));
    await act(async () => {
      fireEvent.change(screen.getByTestId('photo-input'), { target: { files: [photoFile()] } });
    });
    await waitFor(() => expect(lastOptions()).toMatchObject({ style: 'photo', photo: bitmap }));
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy();
  });

  it('says so when a photo cannot be opened, and keeps the card usable', async () => {
    globalThis.createImageBitmap = vi.fn(async () => {
      throw new Error('bad image');
    }) as unknown as typeof createImageBitmap;
    render(<ShareComposer data={londonWalk} />);
    await settled();
    fireEvent.click(screen.getByRole('radio', { name: 'Photo' }));
    await act(async () => {
      fireEvent.change(screen.getByTestId('photo-input'), { target: { files: [photoFile()] } });
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Couldn't open that photo. Try another one.",
    );
    expect(screen.getByRole('button', { name: 'Save image' })).toBeTruthy();
  });

  it('offers only the graphic style when photo access is refused', async () => {
    render(<ShareComposer data={londonWalk} photoAccess="refused" />);
    await settled();
    expect(screen.queryByRole('radio', { name: 'Photo' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Graphic' })).toBeNull();
    expect(screen.queryByTestId('photo-input')).toBeNull();
    expect(screen.queryByRole('button', { name: /photo/i })).toBeNull();
    expect(screen.getByText('No photo access. The graphic card works without one.')).toBeTruthy();
    expect(lastOptions()).toMatchObject({ style: 'graphic', photo: null });
    // The layouts and saving still work.
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    await waitFor(() => expect(lastOptions()).toMatchObject({ layout: 'stats', style: 'graphic' }));
  });

  it('saves the image with a dated file name', async () => {
    const onSave = vi.fn();
    render(<ShareComposer data={londonWalk} onSave={onSave} />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const [blob, name] = onSave.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe('image/png');
    expect(name).toBe('offlead-walk-2026-10-27.png');
    expect((await screen.findByText('Image saved.')).textContent).toBe('Image saved.');
  });

  it('reports a failed save in plain words', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('disk full');
    });
    render(<ShareComposer data={londonWalk} onSave={onSave} />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    expect(await screen.findByText("Couldn't save the image. Try again.")).toBeTruthy();
  });
});
