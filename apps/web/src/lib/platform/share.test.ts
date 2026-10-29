import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShareFilesPlugin } from './shareFiles';
import { blobToBase64, createAndroidShare, type SystemShare } from './share.android';
import { createWebShare, DEFAULT_SHARE_FILE_NAME } from './share.web';
import type { ShareImage } from './types';

const png = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));

const domError = (name: string) => Object.assign(new Error(name), { name });
const codeError = (code: string) => Object.assign(new Error(code), { code });

describe('loadShareProvider', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@capacitor/core');
  });

  async function loadWith(native: boolean, platform: string) {
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => native, getPlatform: () => platform },
      registerPlugin: () => ({}),
    }));
    return import('./share');
  }

  it('uses the Web Share API provider in the browser', async () => {
    const { loadShareProvider } = await loadWith(false, 'web');
    const { webShare } = await import('./share.web');
    expect(await loadShareProvider()).toBe(webShare);
  });

  it('uses the system share sheet provider in the Android app', async () => {
    const { loadShareProvider } = await loadWith(true, 'android');
    const { androidShare } = await import('./share.android');
    expect(await loadShareProvider()).toBe(androidShare);
  });

  it('keeps to the web provider on any other native platform', async () => {
    const { loadShareProvider } = await loadWith(true, 'ios');
    const { webShare } = await import('./share.web');
    expect(await loadShareProvider()).toBe(webShare);
  });
});

describe('web share provider', () => {
  const image: ShareImage = { png: png(), fileName: 'offlead-walk-2026-10-27.png' };

  it('opens the share sheet with the PNG as a file when the browser can share files', async () => {
    const share = vi.fn(async () => undefined);
    const canShare = vi.fn(() => true);
    const download = vi.fn();
    const web = createWebShare({ navigator: { share, canShare }, download });
    await web.shareSheet(image, 'My walk');
    expect(download).not.toHaveBeenCalled();
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.title).toBe('My walk');
    expect(data.files).toHaveLength(1);
    expect(data.files?.[0]?.name).toBe('offlead-walk-2026-10-27.png');
    expect(data.files?.[0]?.type).toBe('image/png');
  });

  it('downloads when the browser has no Web Share, or cannot share files', async () => {
    const download = vi.fn();
    await createWebShare({ navigator: {}, download }).shareSheet(image, '');
    const share = vi.fn(async () => undefined);
    await createWebShare({ navigator: { share, canShare: () => false }, download }).shareSheet(
      image,
      '',
    );
    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(2);
    expect(download).toHaveBeenLastCalledWith(image.png, 'offlead-walk-2026-10-27.png');
  });

  it('does nothing more when the user closes the sheet', async () => {
    const download = vi.fn();
    const share = vi.fn(async () => Promise.reject(domError('AbortError')));
    await createWebShare({ navigator: { share, canShare: () => true }, download }).shareSheet(
      image,
      '',
    );
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads when the sheet refuses to open (the tap activation ran out)', async () => {
    const download = vi.fn();
    const share = vi.fn(async () => Promise.reject(domError('NotAllowedError')));
    await createWebShare({ navigator: { share, canShare: () => true }, download }).shareSheet(
      { png: image.png },
      '',
    );
    expect(download).toHaveBeenCalledWith(image.png, DEFAULT_SHARE_FILE_NAME);
  });

  it('downloads a file (the GPX export), even where Web Share exists', async () => {
    const share = vi.fn(async () => undefined);
    const download = vi.fn();
    const blob = new Blob(['<gpx/>'], { type: 'application/gpx+xml' });
    await createWebShare({ navigator: { share, canShare: () => true }, download }).shareFile(
      { blob, fileName: 'offlead-walk-2026-10-29.gpx' },
      'Offlead walk (GPX)',
    );
    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(blob, 'offlead-walk-2026-10-29.gpx');
  });

  it('saves the image as a download, even where Web Share exists', async () => {
    const share = vi.fn(async () => undefined);
    const download = vi.fn();
    await createWebShare({ navigator: { share, canShare: () => true }, download }).saveImage(
      image,
      'offlead-walk-2026-10-27.png',
    );
    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(image.png, 'offlead-walk-2026-10-27.png');
  });
});

describe('Android share provider', () => {
  function setup() {
    const plugin = {
      writeShareFile: vi.fn<ShareFilesPlugin['writeShareFile']>(async ({ name }) => ({
        uri: `file:///data/cache/share/${name}`,
      })),
      saveImage: vi.fn<ShareFilesPlugin['saveImage']>(async () => ({
        uri: 'content://media/1',
      })),
    };
    const systemShare = vi.fn<SystemShare>(async () => ({}));
    const provider = createAndroidShare({ plugin, systemShare: async () => systemShare });
    return { plugin, systemShare, provider };
  }

  const full = (): ShareImage => ({ png: png(), fileName: 'offlead-walk-2026-10-27.png' });

  it('has no Instagram path: only the system sheet, Save image and file sharing', () => {
    expect(Object.keys(setup().provider).sort()).toEqual(['saveImage', 'shareFile', 'shareSheet']);
  });

  it('opens the system share sheet with a GPX file, written to the share folder', async () => {
    const { plugin, systemShare, provider } = setup();
    const gpx = '<gpx/>';
    await provider.shareFile(
      {
        blob: new Blob([gpx], { type: 'application/gpx+xml' }),
        fileName: 'offlead-walk-2026-10-29.gpx',
      },
      'Offlead walk (GPX)',
    );
    expect(plugin.writeShareFile).toHaveBeenCalledTimes(1);
    expect(plugin.writeShareFile).toHaveBeenCalledWith({
      name: 'offlead-walk-2026-10-29.gpx',
      data: btoa(gpx),
    });
    expect(systemShare).toHaveBeenCalledWith({
      files: ['file:///data/cache/share/offlead-walk-2026-10-29.gpx'],
      title: 'Offlead walk (GPX)',
      dialogTitle: 'Offlead walk (GPX)',
    });
  });

  it('writes a big file in pieces: the first replaces the last share, the rest are appended', async () => {
    const plugin = {
      writeShareFile: vi.fn<ShareFilesPlugin['writeShareFile']>(async ({ name }) => ({
        uri: `file:///data/cache/share/${name}`,
      })),
      saveImage: vi.fn<ShareFilesPlugin['saveImage']>(async () => ({ uri: '' })),
    };
    const systemShare = vi.fn<SystemShare>(async () => ({}));
    const provider = createAndroidShare({
      plugin,
      systemShare: async () => systemShare,
      chunkBytes: 1000,
    });
    const bytes = new Uint8Array(2005).map((_, i) => i % 251);
    await provider.shareFile(
      { blob: new Blob([bytes]), fileName: 'offlead-walks-2026-10-29.gpx' },
      '',
    );
    const calls = plugin.writeShareFile.mock.calls.map(([o]) => o);
    expect(calls.map((o) => o.append)).toEqual([undefined, true, true]);
    expect(calls.every((o) => o.name === 'offlead-walks-2026-10-29.gpx')).toBe(true);
    const decoded = calls.map((o) => Uint8Array.from(atob(o.data), (c) => c.charCodeAt(0)));
    expect(decoded.map((d) => d.length)).toEqual([1000, 1000, 5]);
    expect(Uint8Array.from(decoded.flatMap((d) => [...d]))).toEqual(bytes);
    // One sheet, after the last piece.
    expect(systemShare).toHaveBeenCalledTimes(1);
  });

  it('does not open the sheet when a piece fails to write', async () => {
    const { plugin, systemShare, provider } = setup();
    plugin.writeShareFile.mockRejectedValueOnce(codeError('FAILED'));
    await expect(
      provider.shareFile({ blob: new Blob(['<gpx/>']), fileName: 'a.gpx' }, ''),
    ).rejects.toThrow('FAILED');
    expect(systemShare).not.toHaveBeenCalled();
  });

  it('opens the system share sheet with the full card PNG', async () => {
    const { plugin, systemShare, provider } = setup();
    await provider.shareSheet(full(), '');
    expect(plugin.writeShareFile).toHaveBeenCalledWith({
      name: 'offlead-walk-2026-10-27.png',
      data: b64([137, 80, 78, 71]),
    });
    expect(systemShare).toHaveBeenCalledWith({
      files: ['file:///data/cache/share/offlead-walk-2026-10-27.png'],
    });
  });

  it('treats a closed share sheet as done, and a broken one as an error', async () => {
    const { systemShare, provider } = setup();
    systemShare.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(provider.shareSheet(full(), 'My walk')).resolves.toBeUndefined();
    expect(systemShare).toHaveBeenLastCalledWith({
      files: ['file:///data/cache/share/offlead-walk-2026-10-27.png'],
      title: 'My walk',
      dialogTitle: 'My walk',
    });
    systemShare.mockRejectedValueOnce(new Error('Activity not found'));
    await expect(provider.shareSheet(full(), '')).rejects.toThrow('Activity not found');
  });

  it('gives the plugin a safe file name', async () => {
    const { plugin, provider } = setup();
    await provider.shareSheet({ png: png(), fileName: '../my walk.png' }, '');
    await provider.shareSheet({ png: png() }, '');
    expect(plugin.writeShareFile.mock.calls.map(([o]) => o.name)).toEqual([
      'my-walk.png',
      DEFAULT_SHARE_FILE_NAME,
    ]);
  });

  it('saves the image to Pictures', async () => {
    const { plugin, systemShare, provider } = setup();
    await provider.saveImage(full(), 'offlead-walk-2026-10-27.png');
    expect(plugin.saveImage).toHaveBeenCalledWith({
      name: 'offlead-walk-2026-10-27.png',
      data: b64([137, 80, 78, 71]),
    });
    expect(systemShare).not.toHaveBeenCalled();
  });

  it('offers the share sheet to save with, before Android 10', async () => {
    const { plugin, systemShare, provider } = setup();
    plugin.saveImage.mockRejectedValueOnce(codeError('UNSUPPORTED'));
    await provider.saveImage({ png: png() }, 'offlead-walk-2026-10-27.png');
    expect(systemShare).toHaveBeenCalledWith({
      files: ['file:///data/cache/share/offlead-walk-2026-10-27.png'],
    });
  });

  it('reports a failed save', async () => {
    const { plugin, systemShare, provider } = setup();
    plugin.saveImage.mockRejectedValueOnce(codeError('FAILED'));
    await expect(provider.saveImage(full(), 'a.png')).rejects.toThrow('FAILED');
    expect(systemShare).not.toHaveBeenCalled();
  });
});

describe('blobToBase64', () => {
  it('encodes bytes past the chunk size without loss', async () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 7) % 256);
    const encoded = await blobToBase64(new Blob([bytes]));
    const decoded = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    expect(decoded).toEqual(bytes);
  });
});
