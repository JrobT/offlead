// Copy for sending a loop as a link and for opening one (DESIGN.md §9: warm, brief, UK English).
// Kept in the feature, like shareStrings, so shared files stay small.
import type { LoopLinkProblem } from './loopLink';

export const loopLinkStrings = {
  send: {
    open: 'Send this loop',
    /** One line, before anything is sent (decision 67: a start can be near the sender's home). */
    privacy: 'This link shows where the loop goes and starts, so send it to people you trust.',
    action: 'Send link',
    cancel: 'Not now',
    done: 'Done',
    copied: 'Link copied. Paste it into a message.',
    copyFailed: "Couldn't copy it. Copy the link below yourself.",
    linkLabel: 'Loop link',
    title: 'A dog-walk loop on Offlead',
    text: (distance: string) => `A ${distance} dog-walk loop. Open it in Offlead:`,
  },
  open: {
    title: 'A loop from a friend',
    mapLabel: 'Map of the loop you were sent',
    sheetLabel: 'Loop you were sent',
    /** Names the part that scrolls at large text, so a keyboard can reach it. */
    bodyLabel: 'Loop you were sent, scrollable',
    mapDescription: (distance: string) => `Route of ${distance}.`,
    unnamed: 'A shared loop',
    distanceLabel: 'Distance',
    timeLabel: 'Walk time',
    green: (percent: number) => `${percent}% green`,
    startsHint: 'It starts where the line begins, so head there first.',
    private: 'Our server never saw this loop: it came in the link.',
    start: 'Start walk',
    notNow: 'Not now',
    back: 'Back',
  },
  problem: {
    title: "That link didn't open",
    action: 'Plan a loop',
    reasons: {
      unreadable: 'It may have been cut short when it was sent. Ask for it again.',
      'too-big': "It's longer than a loop link should be, so we didn't open it.",
      version: 'It was made by a newer Offlead. Update the app, then open it again.',
      'not-a-loop': "It doesn't hold a loop you could walk.",
    } satisfies Record<LoopLinkProblem, string>,
  },
} as const;
