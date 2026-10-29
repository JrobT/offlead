import { describe, expect, it } from 'vitest';
import {
  convertPaceForm,
  paceLimitsShown,
  parseManualPace,
  parsePaceForm,
  perMinuteText,
  perStepText,
  seedPaceForm,
} from './paceSettings';
import { settingsStrings as t } from './settingsStrings';

const STANDARD = { metresPerMinute: 72, metresPerStep: 0.7 };

describe('the manual pace fields in miles', () => {
  it('shows miles per hour to one decimal and inches per step as a whole number', () => {
    expect(perMinuteText('mi', 72)).toBe('2.7');
    expect(perStepText('mi', 0.7)).toBe('28');
    expect(perMinuteText('mi', 80.4672)).toBe('3.0');
    expect(perStepText('mi', 0.762)).toBe('30');
  });

  it('keeps metres in kilometres, as before', () => {
    expect(perMinuteText('km', 72)).toBe('72');
    expect(perStepText('km', 0.7)).toBe('0.7');
  });

  it('derives the limits from the stored ones, rounded inwards', () => {
    expect(paceLimitsShown('km')).toEqual({ perMinute: [40, 140], perStep: [0.4, 1.1] });
    expect(paceLimitsShown('mi')).toEqual({ perMinute: [1.5, 5.2], perStep: [16, 43] });
  });

  it('keeps the ends of the shown limits inside the stored ones', () => {
    const { perMinute, perStep } = paceLimitsShown('mi');
    for (const mph of perMinute) {
      for (const inches of perStep) {
        const pace = parseManualPace(String(mph), String(inches), 'mi');
        expect(pace).toBeDefined();
        expect(pace!.metresPerMinute).toBeGreaterThanOrEqual(40);
        expect(pace!.metresPerMinute).toBeLessThanOrEqual(140);
        expect(pace!.metresPerStep).toBeGreaterThanOrEqual(0.4);
        expect(pace!.metresPerStep).toBeLessThanOrEqual(1.1);
      }
    }
  });

  it('parses mph and inches back to metres', () => {
    const pace = parseManualPace('3', '30', 'mi')!;
    expect(pace.metresPerMinute).toBeCloseTo(80.4672, 4);
    expect(pace.metresPerStep).toBeCloseTo(0.762, 4);
    expect(parseManualPace('2,7', '28', 'mi')!.metresPerMinute).toBeCloseTo(72.4205, 3);
  });

  it('rejects values outside the shown limits, and the metric numbers typed in miles', () => {
    expect(parseManualPace('1.4', '28', 'mi')).toBeUndefined();
    expect(parseManualPace('5.3', '28', 'mi')).toBeUndefined();
    expect(parseManualPace('3', '15', 'mi')).toBeUndefined();
    expect(parseManualPace('3', '44', 'mi')).toBeUndefined();
    expect(parseManualPace('72', '0.7', 'mi')).toBeUndefined();
    expect(parseManualPace('', '28', 'mi')).toBeUndefined();
    expect(parseManualPace('fast', '28', 'mi')).toBeUndefined();
  });

  it('still rejects miles-sized numbers in kilometres', () => {
    expect(parseManualPace('3', '28', 'km')).toBeUndefined();
    expect(parseManualPace('80', '0,75', 'km')).toEqual({
      metresPerMinute: 80,
      metresPerStep: 0.75,
    });
  });
});

describe('round trips', () => {
  it('saving an unchanged form in miles gives back the stored pace exactly', () => {
    for (const pace of [
      STANDARD,
      { metresPerMinute: 72.3456, metresPerStep: 0.7123 },
      { metresPerMinute: 40, metresPerStep: 0.4 },
      { metresPerMinute: 140, metresPerStep: 1.1 },
    ]) {
      const form = seedPaceForm('mi', pace);
      expect(parsePaceForm(form, 'mi')).toEqual(pace);
    }
  });

  it('keeps the other field exact when only one is changed', () => {
    const form = { ...seedPaceForm('mi', STANDARD), perMinute: '3.0' };
    const pace = parsePaceForm(form, 'mi')!;
    expect(pace.metresPerMinute).toBeCloseTo(80.4672, 4);
    expect(pace.metresPerStep).toBe(0.7);
  });

  it('kilometres to miles and back leaves the stored value alone', () => {
    const km = seedPaceForm('km', STANDARD);
    const mi = convertPaceForm(km, 'km', 'mi');
    expect(mi.perMinute).toBe('2.7');
    expect(mi.perStep).toBe('28');
    const back = convertPaceForm(mi, 'mi', 'km');
    expect(back).toEqual(km);
    expect(parsePaceForm(back, 'km')).toEqual(STANDARD);
  });

  it('a typed value is converted to the new units, even out of range, and becomes the anchor', () => {
    const km = { ...seedPaceForm('km', STANDARD), perMinute: '90', perStep: '5' };
    const mi = convertPaceForm(km, 'km', 'mi');
    expect(mi.perMinute).toBe('3.4');
    expect(mi.perStep).toBe('197');
    expect(mi.anchor.metresPerMinute).toBe(90);
    expect(mi.anchor.metresPerStep).toBe(5);
    // 5 m per step is too long: the converted field is still rejected on save.
    expect(parsePaceForm(mi, 'mi')).toBeUndefined();
    expect(convertPaceForm(mi, 'mi', 'km').perMinute).toBe('90');
  });

  it('a field that is not a number returns to the stored value', () => {
    const km = { ...seedPaceForm('km', STANDARD), perMinute: '', perStep: 'abc' };
    const mi = convertPaceForm(km, 'km', 'mi');
    expect(mi.perMinute).toBe('2.7');
    expect(mi.perStep).toBe('28');
  });

  it('typing the shown value again counts as unchanged', () => {
    const form = { ...seedPaceForm('mi', STANDARD), perMinute: '2.70', perStep: '28' };
    expect(parsePaceForm(form, 'mi')).toEqual(STANDARD);
  });
});

describe('copy', () => {
  it('labels the fields and words the error in the shown units', () => {
    expect(t.perMinuteLabel.km).toBe('Metres per minute');
    expect(t.perStepLabel.km).toBe('Metres per step');
    expect(t.perMinuteLabel.mi).toBe('Miles per hour');
    expect(t.perStepLabel.mi).toBe('Inches per step');
    const mi = paceLimitsShown('mi');
    expect(t.paceError('mi', mi.perMinute, mi.perStep)).toBe(
      'Pick 1.5 to 5.2 miles per hour and 16 to 43 inches per step.',
    );
    const km = paceLimitsShown('km');
    expect(t.paceError('km', km.perMinute, km.perStep)).toBe(
      'Pick 40 to 140 metres per minute and 0.4 to 1.1 metres per step.',
    );
  });
});
