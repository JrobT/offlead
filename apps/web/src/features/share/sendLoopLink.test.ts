import { describe, expect, it, vi } from 'vitest';
import { sendLoopLink, type SendContent } from './sendLoopLink';

const content: SendContent = {
  url: 'https://offlead.pages.dev/#/loop=AAAA',
  title: 'A dog-walk loop on Offlead',
  text: 'A 3 km dog-walk loop.',
};

const abort = () => Object.assign(new Error('closed'), { name: 'AbortError' });

describe('sendLoopLink', () => {
  it('opens the share sheet with the link, title and text', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    await expect(
      sendLoopLink(content, { navigator: { share, clipboard: { writeText } }, nativeShare: null }),
    ).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({
      title: content.title,
      text: content.text,
      url: content.url,
    });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('copies the link when there is no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(
      sendLoopLink(content, { navigator: { clipboard: { writeText } }, nativeShare: null }),
    ).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith(content.url);
  });

  it('copies it when the share sheet fails, but not when it was only closed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const refused = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    await expect(
      sendLoopLink(content, {
        navigator: { share: refused, clipboard: { writeText } },
        nativeShare: null,
      }),
    ).resolves.toBe('copied');
    writeText.mockClear();
    const closed = vi.fn().mockRejectedValue(abort());
    await expect(
      sendLoopLink(content, {
        navigator: { share: closed, clipboard: { writeText } },
        nativeShare: null,
      }),
    ).resolves.toBe('cancelled');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('says so when nothing can send or copy it', async () => {
    await expect(sendLoopLink(content, { navigator: {}, nativeShare: null })).resolves.toBe(
      'failed',
    );
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    await expect(
      sendLoopLink(content, { navigator: { clipboard: { writeText } }, nativeShare: null }),
    ).resolves.toBe('failed');
  });

  it('uses the Android sheet in the app, and treats its "Share canceled" as a close', async () => {
    const nativeShare = vi.fn().mockResolvedValue(undefined);
    await expect(sendLoopLink(content, { navigator: {}, nativeShare })).resolves.toBe('shared');
    expect(nativeShare).toHaveBeenCalledWith(content);
    nativeShare.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(sendLoopLink(content, { navigator: {}, nativeShare })).resolves.toBe('cancelled');
  });
});
