import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { londonWalk } from './fixtures/londonWalk';

// The renderer is a lazy chunk and needs a real canvas; the card is tested
// against a stand-in that records how it is called.
const { renderCard, renderCardIntro, canvasToBlob, frame } = vi.hoisted(() => {
  const frame = vi.fn<(route: number, numbers: number) => void>();
  return {
    frame,
    renderCard: vi.fn<(data: unknown, opts: unknown) => Promise<unknown>>(async () => ({})),
    renderCardIntro: vi.fn<(data: unknown, opts: unknown) => Promise<unknown>>(async () => ({
      frame,
    })),
    canvasToBlob: vi.fn<(canvas: unknown) => Promise<Blob>>(
      async () => new Blob(['png'], { type: 'image/png' }),
    ),
  };
});
vi.mock('./renderCard', () => ({ renderCard, renderCardIntro, canvasToBlob }));

const { ShareComposer } = await import('./ShareComposer');

type Options = Record<string, unknown> & { layout: string; canvas: HTMLCanvasElement };
const calls = () => renderCard.mock.calls.map((c) => c[1] as Options);
const lastFor = (layout: string) =>
  calls()
    .filter((o) => o.layout === layout)
    .at(-1);
const slider = () => screen.getByRole('slider', { name: 'Card preview' });
const photoFile = () => new File(['x'], 'walk.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  renderCard.mockClear();
  renderCardIntro.mockClear();
  canvasToBlob.mockClear();
  frame.mockClear();
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(globalThis, 'createImageBitmap');
});

async function settled() {
  await waitFor(() => expect(slider().getAttribute('data-drawing')).toBe('false'));
}

/** All three layouts drawn in the current look (the others render when idle). */
async function allDrawn(match: Record<string, unknown> = {}) {
  await waitFor(() => {
    for (const layout of ['route', 'stats', 'teemo']) {
      expect(lastFor(layout)).toBeDefined();
      expect(lastFor(layout)).toMatchObject(match);
    }
  });
}

describe('ShareComposer', () => {
  it('draws the route layout first, in the graphic style, then the others', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    expect(slider().getAttribute('aria-valuetext')).toBe('Route layout, 1 of 3');
    expect(calls()[0]).toMatchObject({ layout: 'route', style: 'graphic', units: 'km' });
    await allDrawn({ style: 'graphic' });
    // Each layout into its own canvas, once.
    expect(calls()).toHaveLength(3);
    expect(new Set(calls().map((o) => o.canvas)).size).toBe(3);
  });

  it('moves between layouts with the arrow keys, stopping at the ends, without redrawing', async () => {
    render(<ShareComposer data={londonWalk} />);
    await allDrawn();
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(slider().getAttribute('data-layout')).toBe('stats');
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(slider().getAttribute('aria-valuetext')).toBe('Teemo layout, 3 of 3');
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(slider().getAttribute('aria-valuenow')).toBe('3');
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' });
    expect(slider().getAttribute('data-layout')).toBe('stats');
    fireEvent.keyDown(slider(), { key: 'Home' });
    expect(slider().getAttribute('data-layout')).toBe('route');
    await settled();
    expect(calls()).toHaveLength(3);
  });

  it('steps on a mouse drag across the card, not on a vertical one', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    const drag = (x0: number, y0: number, x1: number, y1: number) => {
      fireEvent.pointerDown(slider(), { clientX: x0, clientY: y0, pointerType: 'mouse' });
      fireEvent.pointerUp(slider(), { clientX: x1, clientY: y1, pointerType: 'mouse' });
    };
    drag(300, 400, 120, 410);
    expect(slider().getAttribute('data-layout')).toBe('stats');
    drag(200, 100, 120, 500);
    expect(slider().getAttribute('aria-valuenow')).toBe('2');
    drag(100, 400, 300, 400);
    expect(slider().getAttribute('data-layout')).toBe('route');
  });

  it('picks a layout from the dots, and marks the current one', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Teemo layout' }));
    expect(slider().getAttribute('data-layout')).toBe('teemo');
    expect(screen.getByRole('button', { name: 'Teemo layout' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Route layout' }).hasAttribute('aria-current')).toBe(
      false,
    );
  });

  it('passes the units through', async () => {
    render(<ShareComposer data={londonWalk} units="mi" />);
    await settled();
    expect(calls()[0]).toMatchObject({ units: 'mi' });
  });

  it('offers "Add a photo" with a picker that accepts images', async () => {
    render(<ShareComposer data={londonWalk} />);
    await settled();
    expect(screen.getByRole('button', { name: 'Add a photo' })).toBeTruthy();
    const input = screen.getByTestId('photo-input') as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toBe('image/*');
  });

  it('draws a picked photo full-bleed on every layout, and Remove photo goes back', async () => {
    const bitmap = { width: 1600, height: 1200, close: vi.fn() };
    const decode = vi.fn(async () => bitmap);
    globalThis.createImageBitmap = decode as unknown as typeof createImageBitmap;
    render(<ShareComposer data={londonWalk} />);
    await allDrawn();
    await act(async () => {
      fireEvent.change(screen.getByTestId('photo-input'), { target: { files: [photoFile()] } });
    });
    await allDrawn({ style: 'photo', photo: bitmap });
    // Decoded at card height, upright, aspect ratio kept (no resizeWidth).
    expect(decode).toHaveBeenCalledWith(expect.any(File), {
      imageOrientation: 'from-image',
      resizeHeight: 1920,
      resizeQuality: 'high',
    });
    expect(slider().getAttribute('data-style')).toBe('photo');
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    await allDrawn({ style: 'graphic', photo: null });
    expect(bitmap.close).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add a photo' })).toBeTruthy();
  });

  it('says so when a photo cannot be opened, and keeps the card usable', async () => {
    globalThis.createImageBitmap = vi.fn(async () => {
      throw new Error('bad image');
    }) as unknown as typeof createImageBitmap;
    render(<ShareComposer data={londonWalk} />);
    await settled();
    await act(async () => {
      fireEvent.change(screen.getByTestId('photo-input'), { target: { files: [photoFile()] } });
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
      "Couldn't open that photo. Try another one.",
    );
    expect(slider().getAttribute('data-style')).toBe('graphic');
    expect(screen.getByRole('button', { name: 'Save image' })).toBeTruthy();
  });

  it('offers only the graphic card when photo access is refused', async () => {
    render(<ShareComposer data={londonWalk} photoAccess="refused" />);
    await settled();
    expect(screen.queryByTestId('photo-input')).toBeNull();
    expect(screen.queryByRole('button', { name: /photo/i })).toBeNull();
    expect(screen.getByTestId('share-live-photo').textContent).toBe(
      'No photo access. The graphic card works without one.',
    );
    expect(
      screen.getAllByText('No photo access. The graphic card works without one.'),
    ).toHaveLength(2);
    expect(calls()[0]).toMatchObject({ style: 'graphic', photo: null });
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(slider().getAttribute('data-layout')).toBe('stats');
  });

  it('keeps "Add a photo" when the picker is closed with nothing picked, and says why', async () => {
    const onChange = vi.fn();
    render(<ShareComposer data={londonWalk} onPhotoAccessChange={onChange} />);
    await settled();
    fireEvent(screen.getByTestId('photo-input'), new Event('cancel'));
    expect(
      (await screen.findByText('No photo picked. The graphic card works on its own.')).textContent,
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a photo' })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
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

  it('names the file with the local date, not the UTC date', async () => {
    const onSave = vi.fn();
    // 23:30 UTC on the 27th is already the 28th in Tokyo.
    const lateWalk = { ...londonWalk, startedAt: Date.UTC(2026, 9, 27, 23, 30) };
    render(<ShareComposer data={lateWalk} onSave={onSave} timeZone="Asia/Tokyo" />);
    await settled();
    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect((onSave.mock.calls[0] as [Blob, string])[1]).toBe('offlead-walk-2026-10-28.png');
  });

  it('exports the canvas that is showing, without drawing another card', async () => {
    render(<ShareComposer data={londonWalk} onSave={vi.fn()} />);
    await allDrawn();
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    await waitFor(() => expect(canvasToBlob).toHaveBeenCalledTimes(1));
    expect(calls()).toHaveLength(3);
    expect(canvasToBlob.mock.calls[0]?.[0]).toBe(lastFor('stats')?.canvas);
  });

  it('draws the first card in, then ends on the renderer, and says when it is ready', async () => {
    const ready = vi.fn();
    render(<ShareComposer data={londonWalk} intro onCardReady={ready} />);
    expect(slider().getAttribute('data-motion')).toBe('entering');
    await waitFor(() => expect(slider().getAttribute('data-motion')).toBe('settled'), {
      timeout: 4000,
    });
    expect(renderCardIntro).toHaveBeenCalledTimes(1);
    expect(renderCardIntro.mock.calls[0]?.[1]).toMatchObject({ layout: 'route' });
    // Frames ran with the route and the numbers moving up to the end.
    const last = frame.mock.calls.at(-1);
    expect(frame.mock.calls.length).toBeGreaterThan(2);
    expect(last?.[0]).toBeCloseTo(1, 1);
    expect(last?.[1]).toBeCloseTo(1, 1);
    expect(calls()[0]).toMatchObject({ layout: 'route' });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(slider().getAttribute('data-count')).toBe('100');
  });

  it('describes the card for screen readers and names the slider apart from the dots', async () => {
    render(<ShareComposer data={londonWalk} timeZone="Europe/London" />);
    await settled();
    const description = document.getElementById(slider().getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe(
      'Your route share card: 41 min, 2.9 km, 4,512 steps, 62% green.',
    );
    expect(screen.getByRole('group', { name: 'Card layouts' })).toBeTruthy();
  });

  it('says the card could not be drawn, apart from a failed save', async () => {
    renderCard.mockRejectedValueOnce(new Error('no canvas'));
    render(<ShareComposer data={londonWalk} />);
    expect(
      (await screen.findByText("Couldn't draw the card. Try again.")).textContent,
    ).toBeTruthy();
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
