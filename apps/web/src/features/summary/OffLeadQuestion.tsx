// "Was off-lead OK in [park]?" on the walk summary (SPEC F6, DESIGN.md §9).
// One answer for the first park the walk passed that the Worker can know
// (ids from the pipeline). Only the park id and the weekly install hash are
// sent: never a position. A 409 (already reported today) is not an error: the
// question just goes away.
import {
  OffLeadAnswer,
  ParkIdSchema,
  ReportResponseSchema,
  type ReportRequest,
} from '@offlead/core';
import { useEffect, useRef, useState } from 'react';
import { ApiFailure, postJson } from '../../lib/api/client';
import { installHash } from '../../lib/installHash';
import { trackOffLeadReport } from '../../lib/telemetry';
import { loadSettings } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { offLeadStrings as t } from './offLeadStrings';

type Answer = ReportRequest['answer'];
type Status = 'asking' | 'sending' | 'thanked' | 'gone';

const ANSWERS: readonly Answer[] = OffLeadAnswer.options;

/**
 * The first id of a walk's parks that the Worker can know. The parks table
 * only holds named OSM areas (`osm:` ids), so a fixture slug or an `os:` id
 * would only get a 404: never ask about those.
 */
export function reportablePark(parkIds: readonly string[]): string | undefined {
  return parkIds.find((id) => id.startsWith('osm:') && ParkIdSchema.safeParse(id).success);
}

/** Sends one report; resolves 'sent', 'duplicate' (409) or 'failed'. */
export async function sendReport(
  parkId: string,
  answer: Answer,
): Promise<'sent' | 'duplicate' | 'failed'> {
  try {
    const { settings } = await loadSettings();
    const hash = await installHash(settings.installId);
    await postJson('/reports', { parkId, answer, installHash: hash }, ReportResponseSchema);
    trackOffLeadReport();
    return 'sent';
  } catch (error) {
    return error instanceof ApiFailure && error.status === 409 ? 'duplicate' : 'failed';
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
  const [status, setStatus] = useState<Status>('asking');
  const [failed, setFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // The question is replaced by the thank-you line; keep focus on the page.
  useEffect(() => {
    if (status === 'thanked') wrapRef.current?.focus();
  }, [status]);
  if (!parkId || status === 'gone') return null;

  const answer = async (value: Answer) => {
    if (status === 'sending') return;
    setStatus('sending');
    setFailed(false);
    const result = await sendReport(parkId, value);
    if (result === 'sent') setStatus('thanked');
    else if (result === 'duplicate') setStatus('gone');
    else {
      setFailed(true);
      setStatus('asking');
    }
  };

  // One wrapper and one live region stay mounted through every state, so what they say (thanks,
  // or "didn't send") is written into a region that already exists and is spoken. The visible
  // lines are plain text. Focus goes to the wrapper when the question is replaced.
  const live = status === 'thanked' ? t.thanks : failed ? t.failed : '';
  return (
    <div ref={wrapRef} tabIndex={-1} className="outline-none">
      <p role="status" className="sr-only" data-testid="report-live">
        {live}
      </p>
      {status === 'thanked' ? (
        <p
          data-testid="report-thanks"
          className="rounded-lg bg-primary-soft p-space-3 text-body font-semibold text-primary"
        >
          {t.thanks}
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
