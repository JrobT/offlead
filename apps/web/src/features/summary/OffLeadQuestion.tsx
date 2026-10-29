// "Was off-lead OK in [park]?" on the walk summary (SPEC F6, DESIGN.md §9).
// One answer for the first park the walk passed that the Worker can know
// (ids from the pipeline). Only the park id and the answer are sent: never a
// position or an install id (decision 67). The phone remembers which parks it
// reported today (reportedToday.ts) and doesn't ask again about one of them. A
// 409 is not an error either: the Worker says the park has had its 20 reports
// today, so the park counts as reported and a calm line replaces the question.
import {
  OffLeadAnswer,
  ParkIdSchema,
  ReportResponseSchema,
  type ReportRequest,
} from '@offlead/core';
import { useEffect, useRef, useState } from 'react';
import { ApiFailure, postJson } from '../../lib/api/client';
import { trackOffLeadReport } from '../../lib/telemetry';
import { Button } from '../../ui/Button';
import { offLeadStrings as t } from './offLeadStrings';
import { markReported, reportedToday } from './reportedToday';

type Answer = ReportRequest['answer'];
type Status = 'asking' | 'sending' | 'thanked' | 'full' | 'gone';

const ANSWERS: readonly Answer[] = OffLeadAnswer.options;

/**
 * The first id of a walk's parks that the Worker can know. The parks table
 * only holds named OSM areas (`osm:` ids), so a fixture slug or an `os:` id
 * would only get a 404: never ask about those.
 */
export function reportablePark(parkIds: readonly string[]): string | undefined {
  return parkIds.find((id) => id.startsWith('osm:') && ParkIdSchema.safeParse(id).success);
}

/**
 * Sends one report; resolves 'sent', 'duplicate' (already reported today on this phone), 'full'
 * (a 409: the park has had its reports for today) or 'failed'. Anything but a failure is
 * remembered for the rest of the day, so the park isn't asked about again.
 */
export async function sendReport(
  parkId: string,
  answer: Answer,
): Promise<'sent' | 'duplicate' | 'full' | 'failed'> {
  if (reportedToday(parkId)) return 'duplicate';
  try {
    const body: ReportRequest = { parkId, answer };
    await postJson('/reports', body, ReportResponseSchema);
    markReported(parkId);
    trackOffLeadReport();
    return 'sent';
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 409) {
      markReported(parkId);
      return 'full';
    }
    return 'failed';
  }
}

export function OffLeadQuestion({
  parkIds,
  parkName,
}: {
  parkIds: readonly string[];
  /** The park's name, when known. */
  parkName?: string;
}) {
  const parkId = reportablePark(parkIds);
  // Already reported today (another walk, or this summary opened again): don't ask twice.
  const [status, setStatus] = useState<Status>(() =>
    parkId && reportedToday(parkId) ? 'gone' : 'asking',
  );
  const [failed, setFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // The question is replaced by the thank-you (or park-full) line; keep focus on the page.
  const replaced = status === 'thanked' || status === 'full';
  useEffect(() => {
    if (replaced) wrapRef.current?.focus();
  }, [replaced]);
  if (!parkId || status === 'gone') return null;

  const answer = async (value: Answer) => {
    if (status === 'sending') return;
    setStatus('sending');
    setFailed(false);
    const result = await sendReport(parkId, value);
    if (result === 'sent') setStatus('thanked');
    else if (result === 'full') setStatus('full');
    else if (result === 'duplicate') setStatus('gone');
    else {
      setFailed(true);
      setStatus('asking');
    }
  };

  // One wrapper and one live region stay mounted through every state, so what they say (thanks,
  // or "didn't send") is written into a region that already exists and is spoken. The visible
  // lines are plain text. Focus goes to the wrapper when the question is replaced.
  const done = status === 'thanked' ? t.thanks : status === 'full' ? t.full : '';
  const live = done || (failed ? t.failed : '');
  return (
    <div ref={wrapRef} tabIndex={-1} className="outline-none">
      <p role="status" className="sr-only" data-testid="report-live">
        {live}
      </p>
      {done ? (
        <p
          data-testid={status === 'full' ? 'report-full' : 'report-thanks'}
          className="rounded-lg bg-primary-soft p-space-3 text-body font-semibold text-primary"
        >
          {done}
        </p>
      ) : (
        <section
          aria-labelledby="off-lead-question"
          data-testid="off-lead-question"
          className="flex flex-col gap-space-2 rounded-lg bg-surface p-space-3"
        >
          <h2 id="off-lead-question" className="font-display text-subtitle font-extrabold">
            {t.question(parkName)}
          </h2>
          <div role="group" aria-label={t.groupLabel} className="flex flex-wrap gap-space-2">
            {ANSWERS.map((a) => (
              <Button
                key={a}
                variant="secondary"
                // aria-disabled keeps focus on the pressed answer while it sends.
                aria-disabled={status === 'sending' || undefined}
                onPress={() => void answer(a)}
              >
                {t[a]}
              </Button>
            ))}
          </div>
          <p className="min-h-6 text-body text-text-muted">{failed ? t.failed : ''}</p>
        </section>
      )}
    </div>
  );
}
