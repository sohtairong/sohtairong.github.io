// Turns a trip into the pages of its zine: a cover, an intro with the contents, the photos laid
// out one or two to a page, a colophon and a back cover. Everything has a sensible default, so a
// trip gets a zine without any extra work; Studio can then fine-tune it (see the `zine` fields in
// src/content.config.ts).
import type { ImageMetadata } from 'astro';
import { dateLabel, photoFiles, photosOf, type Trip } from './trips';

export type ZinePage =
  | { kind: 'cover'; img: ImageMetadata; alt: string; country: string; issue: string; date: string; cities: string; line: string }
  | { kind: 'intro'; num: string; issue: string; date: string; heading: string; paragraphs: string[]; contents: { num: string; title: string }[] }
  | { kind: 'photo'; num: string; img: ImageMetadata; alt: string; title: string; story: string; city: string; key: string; style: 'fill' | 'framed' | 'full' }
  | { kind: 'quote'; num: string; story: string; title: string }
  | { kind: 'bleed'; num: string; half: 'L' | 'R'; img: ImageMetadata; alt: string; title: string; story: string; city: string; key: string }
  | { kind: 'places'; num: string; country: string; cities: string }
  | { kind: 'colophon'; num: string; heading: string; text: string; link: string; href: string }
  | { kind: 'back'; next: string; issue: string; date: string; img?: ImageMetadata; alt: string; href: string };

export interface Zine {
  pages: ZinePage[];
  /** Pairs of pages as they lie open: [left, right]. The first spread is [null, cover]. */
  spreads: [ZinePage | null, ZinePage][];
  issue: string;
}

/** Whether a trip shows a zine at all. */
export const hasZine = (trip: Trip) => !trip.data.zine?.hidden && trip.data.photos.length >= 2;

const firstSentence = (s: string) => (/^[\s\S]*?[.!?](\s|$)/.exec(s.trim())?.[0] ?? s).trim();

/** The trip's "About this trip" text as plain paragraphs (Markdown emphasis and links stripped). */
function paragraphs(body: string | undefined): string[] {
  return (body ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`]/g, '').trim())
    .filter(Boolean);
}

type Block = ZinePage[];

export function buildZine(trip: Trip, all: Trip[]): Zine {
  const z = trip.data.zine ?? {};
  const photos = photosOf(trip);
  const chrono = [...all].sort((a, b) => a.data.date.localeCompare(b.data.date) || a.id.localeCompare(b.id));
  const n = chrono.findIndex((t) => t.id === trip.id);
  const issue = `Issue ${String(n + 1).padStart(2, '0')}`;
  const date = dateLabel(trip);
  const cities = trip.data.cities.join(' · ');
  const intro = paragraphs(trip.body);

  // Cover: the chosen photo, else the first featured one, else the first photo.
  const coverName = z.cover ? z.cover.split('/').pop() : '';
  const files = photoFiles(trip).map((f) => f.split(/[\\/]/).pop());
  const chosen = coverName ? files.indexOf(coverName) : -1;
  const cover = photos[chosen] ?? photos.find((p) => p.featured) ?? photos[0];

  // Which photos go inside: any with a title (or one set to a zine layout), minus the cover and
  // any marked "leave out". If none have titles yet, the featured ones.
  let inside = photos.filter((p) => p !== cover && p.zine !== 'skip' && (p.title || (p.zine && p.zine !== 'auto')));
  if (!inside.length) inside = photos.filter((p) => p !== cover && p.zine !== 'skip' && p.featured).slice(0, 12);
  if (!inside.length) inside = photos.filter((p) => p !== cover && p.zine !== 'skip').slice(0, 12);

  const blocks: Block[] = inside.map((p) => {
    const base = { img: p.src, alt: p.alt, title: p.title, story: p.story, city: p.city ?? '', key: p.key, num: '' };
    const style = p.zine && p.zine !== 'auto' ? p.zine : p.layout === 'wide' ? 'full' : 'auto';
    if (style === 'spread') return [{ kind: 'bleed', half: 'L', ...base }, { kind: 'bleed', half: 'R', ...base }];
    if (style === 'quote' && p.story) return [{ kind: 'quote', num: '', story: p.story, title: p.title }, { kind: 'photo', ...base, story: '', style: 'framed' }];
    const tall = p.src.height > p.src.width * 1.05;
    const fit = style === 'full' ? 'full' : style === 'framed' ? 'framed' : tall ? 'fill' : 'framed';
    return [{ kind: 'photo', ...base, style: fit }];
  });

  // Lay the blocks out so that two-page pieces start on a left-hand page. Page 0 is the cover
  // (a right-hand page) and page 1 the intro (left), so even positions are right-hand pages.
  const body: ZinePage[] = [];
  const queue = [...blocks];
  let at = 2; // the next free page
  while (queue.length) {
    let i = 0;
    if (queue[0].length === 2 && at % 2 === 0) {
      // A two-page piece would start on a right-hand page: bring a single page forward if there is one.
      const single = queue.findIndex((b) => b.length === 1);
      if (single > 0) i = single;
      else { body.push({ kind: 'places', num: '', country: trip.data.country, cities }); at++; continue; }
    }
    const [b] = queue.splice(i, 1);
    body.push(...b);
    at += b.length;
  }
  // The colophon sits on a left page facing the back cover.
  if (at % 2 === 0) { body.push({ kind: 'places', num: '', country: trip.data.country, cities }); at++; }

  const later = chrono[n + 1] ?? chrono[0];
  const laterCover = later && later.id !== trip.id ? (photosOf(later).find((p) => p.featured) ?? photosOf(later)[0]) : undefined;
  const pages: ZinePage[] = [
    { kind: 'cover', img: cover.src, alt: cover.alt, country: trip.data.country, issue, date, cities, line: z.line?.trim() || firstSentence(intro[0] ?? '') },
    { kind: 'intro', num: '', issue, date, heading: `${trip.data.country}, ${date}`, paragraphs: z.intro?.trim() ? paragraphs(z.intro) : intro, contents: [] },
    ...body,
    { kind: 'colophon', num: '', heading: `${trip.data.country}, ${date}`,
      text: `${inside.length + 1} of the ${photos.length} photos from this trip.`, link: `See all ${photos.length} photos →`, href: `/places/${trip.id}/` },
    later && later.id !== trip.id
      ? { kind: 'back', next: later.data.country, issue: `Issue ${String(chrono.indexOf(later) + 1).padStart(2, '0')}`, date: dateLabel(later), img: laterCover?.src, alt: laterCover?.alt ?? '', href: `/places/${later.id}/zine/` }
      : { kind: 'back', next: 'All places', issue, date, alt: '', href: '/#places' },
  ];

  // Page numbers, and the contents list on the intro page.
  pages.forEach((p, i) => { if ('num' in p) (p as { num: string }).num = String(i + 1); });
  const introPage = pages[1] as Extract<ZinePage, { kind: 'intro' }>;
  const seen = new Set<string>();
  for (const p of pages) {
    if ((p.kind === 'photo' || p.kind === 'bleed') && p.title && !seen.has(p.key)) { seen.add(p.key); introPage.contents.push({ num: p.num, title: p.title }); }
    if (p.kind === 'quote' && p.title && !seen.has(p.title)) { seen.add(p.title); introPage.contents.push({ num: p.num, title: p.title }); }
  }
  // Keep the intro page from overflowing: fewer contents lines when the intro text is long.
  const words = introPage.paragraphs.join(' ').length;
  const room = words > 650 ? 4 : words > 420 ? 7 : 10;
  if (introPage.contents.length > room) {
    const more = introPage.contents.length - (room - 1);
    introPage.contents = [...introPage.contents.slice(0, room - 1), { num: '', title: `and ${more} more` }];
  }
  if (words > 900) introPage.paragraphs = [firstSentence(introPage.paragraphs.join(' ').slice(0, 880)) + ' …'];

  const spreads: [ZinePage | null, ZinePage][] = [[null, pages[0]]];
  for (let i = 1; i < pages.length; i += 2) spreads.push([pages[i], pages[i + 1]]);
  return { pages, spreads, issue };
}
