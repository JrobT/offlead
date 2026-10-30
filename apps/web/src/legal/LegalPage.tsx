import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { Fragment } from 'react';
import { useGoBack } from '../app/back';
import { Screen, useDocumentTitle } from '../app/Screen';
import { MadeBy } from '../ui/PropaAppsMark';
import { EFFECTIVE_DATE, legalIsDraft, privacy, splitInline, terms, type Block } from './content';
import type { LegalDocument } from './content';
import { legalStrings as t } from './legalStrings';

/** Text with every `[OWNER: ...]` highlighted, so a reviewer cannot miss one, and links as links. */
function Text({ children }: { children: string }) {
  return (
    <>
      {splitInline(children).map((part, i) =>
        part.placeholder ? (
          <mark key={i} className="rounded-sm bg-primary-soft px-1 text-text">
            {part.text}
          </mark>
        ) : part.href ? (
          <a
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2"
          >
            {part.text}
          </a>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  if (block.kind === 'p') {
    return (
      <p className="m-0 mt-space-2 max-w-[65ch]">
        <Text>{block.text}</Text>
      </p>
    );
  }
  return (
    <ul className="m-0 mt-space-2 flex max-w-[65ch] list-disc flex-col gap-space-2 pl-space-4">
      {block.items.map((item) => (
        <li key={item}>
          <Text>{item}</Text>
        </li>
      ))}
    </ul>
  );
}

/**
 * A legal document as an app screen (Settings links here). The same content is
 * also built as a plain static page (see vite.site.ts), which is what search
 * engines and the Play listing get; this one is what the app shows, including
 * inside the Android app where there is no server.
 */
export function LegalPage({ doc }: { doc: LegalDocument }) {
  useDocumentTitle(doc.title);
  const goBack = useGoBack();
  return (
    <main className="min-h-dvh bg-bg font-body text-text">
      <Screen insetTop className="pb-space-6">
        <button
          type="button"
          onClick={goBack}
          className="ol-press -ml-space-2 flex min-h-touch items-center gap-space-1 rounded-md px-space-2 font-body text-body font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
        >
          <CaretLeft size={20} aria-hidden="true" />
          {t.back}
        </button>
        <h1 className="m-0 mt-space-2 font-display text-display-l font-black">{doc.title}</h1>
        <p className="m-0 mt-space-2 text-small text-text-muted">
          {t.updatedLabel} <Text>{EFFECTIVE_DATE}</Text>
        </p>
        {legalIsDraft() && (
          <p className="m-0 mt-space-3 rounded-md bg-surface p-space-3 text-small text-text-muted">
            {t.reviewNote}
          </p>
        )}
        <p className="m-0 mt-space-4 max-w-[65ch] text-body">
          <Text>{doc.intro}</Text>
        </p>
        {doc.sections.map((s) => (
          <section key={s.id} aria-labelledby={`${s.id}-h`} className="mt-space-5">
            <h2 id={`${s.id}-h`} className="m-0 font-display text-title font-extrabold">
              {s.title}
            </h2>
            {s.blocks.map((b, i) => (
              <BlockView key={i} block={b} />
            ))}
          </section>
        ))}
        <footer className="mt-space-6">
          <MadeBy />
        </footer>
      </Screen>
    </main>
  );
}

export const PrivacyPage = () => <LegalPage doc={privacy} />;
export const TermsPage = () => <LegalPage doc={terms} />;
