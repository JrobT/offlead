import {
  EFFECTIVE_DATE,
  legalIsDraft,
  splitInline,
  type Block,
  type LegalDocument,
} from './content';
import { MADE_BY, propaAppsMarkSvg } from '../ui/propaAppsMarkArt';
import { legalStrings } from './legalStrings';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/**
 * "Offlead is made by" and the PropaApps mark, for the footer of the static pages (landing,
 * privacy, terms). Inline SVG, no script, no request. The same line as `MadeBy` in the app.
 */
export function renderMadeBy(): string {
  return `<p class="made"><span>${escapeHtml(MADE_BY)}</span>${propaAppsMarkSvg()}</p>`;
}

function inline(text: string): string {
  return splitInline(text)
    .map((part) =>
      part.placeholder
        ? `<mark>${escapeHtml(part.text)}</mark>`
        : part.href
          ? `<a href="${escapeHtml(part.href)}" rel="noopener noreferrer">${escapeHtml(part.text)}</a>`
          : escapeHtml(part.text),
    )
    .join('');
}

function block(b: Block): string {
  return b.kind === 'p'
    ? `<p>${inline(b.text)}</p>`
    : `<ul>${b.items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`;
}

/**
 * The article for a static legal page (`privacy/index.html`, `terms/index.html`),
 * rendered from the same data as the in-app page (LegalPage.tsx). No script.
 */
export function renderLegalArticle(doc: LegalDocument): string {
  const toc = doc.sections
    .map((s) => `<li><a href="#${s.id}">${escapeHtml(s.title)}</a></li>`)
    .join('');
  const sections = doc.sections
    .map(
      (s) =>
        `<section aria-labelledby="${s.id}-h"><h2 id="${s.id}-h">${escapeHtml(s.title)}</h2>${s.blocks.map(block).join('')}</section>`,
    )
    .join('\n');
  return [
    '<!--email_off-->',
    '<article class="legal">',
    `<h1>${escapeHtml(doc.title)}</h1>`,
    `<p class="meta">${escapeHtml(legalStrings.updatedLabel)} ${inline(EFFECTIVE_DATE)}</p>`,
    ...(legalIsDraft() ? [`<p class="note">${escapeHtml(legalStrings.reviewNote)}</p>`] : []),
    `<p class="lede">${inline(doc.intro)}</p>`,
    `<nav aria-label="${escapeHtml(legalStrings.contentsLabel)}" class="toc"><h2>${escapeHtml(legalStrings.contentsLabel)}</h2><ol>${toc}</ol></nav>`,
    sections,
    '</article>',
    '<!--/email_off-->',
  ].join('\n');
}
