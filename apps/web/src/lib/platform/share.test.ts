import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstagramStoriesPlugin } from './instagramStories';
import { blobToBase64, createAndroidShare, type SystemShare } from './share.android';
import { createWebShare, DEFAULT_SHARE_FILE_NAME } from './share.web';
import type { ShareImage } from './types';

const png = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
const sticker = () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
const photo = () => new Blob([new Uint8Array([255, 216, 255])], { type: 'image/jpeg' });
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

  it('uses the Instagram Stories provider in the Android app', async () => {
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

  it('has no Stories: "Share to Stories" is the share sheet with the card', async () => {
    const share = vi.fn(async () => undefined);
    const web = createWebShare({ navigator: { share, canShare: () => true }, download: vi.fn() });
    expect(await web.canShareToStories()).toBe(false);
    await web.shareToStories({ ...image, sticker: sticker() });
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.files?.[0]?.type).toBe('image/png');
    expect(data.files?.[0]?.size).toBe(image.png.size);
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
  function setup(status: { instagram: boolean; appIdConfigured: boolean } | Error) {
    const plugin = {
      status: vi.fn(async () => {
        if (status instanceof Error) throw status;
        return status;
      }),
      shareToStory: vi.fn<InstagramStoriesPlugin['shareToStory']>(async () => ({
        completed: true,
      })),
      writeShareFile: vi.fn<InstagramStoriesPlugin['writeShareFile']>(async ({ name }) => ({
        uri: `file:///data/cache/share/${name}`,
      })),
      saveImage: vi.fn<InstagramStoriesPlugin['saveImage']>(async () => ({
        uri: 'content://media/1',
      })),
    };
    const systemShare = vi.fn<SystemShare>(async () => ({}));
    const provider = createAndroidShare({ plugin, systemShare: async () => systemShare });
    return { plugin, systemShare, provider };
  }

  const full = (): ShareImage => ({
    png: png(),
    sticker: sticker(),
    backgroundTopColor: '#14532d',
    backgroundBottomColor: '#0b3a1e',
    fileName: 'offlead-walk-2026-10-27.png',
  });

  it('offers Stories only with Instagram installed and a Meta App ID in the build', async () => {
    expect(
      await setup({ instagram: true, appIdConfigured: true }).provider.canShareToStories(),
    ).toBe(true);
    expect(
      await setup({ instagram: false, appIdConfigured: true }).provider.canShareToStories(),
    ).toBe(false);
    expect(
      await setup({ instagram: true, appIdConfigured: false }).provider.canShareToStories(),
    ).toBe(false);
    expect(await setup(new Error('not implemented')).provider.canShareToStories()).toBe(false);
  });

  it('sends the sticker over the card colours to Instagram', async () => {
    const { plugin, systemShare, provider } = setup({ instagram: true, appIdConfigured: true });
    await provider.shareToStories(full());
    expect(plugin.shareToStory).toHaveBeenCalledWith({
      sticker: b64([1, 2, 3]),
      topColor: '#14532d',
      bottomColor: '#0b3a1e',
    });
    expect(systemShare).not.toHaveBeenCalled();
  });

  it('puts the sticker over the photo as a JPEG background', async () => {
    const { plugin, provider } = setup({ instagram: true, appIdConfigured: true });
    await provider.shareToStories({ ...full(), backgroundPhoto: photo() });
    expect(plugin.shareToStory).toHaveBeenCalledWith(
      expect.objectContaining({
        sticker: b64([1, 2, 3]),
        background: b64([255, 216, 255]),
        backgroundType: 'image/jpeg',
      }),
    );
  });

  it('uses the whole card as the background when there is no sticker', async () => {
    const { plugin, provider } = setup({ instagram: true, appIdConfigured: true });
    await provider.shareToStories({ png: png() });
    expect(plugin.shareToStory).toHaveBeenCalledWith({
      background: b64([137, 80, 78, 71]),
      backgroundType: 'image/png',
    });
  });

  it.each([
    ['no Meta App ID', { instagram: true, appIdConfigured: false }],
    ['no Instagram', { instagram: false, appIdConfigured: true }],
  ])('falls back to the system share sheet with the PNG when there is %s', async (_, status) => {
    const { plugin, systemShare, provider } = setup(status);
    await provider.shareToStories(full());
    expect(plugin.shareToStory).not.toHaveBeenCalled();
    expect(plugin.writeShareFile).toHaveBeenCalledWith({
      name: 'offlead-walk-2026-10-27.png',
      data: b64([137, 80, 78, 71]),
    });
    expect(systemShare).toHaveBeenCalledWith({
      files: ['file:///data/cache/share/offlead-walk-2026-10-27.png'],
    });
  });

  it('falls back to the share sheet when Instagram turns the intent down', async () => {
    const { plugin, systemShare, provider } = setup({ instagram: true, appIdConfigured: true });
    plugin.shareToStory.mockRejectedValueOnce(codeError('NO_INSTAGRAM'));
    await provider.shareToStories(full());
    expect(systemShare).toHaveBeenCalledTimes(1);
  });

  it('surfaces bad image data instead of hiding it behind the share sheet', async () => {
    const { plugin, systemShare, provider } = setup({ instagram: true, appIdConfigured: true });
    plugin.shareToStory.mockRejectedValueOnce(codeError('INVALID'));
    await expect(provider.shareToStories(full())).rejects.toThrow('INVALID');
    expect(systemShare).not.toHaveBeenCalled();
  });

  it('treats a closed share sheet as done, and a broken one as an error', async () => {
    const { systemShare, provider } = setup({ instagram: false, appIdConfigured: false });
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
    const { plugin, provider } = setup({ instagram: false, appIdConfigured: false });
    await provider.shareSheet({ png: png(), fileName: '../my walk.png' }, '');
    await provider.shareSheet({ png: png() }, '');
    expect(plugin.writeShareFile.mock.calls.map(([o]) => o.name)).toEqual([
      'my-walk.png',
      DEFAULT_SHARE_FILE_NAME,
    ]);
  });

  it('saves the image to Pictures', async () => {
    const { plugin, systemShare, provider } = setup({ instagram: true, appIdConfigured: true });
    await provider.saveImage(full(), 'offlead-walk-2026-10-27.png');
    expect(plugin.saveImage).toHaveBeenCalledWith({
      name: 'offlead-walk-2026-10-27.png',
      data: b64([137, 80, 78, 71]),
    });
    expect(systemShare).not.toHaveBeenCalled();
  });

  it('offers the share sheet to save with, before Android 10', async () => {
    const { plugin, systemShare, provider } = setup({ instagram: true, appIdConfigured: true });
    plugin.saveImage.mockRejectedValueOnce(codeError('UNSUPPORTED'));
    await provider.saveImage({ png: png() }, 'offlead-walk-2026-10-27.png');
    expect(systemShare).toHaveBeenCalledWith({
      files: ['file:///data/cache/share/offlead-walk-2026-10-27.png'],
    });
  });

  it('reports a failed save', async () => {
    const { plugin, systemShare, provider } = setup({ instagram: true, appIdConfigured: true });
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
