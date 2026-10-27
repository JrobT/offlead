// Copy for the route options screen, in the DESIGN.md §9 voice. The lines that
// §9 spells out live in strings.ts (`strings.loops`, `strings.errors`); this
// file adds what the screen needs around them.
import { strings } from '../../strings';

const WORDS = ['No', 'One', 'Two', 'Three'] as const;

export const loopStrings = {
  title: 'Loops',
  mapLabel: 'Map of your loops',
  sheetLabel: 'Loop options',
  handleLabel: 'Resize loop options',
  carouselLabel: 'Loop options',

  /** "Three loops ready." (the §9 line without its made-up pond). */
  ready: (count: number) => `${WORDS[count] ?? count} ${count === 1 ? 'loop' : 'loops'} ready.`,
  loading: strings.loops.loading,
  onlyTwo: strings.loops.onlyTwo,
  onlyOne: strings.loops.weakHidden,
  none: strings.loops.noneGood,
  offline: strings.errors.noSignal,
  busy: strings.errors.routingBusy,
  error: "Couldn't find loops just now. Try again in a moment.",
  noDogData: strings.loops.noDogData,

  shuffle: 'Shuffle',
  shuffling: 'Shuffling loops',
  start: strings.home.start,
  retry: 'Try again',
  changeTime: 'Change time',

  slide: (position: number, count: number, name: string) => `Loop ${position} of ${count}: ${name}`,
  showLoop: (position: number, count: number) => `Show loop ${position} of ${count}`,
  dotsLabel: 'Choose a loop',

  distanceLabel: 'Distance',
  timeLabel: 'Walk time',
  minutes: (m: number) => `${m} min`,
  green: (percent: number) => `${percent}% green`,
  offLead: strings.loops.offLeadBadge,
  offLeadReported: 'Off-lead likely, from walkers’ reports',
  offLeadWhy: strings.loops.offLeadTooltip,
  pins: (n: number) => `${n} dog ${n === 1 ? 'spot' : 'spots'}`,
  passes: (parks: string[]) => `Passes ${list(parks)}`,
  detailsTitle: 'About this loop',

  walking: {
    title: 'Walking',
    body: 'The walking screen arrives in the next build.',
    back: 'Back to loops',
  },
} as const;

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
