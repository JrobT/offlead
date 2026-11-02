/*
 * The privacy policy and terms. Not legal advice, and not reviewed by a solicitor.
 * Written for SPEC decision 67 (no personal data on the server), with decisions
 * 51, 52 and 60 to 65, from the code and the contract in `packages/core/src/api.ts`.
 * Routing runs on our own GraphHopper server at Oracle Cloud in London (decision 69).
 * The DPIA behind it is `docs/audits/dpia.md`; the inventory is
 * `docs/audits/privacy.md`.
 *
 * A place that still needs a fact only the owner has is marked [OWNER: ...]. None
 * is left since the release on 29 October 2026. `foundersPlaceholders()` lists any
 * that are added; while one remains the build prints a warning and both pages show
 * the "Draft for review" note, so none ships by accident.
 *
 * Where the policy says what the software does, change it in the same commit as
 * the code (`docs/audits/privacy.md` checks the two against each other), and
 * change Play's Data safety answers (`tasks/play-release.md` §6) to match.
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

/** A personal project: Jack Trute, trading under the made-up name PropaApps (not a company). */
export const OWNER_NAME = 'Jack Trute, trading as PropaApps';
/** Decision 73: required by Google Play, on the listing and as the policy's point of contact. */
export const CONTACT_EMAIL = 'propaapps@gmail.com';
/**
 * When the policy or terms last changed (first release 29 October 2026; postcodes looked up on
 * the phone from 30 October 2026; a contact email from 31 October 2026; Offlead Unlock from 1
 * November 2026). Change it whenever the policy or terms change.
 */
export const EFFECTIVE_DATE = '1 November 2026';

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

const LINK = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;

export interface InlinePart {
  text: string;
  placeholder: boolean;
  /** Set for a `[label](https://...)` link: `text` is the label. */
  href?: string;
}

/**
 * Splits text into plain pieces, `[OWNER: ...]` placeholders and `[label](https://...)` links
 * (https only), so both renderers show the placeholders highlighted and the links as links.
 */
export function splitInline(text: string): InlinePart[] {
  return splitPlaceholders(text).flatMap((part): InlinePart[] => {
    if (part.placeholder) return [part];
    const out: InlinePart[] = [];
    let last = 0;
    for (const match of part.text.matchAll(LINK)) {
      const at = match.index;
      if (at > last) out.push({ text: part.text.slice(last, at), placeholder: false });
      out.push({ text: match[1]!, placeholder: false, href: match[2]! });
      last = at + match[0].length;
    }
    if (last < part.text.length) out.push({ text: part.text.slice(last), placeholder: false });
    return out;
  });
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

/** Every `[OWNER: ...]` still in the documents or the effective date. */
export function foundersPlaceholders(
  docs: LegalDocument[] = [privacy, terms],
  effectiveDate: string = EFFECTIVE_DATE,
): string[] {
  const found = new Set<string>();
  for (const text of [effectiveDate, ...docs.flatMap(textsOf)]) {
    for (const m of text.matchAll(PLACEHOLDER)) found.add(m[0]);
  }
  return [...found];
}

/** Whether the pages still carry the "Draft for review" note (while any placeholder remains). */
export function legalIsDraft(): boolean {
  return foundersPlaceholders().length > 0;
}

export const privacy: LegalDocument = {
  slug: 'privacy',
  title: 'Privacy policy',
  description:
    'What Offlead keeps on your phone, the little that leaves it, who receives that, and your rights under UK data protection law.',
  intro:
    'Offlead finds dog walks that fit your time. It is an Android app so that your walks stay on your phone and nothing that leaves it says who you are. This page sets out exactly what does leave it, where it goes, and what you can do about it. The website at offlead.uk is for information only and does not run the app.',
  sections: [
    {
      id: 'summary',
      title: 'The short version',
      blocks: [
        ul(
          'Your walks, routes, history, settings and exported GPX files stay on your phone. We never see them.',
          'To find loops, the app sends only the map square you are in. The squares are a fixed grid, about 500 m across, and are the same for everyone. Your exact position never leaves the phone: everything the app asks our server for is worked out from the square, never from where you stand, and nothing sent with it identifies you or your phone.',
          'A postcode you type is looked up on your phone and never leaves it. The app downloads the list of postcodes for its area (for "SW4 0AA", the "SW" list) from our own website and finds it there.',
          'Routes are drawn by our own server in London (UK), hosted by Oracle Cloud. It receives only the centre of that square and the rounded walk length, and keeps no logs.',
          '"Find a way home" is worked out on your phone.',
          'There are no accounts, no adverts, no tracking cookies, no crash reporting, and no install id or any other identifier.',
          'We count things like "a walk was started" as plain daily totals that hold nothing about you. This is on by default, and you can switch it off in Settings.',
          'Our server code never reads or stores IP addresses. Cloudflare, which hosts our website and server, sees them to deliver traffic, as any web host must.',
          '"Delete all data" in Settings wipes everything Offlead keeps on your phone.',
        ),
      ],
    },
    {
      id: 'who',
      title: 'Who is responsible',
      blocks: [
        p(
          `Offlead is made by ${OWNER_NAME}, "we" in this policy. We hold no personal data about you: what reaches our server cannot be linked to anyone, and everything about your walks stays on your phone. So there is no account and nothing for us to look up. Questions about this policy or your rights: ${CONTACT_EMAIL}.`,
        ),
        p(
          'Offlead is for people in the UK aged 13 and over. It is not meant for younger children.',
        ),
      ],
    },
    {
      id: 'device',
      title: 'What stays on your phone',
      blocks: [
        p('These are kept in the app\u2019s own storage on your phone. They are never uploaded:'),
        ul(
          'Your walks: start and end time, distance, duration, and the recorded track (a list of points with time and GPS accuracy).',
          'Loops you were shown or saved, your favourites, and the parks you have passed. A loop you were shown but did not walk or save is deleted from your phone after 7 days.',
          'Your places: pins you drop on the map, each with a name you choose and its position. They are private to your phone and are written into a GPX file only when you export one.',
          'Which parks you have answered "Was off-lead OK?" for today, so the app does not ask again.',
          'Your settings (units, theme, walking pace, and whether usage counts are on).',
          'On Android, a copy of the map around the loops you walk, so the map still draws with no signal. It holds up to 800 map tiles, the oldest dropped first.',
          'Photos you pick for a share card. They are drawn into the image on your phone and never uploaded by us.',
          'GPX files you export, of one walk or all of them. They are made on your phone and handed to your phone’s share sheet. Once you save or send one somewhere, that copy is yours to keep or delete.',
        ),
        p(
          'Location. The app asks for your location to find loops near you and to guide and record a walk, and uses it only while the app is in use. On Android, recording a walk shows a "Recording your walk" notification so that it keeps working with the screen off. Offlead never asks for "allow all the time" location. If you say no, you can type a postcode instead. You can change this at any time in your phone settings.',
        ),
        p(
          'Loops you send. When you send a loop to a friend, the app makes a link: https://offlead.uk/ followed by # and the loop\u2019s route. Everything after the # stays in the link. Browsers and Android never send it to a server, so it never reaches us. The route can show where the loop starts, so send it only to people you are happy to know that. Where the link goes after you pick an app on your phone\u2019s share sheet is up to that app and the person you send it to. If a friend opens the link in a web browser, our website sees an ordinary visit (their IP address, not the route), as with any web page.',
        ),
      ],
    },
    {
      id: 'sent',
      title: 'What leaves your phone, and where it goes',
      blocks: [
        p(
          'Nothing below carries your name, an account, an install id or any other identifier. Our server is a Cloudflare Worker; its code never reads or stores your IP address, and we have not switched on Cloudflare’s request logs.',
        ),
        ul(
          'Finding loops, to our server: the map square you are in (one square of a fixed grid about 500 m across, never your position), the length of walk you want rounded to a fixed step that everyone shares (50 m for most walks, wider for long ones, never your exact pace), the loops you have already been shown, and a random number made for that one search so that its follow-up calls count once against our daily limits. Our server plans loops around the centre of the square and keeps them in a cache for that square, so everyone in the same square gets the same loops. Your phone then starts each loop at its point nearest you. To draw the loops, our server sends the centre of the square and that rounded walk length, and nothing else about the request, to our own routing server, which Oracle Cloud hosts in London (UK) and which keeps no logs. If that server is down, it sends the same to openrouteservice instead (see "Who handles data for us").',
          "Walkers' off-lead scores, to our server: the app asks for the scores of parks in a box built from your map square: around the centre of the square, as wide as the walk is long, then widened outwards to a fixed grid of about 1 km. It is built from the square and the rounded length only, never from your position, so everyone in the same square asking for the same length of walk sends the same box. Nothing else is sent with it.",
          'Off-lead answers, to our server, only when you answer "Was off-lead OK?": the park, and your answer (yes, no or not sure). Nothing about you, your phone or your IP address is stored with it. We store the park, the answer and the day, add it to that park’s running totals, and delete the individual answer after 90 days. The totals per park, which hold nothing about anyone, are kept. Your phone, not our server, stops a second answer for the same park on the same day.',
          'Usage counts, to our server, unless you switch them off: see the next section.',
          'A postcode you type is looked up on your phone and is never sent anywhere. To find it, the app downloads the list of postcodes for its area, the letters at the start (for "SW4 0AA", the "SW" list, which covers a large part of south-west London), from our own website; the Android app has these lists built in. So all our website can see is the area, and we keep no record of it. No postcode service is involved, and our server never sees the postcode.',
          'Map tiles and map fonts come straight to your phone from OpenFreeMap, run by Hyperknot Software in Hungary. Like any map service, it sees your IP address and which part of the map you are looking at. Its privacy policy says its logs leave out IP addresses unless it is dealing with an attack, and are deleted after 7 days.',
          'Dog spots and green-space data, when we switch them on: the app reads parts of map data files from our server. To score loops, the parts it reads are worked out from your map square and the loops our server sent, never from your position. To show dog spots on the map, they follow the map on screen, much like map tiles. Our server code does not log which parts.',
          '"Find a way home" sends nothing: it is worked out on your phone from the loop on screen.',
        ),
      ],
    },
    {
      id: 'counters',
      title: 'Usage counts',
      blocks: [
        p(
          'To learn whether Offlead works and how to improve it, the app counts a short, fixed list of events: the app opening, loops being shown (how many, and a rough loading time), a loop being chosen, a walk starting or finishing (with a rough length band and how much of the loop was walked), a share, and an off-lead answer. Your phone keeps a small queue of these and sends them now and then.',
        ),
        ul(
          'What is sent is the event’s name and a small band such as "40-60min". No id, no place, no time of day, and nothing that tells one phone from another.',
          'Our server only adds each event to a total for that day. It keeps no record of single events or of who sent them.',
          'The daily totals are kept for 13 months, so we can compare a month with the same month a year before, then deleted by a daily clean-up.',
          'They are never shared with anyone or used for advertising.',
        ),
        p(
          'Counting is on by default. UK law allows this for statistics that improve a service, as long as we tell you and you can say no. To switch it off: Settings, then "Share anonymous usage counts", then Off. The app stops counting at once and throws away anything it has not sent. Switching it off does not change anything else in the app.',
        ),
      ],
    },
    {
      id: 'ip',
      title: 'IP addresses',
      blocks: [
        p(
          'Every request from your phone to any website or server carries your IP address, because that is how the answer finds its way back. Here is who sees it:',
        ),
        ul(
          'Our server code never reads, uses or stores it. Our limits against abuse are daily totals for the whole service, not per person or per address.',
          'Cloudflare, which hosts our website and server, sees it to deliver the traffic and protect its network. It handles it under its own terms and its data processing agreement with us. We have not switched on Cloudflare’s request logs, so we keep no record of addresses.',
          'OpenFreeMap sees it when your phone asks it for map tiles (see above).',
          'Our routing server (at Oracle) and openrouteservice never see it: they are called by our server, so what they see is the address of Cloudflare’s network, never yours.',
        ),
        p(
          'Because Cloudflare sees your IP address along with each request, in principle it could see an address next to the map square your phone asked about. We cannot: our code never receives the two together, and keeps neither.',
        ),
      ],
    },
    {
      id: 'errors',
      title: 'Crash reports',
      blocks: [
        p(
          'Offlead does not send crash or error reports to us or to any crash-reporting service. If you install from Google Play and have chosen to share diagnostics with Google, Google may collect crash reports for the app under its own policy, and shows us a summary without your identity.',
        ),
      ],
    },
    {
      id: 'unlock',
      title: 'Offlead Unlock (the optional purchase)',
      blocks: [
        p(
          'Offlead can be unlocked with a one-time purchase made through Google Play. You pay once, and the paid features are available on any Android device signed into the same Google account. Here is what happens when you unlock:',
        ),
        ul(
          'Google processes your payment and handles refunds under its own terms. We receive no payment details, name or email.',
          'The app asks Google Play whether this Google account owns the purchase and keeps a yes or no on your phone so the app works offline. We do not store purchases on our server.',
          'Google\u2019s own privacy policy applies to the purchase.',
        ),
      ],
    },
    {
      id: 'backups',
      title: 'Backups of our database',
      blocks: [
        p(
          'Our database (Cloudflare D1) holds only the off-lead answers and totals and the daily usage totals described above. It keeps automatic backups, so that it can be restored to any moment in the last 7 days, and we cannot switch this off. So when this page says we delete something, it is deleted from the live database, and the backups still hold it until 7 days after that. Only the account owner can open a backup, and nothing in the app reads from one.',
        ),
      ],
    },
    {
      id: 'processors',
      title: 'Who handles data for us',
      blocks: [
        ul(
          'Cloudflare (US company, worldwide network): hosts the website, our server and our database, with its backups. It acts for us under its data processing agreement.',
          'Oracle Cloud Infrastructure (Oracle is a US company; our server is in its London data centre, in the UK): hosts our own GraphHopper routing server, which draws walking routes. It receives, from our server only, the centre of a map square and the rounded walk length. It receives nothing from your phone, and the server keeps no logs of what it is asked. Oracle acts for us as the host, under its data processing terms.',
          'openrouteservice, run by HeiGIT in Germany: draws walking routes when our own routing server is down, from the same map-square centre and rounded walk length that our server sends. It receives nothing from your phone.',
          'OpenFreeMap (Hyperknot Software, Hungary): your phone talks to it directly for map tiles, as described above, under its own terms.',
          'Google Play: if you install the Android app from Google Play, Google handles the download, updates and anything Play itself collects, under its own policy.',
        ),
      ],
    },
    {
      id: 'transfers',
      title: 'Data outside the UK',
      blocks: [
        p(
          'Some of these providers are outside the UK. Each one is covered by the standard UK protections for that transfer:',
        ),
        ul(
          'Cloudflare: its data processing agreement includes the UK addendum to the EU standard contractual clauses, and Cloudflare is certified under the UK extension to the EU-US Data Privacy Framework (the "UK-US data bridge").',
          'Oracle: our routing server is in its London data centre, so what it receives is not sent outside the UK.',
          'HeiGIT (Germany) and OpenFreeMap (Hungary): the UK treats the European Economic Area as having adequate protection, so no extra paperwork is needed.',
          'Google: under Google’s own terms and transfer safeguards.',
        ),
      ],
    },
    {
      id: 'basis',
      title: 'Why the law lets us do this',
      blocks: [
        p(
          'Most of what leaves your phone says nothing about who you are, so data protection law does not apply to it. Where it might, for example your IP address while Cloudflare delivers a request, or the map square sent with it, we rely on these grounds under the UK GDPR:',
        ),
        ul(
          'Providing the service you ask for (Article 6(1)(b)): finding loops, showing walkers’ scores and the map.',
          'Our legitimate interests (Article 6(1)(f)): keeping a free service running and safe, counting usage to see whether it works, and collecting off-lead answers that help other walkers. These hold nothing that identifies you and have very little effect on you, and you can switch counting off.',
        ),
        p(
          'Storing the usage-count queue on your phone relies on the exception for statistics in the UK’s Privacy and Electronic Communications Regulations, which needs clear information (this page and the line under the switch) and a free, simple way to say no (the switch). We use no cookies, and nothing on the app or this website needs a consent banner.',
        ),
      ],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        p(
          'Under the UK GDPR you have the rights of access, rectification, erasure, restriction, portability and objection. Because your data is on your phone, you can use most of them yourself:',
        ),
        ul(
          'See or take your data: open Walks, Stats and Settings, or export your walks as GPX files.',
          'Delete it: Settings, then "Delete all data". This empties the app\u2019s database, the saved copy of the map, its saved settings and, on Android, any walk still being recorded, the app\u2019s web cache and its exported files. Uninstalling the app does the same.',
          'Stop location: switch it off in your phone settings.',
          'Object to counting: switch off "Share anonymous usage counts" in Settings.',
          'What we hold on our server (off-lead answers and totals, daily usage totals) is not linked to anyone, so there is no "your" part of it to find, show or delete.',
          "Complain: you can complain to the Information Commissioner's Office at ico.org.uk.",
        ),
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        p(
          'If what Offlead does with data changes, we will update this page before the change goes live and change the date at the top. A later version may add optional accounts that back up your walks; that would always be your choice.',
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
          `Offlead is a free app (with one optional in-app purchase), provided by ${OWNER_NAME}, that suggests dog-walk loops, guides you round them and records your walk. It is for people in the UK aged 13 and over, for personal use. It has no accounts.`,
        ),
      ],
    },
    {
      id: 'unlock',
      title: 'Offlead Unlock',
      blocks: [
        p(
          'Offlead can be unlocked with a one-time purchase through Google Play. The price shown in Google Play is a one-off payment, not a subscription. When you unlock, all current features listed in the Google Play store description are available on Android devices signed into the same Google account. We will not remove the features that were part of the unlock when you bought it without a good reason such as a legal or safety need. Refunds and cancellation rights are handled by Google Play\u2019s terms.',
        ),
      ],
    },
    {
      id: 'safety',
      title: 'Walk safely',
      blocks: [
        ul(
          'Routes are suggestions made from map data. They can be wrong, closed, flooded, unlit or on private land. Look at where you are, and follow signs and the law.',
          '"Off-lead likely" is an estimate from park size and walkers\' answers. It is not permission. Check local signs and bylaws, keep control of your dog, and use a lead wherever one is required or your dog is not reliable.',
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
          'Answer "Was off-lead OK?" only for a place you have visited, and only truthfully.',
          "The open map data we use belongs to its owners; the credits are in the app's map information and below.",
        ),
      ],
    },
    {
      id: 'credits',
      title: 'Open data we use',
      blocks: [
        ul(
          'Postcode positions in Great Britain come from OS Code-Point Open, under the Open Government Licence. Contains OS data © Crown copyright and database right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026. Contains National Statistics data © Crown copyright and database right 2026.',
          'Open access land boundaries come from the CRoW Act 2000 Access Layer, © Natural England copyright, under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Contains OS data © Crown copyright and database right 2026.',
          'Postcode positions in Northern Ireland are the middle of each postcode sector, worked out from addresses in OpenStreetMap: © OpenStreetMap contributors, under the Open Database Licence. That list is public under the same licence: [BT.json](https://offlead.uk/pc/2026-08-f89b9646/BT.json).',
          'Maps and routes: © OpenStreetMap contributors, OpenFreeMap, OpenMapTiles, and openrouteservice by HeiGIT.',
        ),
      ],
    },
    {
      id: 'content',
      title: 'What is yours',
      blocks: [
        p(
          'Your walks, photos, exports and share images are yours and stay on your phone. When you share an image or a file, you decide where it goes. We do not claim any rights over it. The Offlead name, design and Teemo artwork belong to us.',
        ),
      ],
    },
    {
      id: 'liability',
      title: 'Our responsibility to you',
      blocks: [
        p(
          'Offlead is free and is provided as it is. It may change or stop, and we cannot promise it will always be available or that routes and estimates are right.',
        ),
        p(
          'We are responsible for loss or damage you suffer that is a foreseeable result of our breaking these terms or failing to use reasonable care and skill. We are not responsible for loss or damage that is not foreseeable. If Offlead damages a device or digital content that belongs to you because we did not use reasonable care and skill, we will either repair the damage or pay you fair compensation.',
        ),
        p(
          'Nothing in these terms excludes or limits our liability for death or personal injury caused by our negligence, for fraud, or for anything else the law does not allow us to exclude or limit. Nothing in them affects your legal rights as a consumer.',
        ),
        p(
          'Offlead is for personal use. We are not responsible for any loss of business, profit or opportunity.',
        ),
      ],
    },
    {
      id: 'law',
      title: 'Changes and the law',
      blocks: [
        p(
          'We may update these terms, and the date at the top shows when. Continuing to use Offlead after a change means you accept it. These terms are governed by the law of England and Wales, and its courts have jurisdiction, but if you live in Scotland or Northern Ireland you can also bring a claim in your local courts and keep the rights your local law gives you.',
        ),
      ],
    },
  ],
};

export const legalDocuments = { privacy, terms } as const;
