/*
 * DRAFT FOR THE OWNER'S AND LEGAL REVIEW. This is not legal advice and has not been
 * reviewed by a solicitor. Written from SPEC section 13 and from the code as it
 * stands (Dexie schema, the Worker and its D1 migrations, the Android manifest).
 *
 * Every place that needs a fact only the owner has is marked [OWNER: ...]
 * (legal name, address, contact email, effective date, and a few decisions).
 * `foundersPlaceholders()` lists them, and the build prints a warning while any
 * remain, so none ships by accident.
 *
 * Where the policy says what the software does, change it in the same commit as
 * the code (docs/audits/privacy.md, T30, checks the two against each other).
 *
 * Both the in-app routes (LegalPage.tsx) and the static pages (renderHtml.ts)
 * render from this one file, so they cannot drift apart.
 */

export type Block = { kind: 'p'; text: string } | { kind: 'ul'; items: string[] };

export interface LegalSection {
  id: string;
  title: string;
  blocks: Block[];
}

export interface LegalDocument {
  slug: 'privacy' | 'terms';
  title: string;
  /** The meta description of the static page. */
  description: string;
  intro: string;
  sections: LegalSection[];
}

const p = (text: string): Block => ({ kind: 'p', text });
const ul = (...items: string[]): Block => ({ kind: 'ul', items });

export const OWNER_EMAIL = '[OWNER: contact email for privacy requests]';
/** A personal project: Jack Trute, trading under the made-up name ProperApps (not a company). */
export const OWNER_NAME = 'Jack Trute, trading as ProperApps';
export const EFFECTIVE_DATE = '[OWNER: effective date, set on first public release]';

const PLACEHOLDER = /\[OWNER:[^\]]*\]/g;

/** Splits text into plain and `[OWNER: ...]` pieces, so both renderers can highlight the latter. */
export function splitPlaceholders(text: string): { text: string; placeholder: boolean }[] {
  const parts: { text: string; placeholder: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const at = match.index;
    if (at > last) parts.push({ text: text.slice(last, at), placeholder: false });
    parts.push({ text: match[0], placeholder: true });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), placeholder: false });
  return parts;
}

function textsOf(doc: LegalDocument): string[] {
  return [
    doc.intro,
    ...doc.sections.flatMap((s) => [
      s.title,
      ...s.blocks.flatMap((b) => (b.kind === 'p' ? [b.text] : b.items)),
    ]),
  ];
}

/** Every `[OWNER: ...]` still in the documents (and the effective date). */
export function foundersPlaceholders(docs: LegalDocument[] = [privacy, terms]): string[] {
  const found = new Set<string>([EFFECTIVE_DATE]);
  for (const doc of docs) {
    for (const text of textsOf(doc)) for (const m of text.matchAll(PLACEHOLDER)) found.add(m[0]);
  }
  return [...found];
}

export const privacy: LegalDocument = {
  slug: 'privacy',
  title: 'Privacy policy',
  description:
    'What Offlead stores on your phone, what it sends to its server, who processes it, and how to use your UK GDPR rights.',
  intro:
    'Offlead finds dog walks that fit your time. Almost everything it knows about you stays on your device. This page says exactly what does not, and what you can do about it.',
  sections: [
    {
      id: 'summary',
      title: 'The short version',
      blocks: [
        ul(
          'Your walks, routes and favourites are stored on your device only. We cannot see them.',
          'To find loops, the app sends the point you start from to our server. We use it to answer and do not log it.',
          'There are no accounts, no adverts and no tracking cookies.',
          'We count things like "a walk was started" with an anonymous code that changes every week. It cannot be traced back to you.',
          'You can wipe everything on your device at any time with "Delete all data" in Settings, and switch the anonymous counts off in Settings.',
          'When our server deletes something, our database backups keep a copy for 7 more days. See "Backups of our database".',
        ),
      ],
    },
    {
      id: 'who',
      title: 'Who is responsible',
      blocks: [
        p(`The controller of your data is ${OWNER_NAME}, "we" in this policy.`),
        p(`Contact: ${OWNER_EMAIL}.`),
        p(
          'Offlead is for dog owners, and is not aimed at children. If you think a child has used it and you want data removed, use the contact above.',
        ),
      ],
    },
    {
      id: 'device',
      title: 'What stays on your device',
      blocks: [
        p('These are saved in your browser or app storage and are never uploaded in this release:'),
        ul(
          'Your walks: start and end time, distance, duration, and the recorded track (a list of points with time and GPS accuracy).',
          'Loops you were shown or saved, your favourites, and which parks you have passed. A loop you were shown but did not walk or save is deleted from your device after 7 days. It includes the point you started from, which is why.',
          'On Android, a copy of the map around the loops you walk, so the map still draws with no signal. It holds up to 800 map tiles, the oldest dropped first.',
          'Photos you pick for a share card. They are drawn into the image on your device and are not uploaded by us.',
          'Your settings (units, theme, walking pace) and a random install code made on first use.',
        ),
        p(
          'The install code never leaves the device as it is. Only a hashed version, mixed with the current week, is ever sent (see "Anonymous counters" below).',
        ),
        p(
          'Location. The app asks for your location to find loops from where you are and to guide and record a walk. It uses it while the app is in use. On Android, recording a walk runs as a visible "Recording your walk" notification so that it keeps working with the screen off. Offlead never asks for "allow all the time" location. If you say no, you can type a postcode instead.',
        ),
      ],
    },
    {
      id: 'sent',
      title: 'What is sent to our server',
      blocks: [
        p(
          'Our server is a Cloudflare Worker. It receives only what it needs for each request, and its logs never contain coordinates or your install code.',
        ),
        ul(
          'Finding loops: the point you start from, rounded on your phone to about 100 m, the length you want, and a random request number. We reuse answers for nearby requests for 24 hours. We pass the rounded point to the routing providers listed below to draw the loops. We do not store it. The request number is stored only as a scrambled code (see "IP addresses and rate limiting"), so that the follow-up calls of one load count as one. It stops working after 10 minutes and is deleted in the next nightly clean-up.',
          'Finding a way home: your current position and the point you started from, as they are. We pass them to the routing providers to draw the way back, and do not store them.',
          'A postcode you type: the app sends it to our server inside the request, not in the web address, and we look it up through postcodes.io. We do not log it. We keep the answer for up to 30 days in a cache, filed under a scrambled form of the postcode (a keyed hash that cannot be turned back into it without our secret key), not linked to you.',
          "Walkers' off-lead scores: to show them on loop cards, the app asks for the scores of parks in an area around your start. The area is rounded outwards to a grid of about 1 km, so it names a neighbourhood, not a street.",
          'Dog spots and green space data: your device asks our server for map data files. These requests say which file you want, not where you are.',
          'Off-lead reports: when you answer "Was off-lead OK?", we store the park, your answer (yes, no or not sure), and the day. Not the time, and not where you were.',
          'Anonymous counters: see the next section.',
        ),
      ],
    },
    {
      id: 'counters',
      title: 'Anonymous counters and reports',
      blocks: [
        p(
          'We count a short list of events, such as the app opening, loops being shown, a walk starting or finishing (with a rough length bucket), a share, and an off-lead report. This tells us whether Offlead works. Each event carries a code made by hashing your install code with the current week, so it changes every Monday and one week cannot be joined to the next.',
        ),
        ul(
          'The counters table keeps totals per day and event. It records how many different installs there were as an approximate count, never a list of codes.',
          'Off-lead reports: so that one person cannot vote twice on a park in a day, the server keeps a scrambled (HMAC) form of your weekly code and of your IP address, apart from your answer, for that day only, and deletes it in the nightly clean-up that follows. The answer itself is stored as the park, the answer and the day, so once that clean-up has run it cannot be linked to anyone in our live database. We delete individual reports after 90 days. The running totals per park, which hold nothing about you, stay. Backups keep deleted rows for 7 more days (see "Backups of our database").',
          'Counters hold no coordinates, no device identifiers and no third-party analytics code.',
        ),
        p(
          'You can switch the counters off. In Settings, "Share anonymous usage counts" is on by default. When you switch it off, the app stops counting at once, throws away any counts it has not sent yet, and does not send your hashed install code for counting. This does not affect off-lead reports, which you send only when you answer.',
        ),
        p(
          'Aggregate daily counters, which hold nothing about you, are kept. [OWNER: this page used to promise 13 months, but nothing deletes these counters yet. Choose a period and add the delete, or keep this wording.]',
        ),
      ],
    },
    {
      id: 'ip',
      title: 'IP addresses and rate limiting',
      blocks: [
        p(
          'To stop abuse and to stay inside free usage limits, the server limits how often one install and one network address can ask for loops, reports or counters. For this it uses your IP address, but it stores only a scrambled form (an HMAC), in counters. The address itself is not written to a database.',
        ),
        ul(
          "Per-address counters: for each kind of request, the server counts how much of the day's allowance one address has used, so that one address cannot use it all up for everyone. The counter is filed under a scrambled form of the address and the day, and holds a number, not what you asked for.",
          'Per-install counters work the same way, with your weekly install hash, for an hour or a day.',
          'How long they last: a counter stops counting when its hour or day ends, and the nightly clean-up deletes it a day later, so each one exists for two days at most. Backups keep it 7 more days (see "Backups of our database").',
          'For IPv6 addresses, the counter uses the first half of the address (a /64), which is shared by one home or phone, not the whole address.',
          'The totals for a whole day, over all callers, hold no address.',
        ),
        p(
          'Cloudflare, which runs our server and website, sees IP addresses as part of delivering web traffic (see "Who processes your data").',
        ),
      ],
    },
    {
      id: 'errors',
      title: 'Crash reports (Sentry)',
      blocks: [
        p(
          'Offlead can send crash and error reports to Sentry so we can fix bugs. This is switched off until we configure it, and we will update this page the day we do. When it is on, the app removes latitude, longitude, other coordinates, the addresses of map tiles, postcodes, ids and any query part of a web address from a report before it leaves your device. It sends no screen recording, no screenshot, no IP address from the app and no user id, and it leaves out the console and the map and postcode requests that led up to the error. A report can include the error message, the type of phone and browser, and the app version.',
        ),
        p(
          'On Android we have switched off Sentry\'s own native crash reporting. We cannot clean those reports before they leave your phone, so we do not use it. That means a crash in the Android part of the app is not sent to Sentry. Only errors in the app\'s own code are, cleaned as above. If you install from Google Play, Google may separately collect crash reports from people who share diagnostics (see "Who processes your data").',
        ),
      ],
    },
    {
      id: 'backups',
      title: 'Backups of our database',
      blocks: [
        p(
          'Our database (Cloudflare D1) keeps automatic backups, so that its owner can restore it to any moment in the last 7 days. We cannot switch this off. So when this page says we delete something from the server, we mean that it is deleted from the live database, and that a copy stays in the backups until 7 days after that.',
        ),
        ul(
          'It applies to everything the nightly clean-up deletes: the scrambled codes that stop duplicate reports, the scrambled counters, the install buckets used to count distinct installs, and individual reports after their 90 days.',
          'For up to 7 days after the clean-up, a report could therefore in principle still be matched to the scrambled codes of its day, from a backup. Only the account owner can open a backup, and nothing in the app reads from one.',
          'Backups hold only what the live database held, so they contain no coordinates, no postcodes and no unscrambled IP addresses or install codes.',
        ),
        p(
          'The 7 days is the length on the Cloudflare plan we use. If it changes, we will change it here.',
        ),
      ],
    },
    {
      id: 'processors',
      title: 'Who processes your data',
      blocks: [
        p('These companies handle data for us or serve data to the app:'),
        ul(
          'Cloudflare (Pages, Workers, D1, R2): hosts the website, the server and our database, with its backups. Requests to our site and server pass through Cloudflare.',
          'openrouteservice, run by HeiGIT: draws walking routes from the start point we send. Requests come from our server.',
          'The GraphHopper server we use for walking routes: it receives the same route requests. [OWNER: name the hosting company and country once chosen; until then routes come from openrouteservice only]',
          'OpenFreeMap: serves the map tiles and map fonts straight to your device, so it sees your IP address and the map area you view. It does not need an account from you.',
          'postcodes.io: turns a UK postcode into a place. We send it only the postcode you type, from our server.',
          'Sentry: crash reports, once switched on (see above).',
          'Google Play: if you install the Android app from Google Play, Google handles the download, updates and any data Play collects under its own policy.',
        ),
        p(
          "Some of these are outside the UK. Where personal data is transferred, it is covered by the UK adequacy regulations, the UK addendum to standard contractual clauses, or the provider's own approved safeguards. [OWNER: confirm transfer mechanisms with each provider]",
        ),
      ],
    },
    {
      id: 'basis',
      title: 'Why we may use your data',
      blocks: [
        p('Under UK GDPR we rely on:'),
        ul(
          'Contract (Article 6(1)(b)): to find and guide your walk, which is what you asked the app to do.',
          'Legitimate interests (Article 6(1)(f)): to keep the service safe and running (rate limiting), and to understand whether it works (anonymous counters, crash reports). We keep this to a minimum and it has little effect on you.',
          'Consent (Article 6(1)(a)): for your device location, which you grant in your browser or phone and can withdraw there at any time.',
        ),
        p(
          'We use no cookies or trackers that would need a consent banner, on the app or on this website.',
        ),
      ],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        p(
          'You have the rights of access, rectification, erasure, restriction, portability and objection, and the right to withdraw consent, under UK GDPR. Because almost everything is on your device, most of them work like this:',
        ),
        ul(
          'See your data: open Walks, Stats and Settings in the app. That is everything we hold about your walks.',
          'Delete your data: Settings, then "Delete all data". This empties the database on your device, the saved copy of the map, and the app’s saved settings in the browser. On Android it also clears any walk still being recorded, the app’s web cache and any exported walk files. Uninstalling the app or clearing site data does the same.',
          'Stop location: switch it off in your browser or phone settings at any time.',
          'Object to counting: switch off "Share anonymous usage counts" in Settings.',
          "Server-side data: we do not hold anything that identifies you, so we usually cannot find your data to show or delete it. Reports hold nothing that links them to anyone once their day's clean-up has run, and counters are keyed to a scrambled address or a code that changes weekly. Anything we delete is gone from our backups 7 days later. If you think we hold something about you, write to us and we will look and answer within one month.",
          "Complain: if you are unhappy, tell us first. You can also complain to the Information Commissioner's Office at ico.org.uk.",
        ),
        p(`To use any right, or ask a question, contact ${OWNER_EMAIL}.`),
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        p(
          'If what Offlead does with data changes, we will update this page before the change goes live and change the date at the top. Release 2 may add optional uploads of walks; that would need your agreement first.',
        ),
      ],
    },
  ],
};

export const terms: LegalDocument = {
  slug: 'terms',
  title: 'Terms of use',
  description:
    'The terms for using Offlead: use it safely, check the route yourself, and what we are and are not responsible for.',
  intro:
    'These terms are short on purpose. By using Offlead you agree to them. If you do not, please do not use the app.',
  sections: [
    {
      id: 'service',
      title: 'What Offlead is',
      blocks: [
        p(
          `Offlead is a free app and website, provided by ${OWNER_NAME}, that suggests dog-walk loops, guides you round them and records your walk. It has no accounts.`,
        ),
      ],
    },
    {
      id: 'safety',
      title: 'Walk safely',
      blocks: [
        ul(
          'Routes are suggestions made from map data. They can be wrong, closed, flooded, unlit or on private land. Look at where you are, and follow signs and the law.',
          '"Off-lead likely" is an estimate from park size and walkers\' reports. It is not permission. Check local signs and bylaws, keep control of your dog, and use a lead wherever a lead is required or your dog is not reliable.',
          'Do not use your phone while crossing roads or in traffic.',
          "You are responsible for your own safety and your dog's.",
        ),
      ],
    },
    {
      id: 'use',
      title: 'Using the service fairly',
      blocks: [
        ul(
          'Do not try to break, overload or scrape the service, or to get round its limits.',
          'Report an off-lead answer only for a place you have visited, and only truthfully.',
          "The open-source map data we use belongs to its owners; the credits are in the app's map information.",
        ),
      ],
    },
    {
      id: 'content',
      title: 'What is yours',
      blocks: [
        p(
          'Your walks, photos and share images are yours and stay on your device. When you share an image, you decide where it goes. We do not claim any rights over it. The Offlead name, design and Teemo artwork belong to us.',
        ),
      ],
    },
    {
      id: 'liability',
      title: 'Our responsibility',
      blocks: [
        p(
          'The service is provided as it is, free, and may change or stop. We take care over it but cannot promise it is always available or that routes are accurate. Nothing in these terms limits liability that cannot be limited by law, such as for death or personal injury caused by negligence, or for fraud. Subject to that, we are not liable for loss that was not reasonably foreseeable, or for loss from relying on a route or an off-lead estimate. [OWNER: legal review of this paragraph]',
        ),
      ],
    },
    {
      id: 'law',
      title: 'Changes and the law',
      blocks: [
        p(
          'We may update these terms, and the date above shows when. Continuing to use Offlead means you accept the update. These terms are governed by the law of England and Wales, and its courts have jurisdiction, though if you are a consumer elsewhere in the UK you keep the rights you have under your local law.',
        ),
        p(`Questions: ${OWNER_EMAIL}.`),
      ],
    },
  ],
};

export const legalDocuments = { privacy, terms } as const;
