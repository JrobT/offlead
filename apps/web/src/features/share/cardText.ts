// What a share card says, with no canvas code, so the composer can describe
// the preview without loading the renderer.
import { shareStrings } from './shareStrings';
import type { ShareCardData, Units } from './shareTypes';

export interface TimePart {
  value: string;
  unit: string;
}

export interface StatText {
  value: string;
  unit: string;
}

export interface CardText {
  wordmark: string;
  date: string;
  time: TimePart[];
  distance: StatText;
  steps: StatText;
  green: StatText;
  teemo: string;
}

export function formatTimeParts(durationSec: number): TimePart[] {
  const minutes = Math.max(0, Math.round(durationSec / 60));
  const { unitHours, unitMinutes } = shareStrings.card;
  if (minutes < 60) return [{ value: String(minutes), unit: unitMinutes }];
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const parts: TimePart[] = [{ value: String(hours), unit: unitHours }];
  if (rest > 0) parts.push({ value: String(rest), unit: unitMinutes });
  return parts;
}

export function formatDistance(distanceM: number, units: Units): StatText {
  const amount = units === 'mi' ? distanceM / 1609.344 : distanceM / 1000;
  return { value: amount >= 100 ? amount.toFixed(0) : amount.toFixed(1), unit: units };
}

export function formatDate(startedAt: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  }).format(startedAt);
}

/** YYYY-MM-DD in the walker's local time (or the given zone), for file names. */
export function localDateStamp(startedAt: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).format(startedAt);
}

export function cardText(data: ShareCardData, units: Units = 'km', timeZone?: string): CardText {
  const { unitSteps, unitGreen, wordmark, teemo } = shareStrings.card;
  const green = Math.round(Math.min(1, Math.max(0, data.greenShare)) * 100);
  return {
    wordmark,
    date: formatDate(data.startedAt, timeZone),
    time: formatTimeParts(data.durationSec),
    distance: formatDistance(data.distanceM, units),
    steps: {
      value: new Intl.NumberFormat('en-GB').format(Math.round(data.stepsEst)),
      unit: unitSteps,
    },
    green: { value: `${green}%`, unit: unitGreen },
    teemo,
  };
}

/** Every string the renderer may pass to fillText for this data. */
export function allowedCardStrings(text: CardText): Set<string> {
  const stats = [text.distance, text.steps, text.green];
  return new Set([
    text.wordmark,
    text.date,
    text.teemo,
    ...text.time.flatMap((p) => [p.value, p.unit]),
    ...stats.flatMap((s) => [s.value, s.unit, `${s.value} ${s.unit}`]),
  ]);
}

/** The card's numbers as one sentence for screen readers: "41 min, 2.9 km, 4,512 steps, 62% green". */
export function describeCard(text: CardText): string {
  const time = text.time.map((p) => `${p.value} ${p.unit}`).join(' ');
  const stats = [text.distance, text.steps, text.green].map((s) => `${s.value} ${s.unit}`);
  return [time, ...stats].join(', ');
}
