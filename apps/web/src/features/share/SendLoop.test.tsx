import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LONDON_QUERY, makeLoops } from '../loops/fixtures';
import { decodeLoopFragment, LOOP_FRAGMENT_PREFIX } from './loopLink';
import { loopLinkStrings } from './loopLinkStrings';
import { SendLoop } from './SendLoop';

const [loop] = makeLoops(LONDON_QUERY);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubNavigator(nav: Record<string, unknown>) {
  vi.stubGlobal('navigator', { ...navigator, ...nav });
}

describe('SendLoop', () => {
  beforeEach(() => stubNavigator({ share: undefined, clipboard: undefined }));

  it('says what the link shows before anything is sent, and sends nothing until asked', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    stubNavigator({ share });
    render(<SendLoop loop={loop!} units="km" />);
    expect(screen.queryByTestId('send-loop-privacy')).toBeNull();
    fireEvent.click(screen.getByTestId('send-loop'));
    expect((await screen.findByTestId('send-loop-privacy')).textContent).toBe(
      loopLinkStrings.send.privacy,
    );
    expect(share).not.toHaveBeenCalled();
  });

  it('shares a link that holds the loop in its fragment, never in the path or query', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    stubNavigator({ share });
    render(<SendLoop loop={loop!} units="km" />);
    fireEvent.click(screen.getByTestId('send-loop'));
    fireEvent.click(await screen.findByTestId('send-loop-action'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const { url } = share.mock.calls[0]![0] as { url: string };
    const parsed = new URL(url);
    expect(parsed.search).toBe('');
    expect(parsed.pathname).toBe('/');
    expect(parsed.hash.startsWith(LOOP_FRAGMENT_PREFIX)).toBe(true);
    expect(decodeLoopFragment(parsed.hash)?.ok).toBe(true);
  });

  it('copies the link and says so when there is no share sheet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubNavigator({ clipboard: { writeText } });
    render(<SendLoop loop={loop!} units="km" />);
    fireEvent.click(screen.getByTestId('send-loop'));
    fireEvent.click(await screen.findByTestId('send-loop-action'));
    await waitFor(() =>
      expect(screen.getByTestId('send-loop-status').textContent).toBe(loopLinkStrings.send.copied),
    );
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('shows the link to copy by hand when it cannot be shared or copied', async () => {
    render(<SendLoop loop={loop!} units="km" />);
    fireEvent.click(screen.getByTestId('send-loop'));
    fireEvent.click(await screen.findByTestId('send-loop-action'));
    const field = await screen.findByTestId('send-loop-link');
    expect((field as HTMLInputElement).value).toContain(LOOP_FRAGMENT_PREFIX);
    expect(screen.getByTestId('send-loop-status').textContent).toBe(
      loopLinkStrings.send.copyFailed,
    );
  });

  it('"Not now" closes it again', async () => {
    render(<SendLoop loop={loop!} units="km" />);
    fireEvent.click(screen.getByTestId('send-loop'));
    fireEvent.click(await screen.findByTestId('send-loop-cancel'));
    await waitFor(() => expect(screen.queryByTestId('send-loop-panel')).toBeNull());
    expect(screen.getByTestId('send-loop')).toBeTruthy();
  });

  it('closes by itself once the share sheet has taken the link', async () => {
    stubNavigator({ share: vi.fn().mockResolvedValue(undefined) });
    render(<SendLoop loop={loop!} units="km" />);
    fireEvent.click(screen.getByTestId('send-loop'));
    fireEvent.click(await screen.findByTestId('send-loop-action'));
    await waitFor(() => expect(screen.queryByTestId('send-loop-panel')).toBeNull());
  });
});
