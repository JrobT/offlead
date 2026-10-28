import { formatDistance } from '@offlead/core';
import type { Units } from '../share/shareTypes';
import { formatTimeParts } from '../share/cardText';

const NBSP = String.fromCharCode(0xa0);

export const distanceText = (m: number, units: Units) => formatDistance(m, units, { nbsp: true });

export const durationText = (sec: number) =>
  formatTimeParts(sec)
    .map((p) => [p.value, p.unit].join(NBSP))
    .join(' ');

const dayTime = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
export const whenText = (ms: number) => dayTime.format(new Date(ms));
