// Studio's interface. Plain JavaScript, no framework.
// It keeps a copy of the site's content in `S`, shows one view at a time, and saves
// each change to the server a moment after you stop typing.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const h = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IMAGE = /\.(jpe?g|png|webp|heic|heif|tiff?)$/i;

let S = null;                     // everything from the server
let view = { kind: 'none' };      // { kind: 'trip', id } | { kind: 'site' }
let upload = null;                // { id, done, total, errors } while photos are being added
const main = $('#main');

// ---------------------------------------------------------------- server

async function api(method, path, body, { raw = false } = {}) {
  const init = { method, headers: { 'x-studio': '1' } };
  if (body !== undefined) {
    init.body = raw ? body : JSON.stringify(body);
    init.headers['content-type'] = raw ? 'application/octet-stream' : 'application/json';
  }
  let res;
  try { res = await fetch(path, init); }
  catch { throw new Error('Studio isn’t running any more. Start it again, then reload this page.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

// ---------------------------------------------------------------- saving

const pending = new Map();        // key → timer
const saving = new Set();
let saveError = '';

function setSaveState() {
  const el = $('#save-state');
  if (saveError) { el.className = 'save-state bad'; el.textContent = `Not saved: ${saveError}`; }
  else if (pending.size || saving.size) { el.className = 'save-state'; el.textContent = 'Saving…'; }
  else { el.className = 'save-state ok'; el.textContent = 'All changes saved'; }
}

function touch(key, delay = 700) {
  clearTimeout(pending.get(key));
  pending.set(key, setTimeout(() => save(key), delay));
  setSaveState();
}

function tripProblem(t) {
  if (!t.country.trim()) return 'Add a country or place name.';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(t.date)) return 'Choose the month of the trip.';
  return '';
}

async function save(key) {
  clearTimeout(pending.get(key));
  pending.delete(key);
  if (saving.has(key)) { touch(key, 300); return; }
  saving.add(key);
  setSaveState();
  try {
    if (key === 'about') {
      await api('PUT', '/api/about', S.about);
    } else {
      const trip = S.trips.find((t) => t.id === key);
      if (trip) {
        const problem = tripProblem(trip);
        if (problem) throw new Error(problem);
        const { trip: saved } = await api('PUT', `/api/trips/${encodeURIComponent(key)}`, trip);
        if (saved.id !== key) {           // the folder was renamed because country or month changed
          trip.id = saved.id;
          if (view.kind === 'trip' && view.id === key) view.id = saved.id;
          if (upload?.id === key) upload.id = saved.id;
          sortTrips();
          refreshHeaderLinks();
          if (currentTrip() === trip) rerenderPhotos();   // photo addresses changed with the folder name
        }
        renderSide();
      }
    }
    saveError = '';
  } catch (e) {
    saveError = e.message;
  } finally {
    saving.delete(key);
    setSaveState();
    refreshChanges();
  }
}

async function flush() {
  await Promise.all([...pending.keys()].map((k) => save(k)));
  while (saving.size) await new Promise((r) => setTimeout(r, 80));
}

let changesTimer;
function refreshChanges() {
  clearTimeout(changesTimer);
  changesTimer = setTimeout(async () => {
    try { S.changes = await api('GET', '/api/changes'); renderPublishButton(); renderStorage(); } catch { /* shown elsewhere */ }
  }, 400);
}

// ---------------------------------------------------------------- helpers

const sortTrips = () => S.trips.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
const currentTrip = () => (view.kind === 'trip' ? S.trips.find((t) => t.id === view.id) : null);
const plain = (name) => name.replace(/[\[\]]/g, '').trim().toLowerCase();
const knownCountry = (name) => S.countries.includes(plain(name));
const thumb = (trip, file, w = 480) => `/media/trips/${encodeURIComponent(trip.id)}/${encodeURIComponent(file)}?w=${w}`;

function monthLabel(t) {
  if (t.dateLabel) return t.dateLabel;
  const m = /^(\d{4})-(\d{2})$/.exec(t.date);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : 'No month yet';
}

function toast(text, opts) {
  const { action, onAction, bad = false, ms = 7000 } = opts || {};
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.innerHTML = `<span>${h(text)}</span>${action ? `<button type="button">${h(action)}</button>` : ''}`;
  if (action) $('button', el).addEventListener('click', () => { el.remove(); onAction(); });
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 12000 : ms);
}

function autosize(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

const dialog = $('#dialog');
function openDialog(html, { wide = false } = {}) {
  dialog.className = `dialog${wide ? ' wide' : ''}`;
  dialog.innerHTML = html;
  if (!dialog.open) dialog.showModal();
  return dialog;
}
dialog.addEventListener('click', (e) => {
  if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
});

/** A yes/no question inside the page (no browser pop-ups). */
function confirmBox({ title, text, yes, danger = false }) {
  return new Promise((resolve) => {
    openDialog(`<div class="inner"><h2>${h(title)}</h2><p class="muted" style="margin:0">${h(text)}</p>
      <div class="foot"><button class="btn" type="button" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" type="button" data-yes>${h(yes)}</button></div></div>`);
    const done = (v) => { dialog.close(); resolve(v); };
    $('[data-yes]', dialog).addEventListener('click', () => done(true));
    $('[data-no]', dialog).addEventListener('click', () => done(false));
    dialog.addEventListener('close', () => resolve(false), { once: true });
    $('[data-no]', dialog).focus();
  });
}

// ---------------------------------------------------------------- sidebar + top bar

// What a photo is missing: without a title or story its caption on the trip page is blank or thin.
function missingText(p) {
  const title = !p.title.trim(), story = !p.story.trim();
  return title && story ? 'No title or story' : title ? 'No title' : story ? 'No story' : '';
}
const missingCount = (t) => t.photos.filter((p) => missingText(p)).length;
function missingSummary(t) {
  const n = missingCount(t);
  return n ? `<span class="tag warn" id="missing-summary">${n} photo${n === 1 ? '' : 's'} without a title or story</span>` : '<span id="missing-summary"></span>';
}

// Photos ticked for a group action (by file name), in the trip being edited.
const picked = new Set();
const pickedOf = (t) => t.photos.filter((p) => picked.has(p.file));
function bulkBar(t) {
  const n = pickedOf(t).length;
  if (!n) return '<div class="bulk" id="bulk" hidden></div>';
  const others = S.trips.filter((o) => o.id !== t.id && !o.broken);
  return `<div class="bulk" id="bulk">
    <strong>${n} selected</strong>
    <span class="bulk-group"><input type="text" id="bulk-city" placeholder="City for all selected" list="city-list" aria-label="City for the selected photos"><button class="btn small" type="button" data-act="bulk-city">Set city</button></span>
    <button class="btn small" type="button" data-act="bulk-star-on" title="Show the selected photos in the home page row">★ Add to carousel</button>
    <button class="btn small" type="button" data-act="bulk-star-off">Take off carousel</button>
    ${others.length ? `<span class="bulk-group"><select id="bulk-to" aria-label="Trip to move the selected photos to">${others.map((o) => `<option value="${h(o.id)}">${h(o.country)} · ${h(monthLabel(o))}</option>`).join('')}</select><button class="btn small" type="button" data-act="bulk-move">Move</button></span>` : ''}
    <button class="btn small danger" type="button" data-act="bulk-remove">Remove</button>
    <span class="bulk-end"><button class="link" type="button" data-act="bulk-all">Select all</button><button class="link" type="button" data-act="bulk-none">Clear</button></span>
  </div>`;
}
function refreshBulk() {
  const t = currentTrip(), el = $('#bulk');
  if (t && el) el.outerHTML = bulkBar(t);
}

// Photos under this many pixels on their longer side look soft on large screens.
const SMALL_PX = 1600;
const isSmall = (p) => p.px > 0 && p.px < SMALL_PX;
const SMALL_HELP = 'To get full-size photos out of the Photos app: File > Export > Export Photos, with Size set to Full Size and Quality to Maximum. Dragging a photo straight out of Photos gives a small copy.';

function tripStatus(t) {
  if (t.broken) return '<span class="tag warn">Needs fixing</span>';
  if (!t.photos.length) return '<span class="tag warn">No photos yet</span>';
  if (t.draft) return '<span class="tag">Hidden</span>';
  if (missingCount(t)) return `<span class="tag warn" title="Photos without a title or story">${missingCount(t)} to caption</span>`;
  return '';
}

function renderSide() {
  $('#nav-site').setAttribute('aria-current', view.kind === 'site');
  $('#trip-list').innerHTML = S.trips.map((t) => `
    <li><button class="trip-item" type="button" data-nav="trip" data-id="${h(t.id)}" aria-current="${view.kind === 'trip' && view.id === t.id}">
      ${t.photos[0] ? `<img src="${h(thumb(t, t.photos[0].file, 120))}" alt="">` : '<span class="noimg"></span>'}
      <span><span class="t">${h(t.country || 'Untitled trip')}</span>
      <span class="s">${h(monthLabel(t))} · ${t.photos.length} photo${t.photos.length === 1 ? '' : 's'} ${tripStatus(t)}</span></span>
    </button></li>`).join('') || '<li class="muted" style="padding:8px 12px">No trips yet.</li>';
}

function refreshHeaderLinks() {
  const t = currentTrip();
  $('#preview-link').href = t && t.photos.length && !t.draft ? `${S.preview}/places/${t.id}/` : S.preview;
}

function renderPublishButton() {
  const c = S.changes;
  const tag = $('#branch');
  if (tag) {
    tag.hidden = !c.branch || c.live !== false;
    tag.textContent = `Test version: ${c.branch || ''}`;
    tag.title = `You are editing the test version “${c.branch}”. Publish saves it to GitHub, but the live site only changes when this version is made live.`;
  }
  const n = c.items.length + (c.count === 0 && c.unpushed > 0 ? 1 : 0);
  $('#publish-btn').innerHTML = n ? `Publish <span class="count">${n}</span>` : 'Publish';
  $('#publish-btn').title = n ? 'Send your changes to the live site' : 'Nothing new to publish';
}

// How much of GitHub's 1 GB the project uses, shown at the bottom of the side panel.
function renderStorage() {
  const s = S.changes?.storage, el = $('#storage');
  if (!el) return;
  if (!s) { el.hidden = true; return; }
  const size = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : b >= 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const share = s.used / s.limit, pct = Math.min(100, Math.max(1, Math.round(share * 100)));
  const photos = S.trips.reduce((n, t) => n + t.photos.length, 0);
  const level = share >= 0.9 ? 'full' : share >= 0.7 ? 'high' : '';
  const room = photos >= 5 && s.content > 0 ? Math.max(0, Math.floor((s.limit - s.used) / (s.content / photos))) : null;
  const note = level === 'full' ? 'Nearly full. Remove photos you don’t need, or ask about moving photos to other storage.'
    : level === 'high' ? 'Getting full. Worth thinning out photos you don’t need.'
    : room !== null ? `Room for about ${room.toLocaleString()} more photos at your current average.` : 'Plenty of room.';
  el.hidden = false;
  el.className = `storage ${level}`;
  el.title = `Photos and text now: ${size(s.content)}. Including earlier versions and removed photos that GitHub still keeps: ${size(s.history)}. GitHub asks that a project stays under about 1 GB. Cropped photos count twice because the original is kept.`;
  el.innerHTML = `<span class="storage-top"><span>Storage</span><span>${size(s.used)} of 1 GB</span></span>
    <span class="meter" role="progressbar" aria-label="Storage used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span>
    <span class="storage-note">${note}</span>`;
}

function renderChrome() {
  $('#brand-name').textContent = S.about.name ? ` · ${S.about.name}` : '';
  $('#side-foot').innerHTML = `${S.site ? `Live site: <a href="${h(S.site)}" target="_blank" rel="noopener">${h(S.site.replace(/^https?:\/\//, ''))}</a><br>` : ''}<button class="link quit" type="button" id="quit-studio" title="Stop Studio and the site preview on this computer">Quit Studio</button>`;
  renderSide();
  renderPublishButton();
  renderStorage();
  refreshHeaderLinks();
}

function go(next) {
  if (next.kind !== view.kind || next.id !== view.id) picked.clear();
  view = next;
  renderSide();
  refreshHeaderLinks();
  render();
  main.scrollIntoView({ block: 'start' });
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- trip view

function photoCard(t, p, i) {
  const n = t.photos.length;
  return `
  <li class="photo${picked.has(p.file) ? ' picked' : ''}" data-i="${i}">
    <label class="pick" title="Select this photo to change several at once"><input type="checkbox" data-pick ${picked.has(p.file) ? 'checked' : ''} aria-label="Select photo ${i + 1}"></label>
    <div class="pic">
      <button class="thumb" type="button" data-act="zoom" title="See it larger"><img src="${h(thumb(t, p.file, 320))}" alt="" loading="lazy" draggable="false"></button>
      <div class="order">
        <button class="icon-btn" type="button" data-act="earlier" title="Move earlier" aria-label="Move earlier" ${i === 0 ? 'disabled' : ''}>←</button>
        <span class="icon-btn handle" draggable="true" title="Drag to reorder" aria-hidden="true">⠿</span>
        <button class="icon-btn" type="button" data-act="later" title="Move later" aria-label="Move later" ${i === n - 1 ? 'disabled' : ''}>→</button>
      </div>
      <span class="num">${String(i + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}</span>
      <span class="tag warn missing" ${missingText(p) ? '' : 'hidden'}>${missingText(p)}</span>
      ${isSmall(p) ? `<span class="tag warn small-px" title="This photo is only ${p.px} pixels on its longer side, so it looks soft on large screens. Use Replace to swap in the full-size photo.">Small · ${p.px} px</span>` : ''}
    </div>
    <div class="fields">
      <input class="title" type="text" data-p="title" value="${h(p.title)}" placeholder="Title" aria-label="Title of photo ${i + 1}">
      <textarea data-p="story" rows="2" placeholder="The story behind it" aria-label="Story for photo ${i + 1}">${h(p.story)}</textarea>
      <div class="row2">
        <input type="text" data-p="city" value="${h(p.city)}" placeholder="City" list="city-list" aria-label="City for photo ${i + 1}">
        <select data-p="layout" aria-label="Size on the trip page for photo ${i + 1}">
          <option value="" ${p.layout !== 'wide' ? 'selected' : ''}>Size: normal</option>
          <option value="wide" ${p.layout === 'wide' ? 'selected' : ''}>Size: large (2 columns)</option>
        </select>
      </div>
      <div class="row2">
        <select data-p="zine" aria-label="How photo ${i + 1} appears in the zine" title="How this photo appears in the trip’s zine">
          ${ZINE_CHOICES.map(([v, label]) => `<option value="${v}" ${(p.zine || '') === v ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <button class="link" type="button" data-act="zine-cover" aria-pressed="${t.zine?.cover === p.file}" title="Put this photo on the zine’s cover">${t.zine?.cover === p.file ? '✓ Zine cover' : 'Use as zine cover'}</button>
      </div>
      <details class="more" ${p.alt ? 'open' : ''}><summary>Description for screen readers</summary>
        <input type="text" data-p="alt" value="${h(p.alt)}" placeholder="What the photo shows (optional; the title is used if empty)" aria-label="Description of photo ${i + 1}">
      </details>
      <div class="actions">
        <button class="star" type="button" data-act="star" aria-pressed="${p.featured}" title="Show this photo in the scrolling row on the home page">★ Home carousel</button>
        <button class="link" type="button" data-act="crop" title="Change this photo’s shape, for example tall to wide">${p.original ? 'Edit crop' : 'Crop'}</button>
        <button class="link" type="button" data-act="replace" title="Swap in a better file (for example the full-size photo). The title, story and position stay.">Replace…</button>
        <button class="link" type="button" data-act="hero" title="Use this as the big photo at the top of the home page">Use as top photo</button>
        <button class="link danger" type="button" data-act="remove">Remove</button>
      </div>
    </div>
  </li>`;
}

// ---- the trip's zine ----
const ZINE_CHOICES = [
  ['', 'Zine: automatic'],
  ['full', 'Zine: whole page'],
  ['framed', 'Zine: with a border'],
  ['spread', 'Zine: across two pages'],
  ['quote', 'Zine: story as a big quote'],
  ['skip', 'Zine: leave out'],
];
function zineCover(t) {
  return t.photos.find((p) => p.file === t.zine?.cover) || t.photos.find((p) => p.featured) || t.photos[0];
}
// Which photos go inside, the same way the site decides (src/lib/zine.ts).
function zineInside(t) {
  const cover = zineCover(t);
  const usable = t.photos.filter((p) => p !== cover && p.zine !== 'skip');
  const named = usable.filter((p) => p.title.trim() || p.zine);
  return named.length ? named : (usable.filter((p) => p.featured).length ? usable.filter((p) => p.featured) : usable).slice(0, 12);
}
function zineBlock(t) {
  const z = t.zine || (t.zine = { hidden: false, cover: '', line: '', intro: '' });
  const on = !z.hidden;
  const ready = t.photos.length >= 2;
  const cover = zineCover(t);
  const inside = zineInside(t);
  const first = (t.intro.trim().match(/^[\s\S]*?[.!?](\s|$)/)?.[0] || t.intro.trim()).replace(/\s+/g, ' ').trim();
  return `
    <div class="photos-head">
      <div><h2>Zine</h2><span class="muted">A flip-through magazine of this trip, made from its photos and words. It is at /places/${h(t.id)}/zine/ and linked from the trip page.</span></div>
      <div class="head-actions">${on && ready && !t.draft ? `<a class="btn small" href="${h(S.preview)}/places/${h(t.id)}/zine/" target="_blank" rel="noopener">Preview the zine ↗</a>` : ''}</div>
    </div>
    <div class="grid">
      <div class="f"><label class="check"><input type="checkbox" data-z="on" ${on ? 'checked' : ''}> Make a zine of this trip</label>
        ${on && !ready ? '<span class="help">It appears once the trip has at least two photos.</span>' : ''}</div>
      ${on ? `
      <div class="f s6 zine-cover">
        ${cover ? `<img src="${h(thumb(t, cover.file, 240))}" alt="">` : ''}
        <div><span class="label">Cover photo</span><span class="help">${z.cover && cover?.file === z.cover ? 'Chosen by you.' : 'The first ★ photo, until you choose one.'} To change it, press “Use as zine cover” on any photo below.</span></div>
      </div>
      <div class="f s6"><span class="label">What goes inside</span><span class="help">${inside.length} photo${inside.length === 1 ? '' : 's'}: every photo with a title, in the order below. Wide photos get a whole page. Use the “Zine” menu on a photo to give it a whole page or a border, spread it across both pages, turn its story into a big quote, or leave it out.</span></div>
      <div class="f"><label for="z-line">Line on the cover</label><input id="z-line" type="text" data-z="line" value="${h(z.line)}" placeholder="${h(first || 'A short line about the trip')}">
        <span class="help">Leave empty to use the first sentence of “About this trip”.</span></div>
      <div class="f"><label for="z-intro">Words on the first page</label><textarea id="z-intro" data-z="intro" rows="3" placeholder="Leave empty to use “About this trip”.">${h(z.intro)}</textarea></div>` : ''}
    </div>`;
}
function rerenderZine() {
  const t = currentTrip(), el = $('#zine-panel');
  if (t && el) { el.innerHTML = zineBlock(t); $$('textarea', el).forEach(autosize); }
}

function photosBlock(t) {
  const featured = t.photos.filter((p) => p.featured).length;
  const busy = upload && upload.id === t.id;
  return `
    <div class="photos-head">
      <div><h2>Photos</h2><span class="muted">${t.photos.length ? `${t.photos.length} in this trip · ${featured || 'the first 6'} in the home carousel · drag ⠿ or use the arrows to reorder` : 'Add photos to put this trip on the site.'}</span> ${missingSummary(t)} ${t.photos.some(isSmall) ? `<span class="tag warn" title="${h(SMALL_HELP)}">${t.photos.filter(isSmall).length} small photo${t.photos.filter(isSmall).length === 1 ? '' : 's'}</span>` : ''}</div>
      <div class="head-actions">
        ${t.photos.length > 1 ? '<button class="btn small" type="button" data-act="sort-taken" title="Put the photos in the order they were taken">Sort by date taken</button>' : ''}
        <button class="btn small" type="button" data-act="pick-photos">Add photos…</button>
        <button class="btn small" type="button" data-act="pick-folder">Add a folder…</button>
      </div>
    </div>
    ${busy ? `<div class="progress"><div class="bar"><i style="width:${Math.round((upload.done / upload.total) * 100)}%"></i></div><div class="txt">Adding photo ${Math.min(upload.done + 1, upload.total)} of ${upload.total}. Converting, resizing and removing location data…</div></div>` : ''}
    ${bulkBar(t)}
    <ul class="photo-grid" id="photo-grid">${t.photos.map((p, i) => photoCard(t, p, i)).join('')}</ul>
    <div class="dropzone" id="dropzone"><strong>Drop photos or a folder here</strong><span>iPhone HEIC photos are fine. Location data is removed from every photo.</span></div>
    <datalist id="city-list">${t.cities.map((c) => `<option value="${h(c)}">`).join('')}</datalist>`;
}

function mapNotice(t) {
  if (!t.country.trim() || t.map || knownCountry(t.country)) return '';
  return `<div class="notice">Studio doesn’t know where “${h(t.country)}” is, so it won’t appear on the map yet. Open “Map position” below and enter its latitude and longitude.</div>`;
}

function renderTrip() {
  const t = currentTrip();
  if (!t) return go({ kind: 'none' });
  if (t.broken) {
    main.innerHTML = `<div class="page-head"><div><h1>${h(t.id)}</h1></div></div>
      <div class="notice bad">Studio can’t read this trip’s file (src/content/trips/${h(t.id)}/index.md).\n${h(t.broken)}\n\nFix the file by hand, or delete the trip here and add it again.</div>
      <button class="btn danger" type="button" data-act="delete-trip">Delete this trip</button>`;
    return;
  }
  const ring = S.about.alsoVisited.some((v) => plain(typeof v === 'string' ? v : v.name) === plain(t.country));
  main.innerHTML = `
    <div class="page-head">
      <div><h1 id="trip-title">${h(t.country || 'Untitled trip')}<span class="muted">, ${h(monthLabel(t))}</span></h1>
        <p class="sub" id="trip-sub">${t.draft ? 'Hidden from the site.' : t.photos.length ? 'Shown on the site after you publish.' : 'Not on the site until it has a photo.'}</p></div>
      <div class="head-actions"><button class="btn danger" type="button" data-act="delete-trip">Delete trip</button></div>
    </div>
    <div id="trip-notices">${mapNotice(t)}</div>
    <section class="panel">
      <h2>Trip details</h2><p class="hint">Shown at the top of the trip’s page, in the list of places and on the map.</p>
      <div class="grid">
        <div class="f s4"><label for="t-country">Country or place</label><input id="t-country" type="text" data-t="country" value="${h(t.country)}" list="country-list" placeholder="Japan">
          ${ring ? '<span class="help">Its ring on the map becomes a solid dot once this trip has photos.</span>' : ''}</div>
        <div class="f s3"><label for="t-date">Month</label><input id="t-date" type="month" data-t="date" value="${h(t.date)}"></div>
        <div class="f s4"><label for="t-label">Shown instead of the month (optional)</label><input id="t-label" type="text" data-t="dateLabel" value="${h(t.dateLabel)}" placeholder="e.g. Home, ongoing"></div>
        <div class="f"><label for="t-cities">Cities, separated by commas</label><input id="t-cities" type="text" data-t="cities" value="${h(t.cities.join(', '))}" placeholder="Kyoto, Osaka, Tokyo"></div>
        <div class="f"><label for="t-intro">About this trip</label><textarea id="t-intro" data-t="intro" rows="3" placeholder="Why you went, how long you stayed, what the place felt like.">${h(t.intro)}</textarea>
          <span class="help">Leave a blank line to start a new paragraph.</span></div>
        <div class="f s6"><label class="check"><input type="checkbox" data-t="draft" ${t.draft ? 'checked' : ''}> Hide this trip from the site for now</label></div>
        <div class="f"><details class="more" ${t.map ? 'open' : ''}><summary>Map position</summary>
          <div class="grid">
            <div class="f s3"><label for="t-lat">Latitude</label><input id="t-lat" type="number" step="any" min="-90" max="90" data-t="lat" value="${t.map ? h(t.map.lat) : ''}" placeholder="35.01"></div>
            <div class="f s3"><label for="t-lng">Longitude</label><input id="t-lng" type="number" step="any" min="-180" max="180" data-t="lng" value="${t.map ? h(t.map.lng) : ''}" placeholder="135.77"></div>
            <div class="f s6"><span class="label">&nbsp;</span><span class="help">Leave both empty to place the dot at the centre of the country. To find a place’s numbers, right-click it in Google Maps.</span></div>
          </div></details></div>
      </div>
    </section>
    <section class="panel" id="zine-panel">${zineBlock(t)}</section>
    <section class="panel" id="photos-panel">${photosBlock(t)}</section>
    <datalist id="country-list">${countryOptions()}</datalist>`;
  $$('textarea', main).forEach(autosize);
}

function countryOptions() {
  const names = new Set([...S.countries.map((c) => c.replace(/\b[a-z]/g, (m) => m.toUpperCase()).replace(/^Usa$/, 'USA').replace(/^Uk$/, 'UK').replace(/^Uae$/, 'UAE'))]);
  for (const v of S.about.alsoVisited) names.add(typeof v === 'string' ? v : v.name);
  return [...names].sort().map((n) => `<option value="${h(n)}">`).join('');
}

function rerenderPhotos() {
  const t = currentTrip();
  const panel = $('#photos-panel');
  if (!t || !panel) return;
  panel.innerHTML = photosBlock(t);
  $$('textarea', panel).forEach(autosize);
  renderSide();
}

function movePhoto(t, from, to) {
  if (to < 0 || to >= t.photos.length || from === to) return;
  const [p] = t.photos.splice(from, 1);
  t.photos.splice(to, 0, p);
  rerenderPhotos();
  touch(t.id, 200);
}

async function removePhoto(t, i) {
  const [p] = t.photos.splice(i, 1);
  rerenderPhotos();
  await save(t.id);
  if (saveError) {                 // the trip couldn't be saved, so keep the photo
    t.photos.splice(i, 0, p);
    rerenderPhotos();
    return toast(`Couldn’t remove the photo: ${saveError}`, { bad: true });
  }
  let undo = null;
  try { undo = (await api('DELETE', `/api/trips/${encodeURIComponent(t.id)}/photos/${encodeURIComponent(p.file)}${p.original ? `?original=${encodeURIComponent(p.original)}` : ''}`)).undo; }
  catch (e) { toast(e.message, { bad: true }); }
  refreshChanges();
  toast(`Removed “${p.title || p.file}”.`, undo && {
    action: 'Undo',
    onAction: async () => {
      try {
        await api('POST', '/api/undo', { ...undo, id: t.id });
        t.photos.splice(Math.min(i, t.photos.length), 0, p);
        if (currentTrip() === t) rerenderPhotos(); else renderSide();
        touch(t.id, 0);
      } catch (e) { toast(e.message, { bad: true }); }
    },
  });
}

// ---------------------------------------------------------------- cropping

const SHAPES = [
  ['orig', 'Original shape'], ['1:1', 'Square'], ['3:2', 'Wide 3:2'], ['4:3', 'Wide 4:3'], ['16:9', 'Wide 16:9'],
  ['4:5', 'Tall 4:5'], ['2:3', 'Tall 2:3'], ['free', 'Free'],
];

/** Lets you choose which part of a photo to keep. The uncropped photo is kept, so this can always be changed back. */
async function cropDialog(t, i) {
  await flush();
  if (saveError) return toast(`Couldn’t save your last change: ${saveError}`, { bad: true });
  const p = t.photos[i];
  const source = p.original || p.file;
  openDialog(`<div class="inner crop">
    <div><h2>Crop photo</h2><p class="muted">Pick a shape, then drag the frame to choose what stays. Drag a corner to make it smaller. The full photo is kept, so you can change this later.</p></div>
    <div class="shapes" role="group" aria-label="Shape">${SHAPES.map(([k, label]) => `<button class="btn small" type="button" data-shape="${k}" aria-pressed="false">${label}</button>`).join('')}</div>
    <div class="crop-stage"><div class="crop-area"><img src="${h(thumb(t, source, 1600))}" alt="" draggable="false">
      <div class="crop-box" tabindex="0" aria-label="Crop frame. Arrow keys move it; hold Shift to resize."><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div></div>
    <div class="foot"><span class="muted" id="crop-info" style="margin-right:auto"></span>
      ${p.original ? '<button class="btn" type="button" data-uncrop>Remove crop</button>' : ''}
      <button class="btn" type="button" data-close>Cancel</button>
      <button class="btn primary" type="button" data-save-crop>Save crop</button></div>
  </div>`, { wide: true });

  const img = $('.crop-area img', dialog), box = $('.crop-box', dialog), info = $('#crop-info', dialog);
  await (img.complete && img.naturalWidth ? null : new Promise((ok) => { img.onload = img.onerror = ok; }));
  if (!img.naturalWidth) { dialog.close(); return toast('That photo couldn’t be opened.', { bad: true }); }
  const R = img.naturalWidth / img.naturalHeight;   // the photo's own shape
  let r = { x: 0, y: 0, w: 1, h: 1 };               // the frame, as fractions of the photo
  let lock = 0;                                     // width ÷ height to keep, 0 = free
  const MIN = 0.08;

  const draw = () => {
    box.style.left = `${r.x * 100}%`; box.style.top = `${r.y * 100}%`;
    box.style.width = `${r.w * 100}%`; box.style.height = `${r.h * 100}%`;
    const shape = (r.w * R) / r.h;
    info.textContent = `${shape > 1.05 ? 'Wide' : shape < 0.95 ? 'Tall' : 'Square'} · keeps ${Math.round(r.w * r.h * 100)}% of the photo`;
  };
  const setShape = (k) => {
    $$('[data-shape]', dialog).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.shape === k)));
    if (k === 'free') { lock = 0; return; }
    if (k === 'orig') { lock = R; r = { x: 0, y: 0, w: 1, h: 1 }; return draw(); }
    const [a, b] = k.split(':').map(Number);
    lock = a / b;
    // The largest frame of that shape, centred on where the frame is now.
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    let w = 1, hh = R / lock;
    if (hh > 1) { hh = 1; w = lock / R; }
    r = { w, h: hh, x: Math.min(1 - w, Math.max(0, cx - w / 2)), y: Math.min(1 - hh, Math.max(0, cy - hh / 2)) };
    draw();
  };
  $$('[data-shape]', dialog).forEach((b) => b.addEventListener('click', () => setShape(b.dataset.shape)));
  setShape(R < 1 ? '3:2' : 'orig');   // a tall photo starts with a wide frame, the usual reason to crop

  const resize = (corner, px, py) => {
    const ax = corner.includes('w') ? r.x + r.w : r.x, ay = corner.includes('n') ? r.y + r.h : r.y;   // the fixed corner
    const maxW = corner.includes('w') ? ax : 1 - ax, maxH = corner.includes('n') ? ay : 1 - ay;
    let w = Math.min(maxW, Math.max(MIN, corner.includes('w') ? ax - px : px - ax));
    let hh = Math.min(maxH, Math.max(MIN, corner.includes('n') ? ay - py : py - ay));
    if (lock) { w = Math.min(w, (maxH * lock) / R); hh = (w * R) / lock; }
    r = { w, h: hh, x: corner.includes('w') ? ax - w : ax, y: corner.includes('n') ? ay - hh : ay };
  };
  box.addEventListener('pointerdown', (e) => {
    e.preventDefault(); box.focus();
    const area = img.getBoundingClientRect(), corner = e.target.dataset.h;
    const start = { x: e.clientX, y: e.clientY, r: { ...r } };
    box.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (corner) resize(corner, (ev.clientX - area.left) / area.width, (ev.clientY - area.top) / area.height);
      else {
        r.x = Math.min(1 - r.w, Math.max(0, start.r.x + (ev.clientX - start.x) / area.width));
        r.y = Math.min(1 - r.h, Math.max(0, start.r.y + (ev.clientY - start.y) / area.height));
      }
      draw();
    };
    const stop = () => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', stop); box.removeEventListener('pointercancel', stop); };
    box.addEventListener('pointermove', move); box.addEventListener('pointerup', stop); box.addEventListener('pointercancel', stop);
  });
  box.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    if (e.shiftKey) resize('se', r.x + r.w + d[0] * 0.02 + (lock ? d[1] * 0.02 : 0), r.y + r.h + d[1] * 0.02);
    else { r.x = Math.min(1 - r.w, Math.max(0, r.x + d[0] * 0.02)); r.y = Math.min(1 - r.h, Math.max(0, r.y + d[1] * 0.02)); }
    draw();
  });

  const finish = async (path, body, done) => {
    $$('.foot .btn', dialog).forEach((b) => { b.disabled = true; });
    try {
      const out = await api('POST', `/api/trips/${encodeURIComponent(t.id)}/photos/${encodeURIComponent(p.file)}/${path}`, body);
      p.file = out.file; p.original = out.original;
      dialog.close();
      if (currentTrip() === t) rerenderPhotos();
      renderSide(); refreshChanges(); toast(done);
    } catch (e) { $$('.foot .btn', dialog).forEach((b) => { b.disabled = false; }); toast(e.message, { bad: true }); }
  };
  $('[data-save-crop]', dialog).addEventListener('click', () => {
    const whole = r.w > 0.995 && r.h > 0.995;
    if (whole && !p.original) return dialog.close();
    return whole ? finish('uncrop', {}, 'Crop removed. The full photo is back.') : finish('crop', r, 'Photo cropped.');
  });
  $('[data-uncrop]', dialog)?.addEventListener('click', () => finish('uncrop', {}, 'Crop removed. The full photo is back.'));
}

async function deleteTrip(t) {
  const ok = await confirmBox({
    title: `Delete ${t.country || 'this trip'}?`,
    text: `This removes the trip and its ${t.photos.length} photo${t.photos.length === 1 ? '' : 's'} from the site. You can undo straight afterwards.`,
    yes: 'Delete trip', danger: true,
  });
  if (!ok) return;
  clearTimeout(pending.get(t.id)); pending.delete(t.id);
  try {
    const { undo } = await api('DELETE', `/api/trips/${encodeURIComponent(t.id)}`);
    S.trips = S.trips.filter((x) => x !== t);
    go(S.trips[0] ? { kind: 'trip', id: S.trips[0].id } : { kind: 'none' });
    refreshChanges();
    toast(`Deleted ${t.country || 'the trip'}.`, {
      action: 'Undo', ms: 12000,
      onAction: async () => {
        try { await api('POST', '/api/undo', undo); await load({ kind: 'trip', id: undo.id }); }
        catch (e) { toast(e.message, { bad: true }); }
      },
    });
  } catch (e) { toast(e.message, { bad: true }); }
}

// ---------------------------------------------------------------- adding photos

async function filesFromDrop(dt) {
  const entries = [...(dt.items ?? [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...(dt.files ?? [])];
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) out.push(await new Promise((res, rej) => entry.file(res, rej)));
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

const photosOnly = (files) => files.filter((f) => IMAGE.test(f.name) && !f.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

function pickFiles({ folder = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (folder) input.webkitdirectory = true;
    else input.accept = 'image/*,.heic,.heif';
    input.addEventListener('change', () => resolve(photosOnly([...input.files])));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

async function addPhotos(trip, files) {
  files = photosOnly(files);
  if (!files.length) { toast('No photos found in what you dropped.', { bad: true }); return; }
  if (upload) { toast('Still adding the last batch. Try again in a moment.'); return; }
  upload = { id: trip.id, done: 0, total: files.length, errors: [] };
  const added = [];
  if (currentTrip() === trip) rerenderPhotos();
  for (const [order, file] of files.entries()) {
    try {
      const r = await api('POST', `/api/trips/${encodeURIComponent(upload.id)}/photos?name=${encodeURIComponent(file.name)}`, file, { raw: true });
      added.push({ ...r, order });
    } catch (e) { upload.errors.push(e.message); }
    upload.done++;
    const bar = $('.progress .bar i'); const txt = $('.progress .txt');
    if (bar && currentTrip() === trip) {
      bar.style.width = `${Math.round((upload.done / upload.total) * 100)}%`;
      txt.textContent = upload.done < upload.total ? `Adding photo ${upload.done + 1} of ${upload.total}. Converting, resizing and removing location data…` : 'Finishing…';
    }
  }
  // New photos go in the order they were taken.
  added.sort((a, b) => (a.takenAt ?? Infinity) - (b.takenAt ?? Infinity) || a.order - b.order);
  let featured = trip.photos.filter((p) => p.featured).length;
  for (const a of added) trip.photos.push({ file: a.file, taken: a.taken || '', px: a.px || 0, title: '', story: '', city: '', alt: '', featured: featured++ < 6, original: '', layout: '', zine: '' });
  const errors = upload.errors;
  upload = null;
  if (currentTrip() === trip) { rerenderPhotos(); const sub = $('#trip-sub'); if (sub && !trip.draft && trip.photos.length) sub.textContent = 'Shown on the site after you publish.'; }
  else renderSide();
  await save(trip.id);
  refreshHeaderLinks();
  if (added.length) toast(`Added ${added.length} photo${added.length === 1 ? '' : 's'}. Now give them titles and stories.`);
  const small = added.filter((a) => a.px && a.px < SMALL_PX).length;
  if (small) toast(`${small} of the ${added.length} photo${added.length === 1 ? ' is' : 's are'} small (under ${SMALL_PX} pixels) and will look soft on large screens.\n${SMALL_HELP}`, { bad: true, ms: 14000 });
  if (errors.length) toast(`${errors.length} photo${errors.length === 1 ? '' : 's'} couldn’t be added:\n${errors.slice(0, 3).join('\n')}`, { bad: true });
}

// Swaps a photo's file for a better one, keeping its words and its place in the trip.
async function replacePhoto(t, i, file) {
  if (!file) return;
  if (!IMAGE.test(file.name)) return toast('That isn’t a photo Studio can use.', { bad: true });
  await flush();
  if (saveError) return toast(`Couldn’t save your last change: ${saveError}`, { bad: true });
  const p = t.photos[i], before = p.px;
  toast('Preparing the new photo…', { ms: 2500 });
  try {
    const r = await api('POST', `/api/trips/${encodeURIComponent(t.id)}/photos/${encodeURIComponent(p.file)}/replace?name=${encodeURIComponent(file.name)}`, file, { raw: true });
    Object.assign(p, { file: r.file, original: '', px: r.px, taken: r.taken || p.taken });
    if (currentTrip() === t) rerenderPhotos();
    renderSide(); refreshChanges();
    toast(r.px < SMALL_PX ? `Replaced, but the new photo is still small (${r.px} pixels).\n${SMALL_HELP}` : `Replaced${before ? `: ${before} → ${r.px} pixels` : ''}. Its title, story and position are unchanged.`, r.px < SMALL_PX ? { bad: true, ms: 12000 } : undefined);
  } catch (e) { toast(e.message, { bad: true }); }
}

// Puts a trip's photos in the order they were taken. Photos with no known date keep their order, after the dated ones.
function sortByTaken(t) {
  const dated = t.photos.filter((p) => p.taken).length;
  if (!dated) return toast('Studio doesn’t know when these photos were taken. It records the date when a photo is added or replaced, starting from this version.');
  const order = t.photos.map((p, i) => ({ p, i }));
  order.sort((a, b) => (a.p.taken && b.p.taken ? a.p.taken.localeCompare(b.p.taken) : a.p.taken ? -1 : b.p.taken ? 1 : 0) || a.i - b.i);
  t.photos = order.map((o) => o.p);
  rerenderPhotos(); touch(t.id, 200);
  toast(dated < t.photos.length ? `Sorted. ${t.photos.length - dated} photo${t.photos.length - dated === 1 ? ' has' : 's have'} no known date and ${t.photos.length - dated === 1 ? 'is' : 'are'} at the end.` : 'Sorted by date taken.');
}

async function newTripDialog(files = []) {
  files = photosOnly(files);
  let month = '';
  if (files[0]) { try { month = (await api('POST', '/api/probe', files[0], { raw: true })).date; } catch { /* leave empty */ } }
  if (!month) { const d = new Date(); month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  openDialog(`<form method="dialog" id="new-trip-form">
    <h2>New trip</h2>
    <div class="grid">
      <div class="f s8"><label for="n-country">Country or place</label><input id="n-country" type="text" required list="n-countries" placeholder="Taiwan" autocomplete="off"><datalist id="n-countries">${countryOptions()}</datalist></div>
      <div class="f s4"><label for="n-date">Month</label><input id="n-date" type="month" required value="${h(month)}"></div>
      <div class="f"><label for="n-cities">Cities, separated by commas (optional)</label><input id="n-cities" type="text" placeholder="Taipei, Jiufen"></div>
      <div class="f"><span class="label">Photos</span>
        <div class="dropzone" id="n-drop"><strong id="n-count">${files.length ? `${files.length} photo${files.length === 1 ? '' : 's'} ready to add` : 'Drop photos or a folder here'}</strong>
          <span>${files.length && month ? 'The month was read from the first photo.' : 'You can also add them after creating the trip.'}</span>
          <div class="row"><button class="btn small" type="button" data-pick="photos">Choose photos…</button><button class="btn small" type="button" data-pick="folder">Choose a folder…</button></div></div></div>
    </div>
    <p class="notice bad" id="n-error" hidden></p>
    <div class="foot"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">Create trip</button></div>
  </form>`);
  const setFiles = async (f) => {
    files = photosOnly(f);
    $('#n-count').textContent = files.length ? `${files.length} photo${files.length === 1 ? '' : 's'} ready to add` : 'No photos found';
    if (files[0]) { try { const d = (await api('POST', '/api/probe', files[0], { raw: true })).date; if (d) $('#n-date').value = d; } catch { /* keep */ } }
  };
  $$('[data-pick]', dialog).forEach((b) => b.addEventListener('click', async () => setFiles(await pickFiles({ folder: b.dataset.pick === 'folder' }))));
  const drop = $('#n-drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); setFiles(await filesFromDrop(e.dataTransfer)); });
  $('#new-trip-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const { trip } = await api('POST', '/api/trips', {
        country: $('#n-country').value.trim(), date: $('#n-date').value,
        cities: $('#n-cities').value.split(',').map((c) => c.trim()).filter(Boolean),
      });
      S.trips.push(trip); sortTrips();
      dialog.close();
      go({ kind: 'trip', id: trip.id });
      refreshChanges();
      if (files.length) addPhotos(trip, files);
    } catch (err) { const el = $('#n-error'); el.textContent = err.message; el.hidden = false; }
  });
  $('#n-country').focus();
}

// ---------------------------------------------------------------- home page & about view

function imageSlot({ which, has, label, emptyText, tall = false }) {
  return `<div class="image-slot">
    <div class="preview ${tall ? 'tall' : ''}" data-slot="${which}">${has ? `<img src="/media/${which}.jpg?w=640&t=${Date.now()}" alt="">` : h(emptyText)}</div>
    <div class="rows">
      <div class="head-actions"><button class="btn small" type="button" data-act="pick-${which}">${has ? 'Replace…' : 'Choose a photo…'}</button>${which === 'hero' && has ? '<button class="btn small" type="button" data-act="remove-hero">Remove</button>' : ''}</div>
      <span class="help muted">Or drop a photo onto the picture. ${h(label)}</span>
    </div></div>`;
}

// Font choices for the two lines at the top of the home page, previewed in the real fonts.
function fontSelect(field, current) {
  return `<select id="a-${field}" data-a="${field}">${(S.fonts || []).map((f) => `<option value="${h(f.id)}" ${f.id === current ? 'selected' : ''}>${h(f.label)}</option>`).join('')}</select>`;
}
function loadFonts() {
  if ($('#studio-fonts') || !(S.fonts || []).length) return;
  const style = document.createElement('style');
  style.id = 'studio-fonts';
  style.textContent = [...new Map(S.fonts.map((f) => [f.file, f])).values()].map((f) => `@font-face{font-family:'${f.family}';font-style:${f.style};font-weight:${f.weight};src:url('/fonts/${f.file}') format('woff2')}`).join('');
  document.head.append(style);
}
function renderFontPreview() {
  const box = $('#font-preview');
  if (!box) return;
  const a = S.about, pick = (id, fallback) => (S.fonts || []).find((f) => f.id === (id || fallback));
  const star = /\*(.+?)\*/.exec(a.headline);
  const big = (star ? a.headline.slice(0, star.index) : a.headline).replace(/\*/g, '').trim(), small = star ? star[1].trim() : '';
  const css = (f, size) => (f ? `font-family:'${f.family}',${f.fallback};font-style:${f.style};font-weight:${f.weight};letter-spacing:${f.tracking};text-transform:${f.caps ? 'uppercase' : 'none'};font-size:${Math.round(size * f.scale)}px` : '');
  box.innerHTML = `<span class="fp-big" style="${css(pick(a.headlineFont, 'instrument-serif-italic'), 54)}">${h(big)}</span>${small ? `<span class="fp-small" style="${css(pick(a.lineFont, 'inter-tight-caps'), 20)}">${h(small)}</span>` : ''}`;
}

function renderSite() {
  const a = S.about;
  const newest = S.trips.find((t) => !t.draft && t.photos.length);
  main.innerHTML = `
    <div class="page-head"><div><h1>Home page &amp; About</h1><p class="sub">Everything on the site that isn’t a trip.</p></div></div>

    <section class="panel"><h2>Top of the home page</h2><p class="hint">The first thing visitors see.</p>
      <div class="grid">
        <div class="f"><span class="label">Big photo behind the top</span>
          ${imageSlot({ which: 'hero', has: !!a.hero, label: 'A wide landscape photo works best.', emptyText: newest ? `Using the first carousel photo from ${newest.country}` : 'No photo yet' })}</div>
        <div class="f s6"><label for="a-heroCaption">Where the top photo was taken (not shown; describes the photo for screen readers)</label><input id="a-heroCaption" type="text" data-a="heroCaption" value="${h(a.heroCaption)}" placeholder="Kyoto, March 2025"></div>
        <div class="f"><label for="a-headline">Your line</label><input id="a-headline" type="text" data-a="headline" value="${h(a.headline)}">
          <span class="help">The first part is the large line. Put *asterisks* around the part that should be the smaller line at the bottom right.</span></div>
        <div class="f s6"><label for="a-headlineFont">Font for the large line</label>${fontSelect('headlineFont', a.headlineFont || 'instrument-serif-italic')}</div>
        <div class="f s6"><label for="a-lineFont">Font for the smaller line</label>${fontSelect('lineFont', a.lineFont || 'inter-tight-caps')}</div>
        <div class="f"><div class="font-preview" id="font-preview" aria-hidden="true"></div></div>
        <div class="f"><label for="a-intro">Sentence under “Where I’ve been”</label><textarea id="a-intro" data-a="intro" rows="2">${h(a.intro)}</textarea></div>
        <div class="f"><span class="label">Your portrait (shown in the About section)</span>
          ${imageSlot({ which: 'portrait', has: !!a.portrait, label: 'A portrait-shaped photo (taller than wide) works best.', emptyText: 'No portrait yet', tall: true })}</div>
        <div class="f s6"><label for="a-portraitCaption">What the portrait shows (not shown; for screen readers)</label><input id="a-portraitCaption" type="text" data-a="portraitCaption" value="${h(a.portraitCaption)}" placeholder="Me, Norway, June 2024"></div>
      </div>
    </section>

    <section class="panel"><h2>About you</h2><p class="hint">The section at the bottom of the home page.</p>
      <div class="grid">
        <div class="f s6"><label for="a-name">Name</label><input id="a-name" type="text" data-a="name" value="${h(a.name)}"></div>
        <div class="f s6"><label for="a-email">Email shown on the site (optional)</label><input id="a-email" type="email" data-a="email" value="${h(a.email)}"></div>
        <div class="f"><label for="a-bio">Bio</label><textarea id="a-bio" data-a="bio" rows="4">${h(a.bio)}</textarea>
          <span class="help">Leave a blank line to start a new paragraph. To make a link, write [words](https://address).</span></div>
        <div class="f"><span class="label">What you do by day</span><div class="rows" id="roles">${rowsHtml('roles')}</div>
          <div><button class="btn small" type="button" data-act="add-roles">+ Add a role</button></div></div>
        <div class="f"><span class="label">Links</span><div class="rows" id="links">${rowsHtml('links')}</div>
          <div><button class="btn small" type="button" data-act="add-links">+ Add a link</button></div></div>
        <div class="f s6"><label for="a-instagram">Instagram link in the menu (optional)</label><input id="a-instagram" type="url" data-a="instagram" value="${h(a.instagram)}" placeholder="https://www.instagram.com/yourname"></div>
      </div>
    </section>

    <section class="panel"><h2>Places on the map without photos yet</h2><p class="hint">Places you’ve been but haven’t posted. They show on the map as rings and turn into solid dots when you add a trip for them.</p>
      <div class="chips" id="visited">${visitedHtml()}</div>
      <form class="addline" id="visited-form"><input type="text" id="visited-input" list="country-list" placeholder="Add a country" aria-label="Add a country"><button class="btn" type="submit">Add</button></form>
      <datalist id="country-list">${countryOptions()}</datalist>
    </section>`;
  $$('textarea', main).forEach(autosize);
  loadFonts();
  renderFontPreview();
}

function rowsHtml(kind) {
  const [k1, k2, p1, p2] = kind === 'roles' ? ['role', 'org', 'Software Engineer', 'Company'] : ['label', 'url', 'LinkedIn', 'https://…'];
  return S.about[kind].map((r, i) => `<div class="rowline" data-row="${kind}" data-i="${i}">
    <input type="text" data-k="${k1}" value="${h(r[k1])}" placeholder="${p1}" aria-label="${k1} ${i + 1}">
    <input type="${kind === 'links' ? 'url' : 'text'}" data-k="${k2}" value="${h(r[k2])}" placeholder="${p2}" aria-label="${k2} ${i + 1}">
    <button class="icon-btn" type="button" data-act="del-row" title="Remove" aria-label="Remove">✕</button></div>`).join('') || '<span class="muted">None yet.</span>';
}

function visitedHtml() {
  const haveTrip = new Set(S.trips.filter((t) => t.photos.length && !t.draft).map((t) => plain(t.country)));
  return S.about.alsoVisited.map((v, i) => {
    const name = typeof v === 'string' ? v : v.name;
    const unknown = typeof v === 'string' && !knownCountry(name);
    const done = haveTrip.has(plain(name));
    return `<span class="chip ${unknown ? 'warn' : ''}" title="${unknown ? 'Studio doesn’t know where this is, so it won’t show on the map.' : done ? 'This place has a trip now, so it shows as a solid dot.' : ''}">${h(name)}${done ? ' ✓' : ''}${unknown ? ' (not on map)' : ''}
      <button type="button" data-act="del-visited" data-i="${i}" aria-label="Remove ${h(name)}">✕</button></span>`;
  }).join('') || '<span class="muted">None.</span>';
}

async function setImage(which, file) {
  if (!file) return;
  if (!IMAGE.test(file.name)) { toast('That isn’t a photo Studio can use.', { bad: true }); return; }
  await flush();
  toast(which === 'hero' ? 'Preparing the top photo…' : 'Preparing your portrait…', { ms: 2500 });
  try {
    const r = await api('POST', `/api/about/${which}?name=${encodeURIComponent(file.name)}`, file, { raw: true });
    S.about = r.about;
    if (view.kind === 'site') renderSite();
    refreshChanges();
    if (which === 'portrait' && r.portraitShape === 'wide') toast('That photo is wider than it is tall, so the sides will be cropped on the site.');
  } catch (e) { toast(e.message, { bad: true }); }
}

// ---------------------------------------------------------------- publish

async function publishDialog() {
  await flush();
  if (saveError) { toast(`Fix this first: ${saveError}`, { bad: true }); return; }
  let c;
  try { c = S.changes = await api('GET', '/api/changes'); } catch (e) { toast(e.message, { bad: true }); return; }
  renderPublishButton();
  if (!c.git || !c.remote) {
    openDialog(`<div class="inner"><h2>Publishing isn’t set up</h2><p class="muted" style="margin:0">This project isn’t connected to GitHub yet. The README’s “Publishing” section has the one-time steps.</p><div class="foot"><button class="btn primary" type="button" data-close>OK</button></div></div>`);
    return;
  }
  if (!c.count && !c.unpushed) {
    openDialog(`<div class="inner"><h2>Nothing new to publish</h2><p class="muted" style="margin:0">The live site already has everything.</p>
      <div class="foot">${S.site ? `<a class="btn" href="${h(S.site)}" target="_blank" rel="noopener">Open the live site ↗</a>` : ''}<button class="btn primary" type="button" data-close>OK</button></div></div>`);
    return;
  }
  const hidden = S.trips.filter((t) => !t.draft && !t.photos.length).length;
  openDialog(`<form method="dialog" id="publish-form">
    <h2>${c.live === false ? `Save the test version “${h(c.branch)}”` : 'Publish to the live site'}</h2>
    ${c.live === false ? `<p class="notice">You’re on a test version, so this saves your changes to GitHub without touching the live site. The live site only changes once this version is made live.</p>` : ''}
    <ul class="changes">${c.items.map((i) => `<li><span>${h(i.label)}</span><span>${h(i.detail)}</span></li>`).join('') || '<li><span>Changes saved earlier</span><span>not sent yet</span></li>'}</ul>
    ${hidden ? `<p class="muted" style="margin:0">${hidden} trip${hidden === 1 ? ' has' : 's have'} no photos yet and won’t appear on the site.</p>` : ''}
    <div class="grid"><div class="f"><label for="p-note">Note for yourself (optional)</label><input id="p-note" type="text" placeholder="e.g. Added Taiwan" maxlength="120"></div></div>
    <p class="notice bad" id="p-error" hidden></p>
    <div class="foot"><a class="btn" href="${h(S.preview)}" target="_blank" rel="noopener">Check the preview first ↗</a><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit" id="p-go">Publish</button></div>
  </form>`);
  $('#publish-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#p-go');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Checking and publishing…';
    try {
      const r = await api('POST', '/api/publish', { note: $('#p-note').value });
      if (r.live === false) {
        openDialog(`<div class="inner"><h2>Saved ✓</h2><p class="muted" style="margin:0">The test version “${h(r.branch)}” is saved on GitHub. The live site hasn’t changed. Use “Preview site” to see this version.</p>
          <div class="foot"><a class="btn" href="${h(S.preview)}" target="_blank" rel="noopener">Preview site ↗</a><button class="btn primary" type="button" data-close>Done</button></div></div>`);
        refreshChanges();
        return;
      }
      openDialog(`<div class="inner"><h2>Sent ✓</h2><p class="muted" style="margin:0">The live site rebuilds itself now and updates in a minute or two. You can close this; Studio keeps watching.</p>
        <p class="deploy" id="deploy"><span class="spinner"></span> Waiting for GitHub to start building…</p>
        <div class="foot">${r.actions ? `<a class="btn" href="${h(r.actions)}" target="_blank" rel="noopener">Watch the progress ↗</a>` : ''}${r.site ? `<a class="btn" href="${h(r.site)}" target="_blank" rel="noopener">Open the live site ↗</a>` : ''}<button class="btn primary" type="button" data-close>Done</button></div></div>`);
      watchDeploy();
    } catch (err) {
      const el = $('#p-error'); el.textContent = err.message; el.hidden = false;
      btn.disabled = false; btn.textContent = 'Try again';
    }
    refreshChanges();
  });
}

// After a publish, watch GitHub until the new version is live (or the build fails) and say so.
let deployTimer;
function watchDeploy(started = Date.now()) {
  clearTimeout(deployTimer);
  const show = (html, cls = '') => { const el = $('#deploy'); if (el) { el.className = `deploy ${cls}`; el.innerHTML = html; } };
  const tick = async () => {
    let r = { state: 'unknown' };
    try { r = await api('GET', '/api/deploy'); } catch { /* try again */ }
    const link = r.url ? ` <a href="${h(r.url)}" target="_blank" rel="noopener">Details ↗</a>` : '';
    if (r.state === 'live') { show('✓ The new version is live. Reload the site to see it.', 'ok'); return toast('Your changes are live on the site ✓'); }
    if (r.state === 'failed') { show(`GitHub couldn’t build the new version, so the live site is unchanged.${link}`, 'bad'); return toast('GitHub couldn’t build the new version. The live site is unchanged. Open Publish > Details to see why.', { bad: true }); }
    if (Date.now() - started > 8 * 60 * 1000) return show(`Still not finished after 8 minutes. Check the progress on GitHub.${link}`);
    show(`<span class="spinner"></span> ${r.state === 'building' ? 'GitHub is building the new version…' : 'Waiting for GitHub to start building…'}${link}`);
    deployTimer = setTimeout(tick, 8000);
  };
  deployTimer = setTimeout(tick, 4000);
}

// Bring this folder up to date with GitHub when Studio opens (changes published from another computer or copy).
async function syncNow() {
  try {
    const r = await api('POST', '/api/sync');
    if (r.pulled) { await load(view); toast(`Fetched ${r.pulled} update${r.pulled === 1 ? '' : 's'} from GitHub that were published from another computer or copy.`); }
  } catch (e) { toast(e.message, { bad: true }); }
}

// ---------------------------------------------------------------- rendering + events

function renderEmpty() {
  main.innerHTML = `<div class="empty"><h1>Add your first trip</h1><p class="muted">Drop a folder of photos anywhere on this page, or start with the button below. Studio converts and resizes them and removes their location data.</p>
    <button class="btn primary" type="button" data-act="new-trip">+ New trip</button></div>`;
}

function render() {
  if (view.kind === 'trip') renderTrip();
  else if (view.kind === 'site') renderSite();
  else renderEmpty();
}

// Typing in a field: update the copy in memory, then save a moment later.
main.addEventListener('change', (e) => {
  const box = e.target.closest?.('[data-pick]');
  const t = currentTrip();
  if (!box || !t) return;
  const card = box.closest('.photo'), p = t.photos[Number(card.dataset.i)];
  if (box.checked) picked.add(p.file); else picked.delete(p.file);
  card.classList.toggle('picked', box.checked);
  refreshBulk();
});

// ---- actions on several photos at once ----
async function bulkAction(t, act) {
  const sel = pickedOf(t);
  if (act === 'bulk-all') { t.photos.forEach((p) => picked.add(p.file)); return rerenderPhotos(); }
  if (act === 'bulk-none') { picked.clear(); return rerenderPhotos(); }
  if (!sel.length) return;
  if (act === 'bulk-city') {
    const city = $('#bulk-city').value.trim();
    sel.forEach((p) => { p.city = city; });
    rerenderPhotos(); touch(t.id, 200);
    return toast(city ? `Set the city to “${city}” on ${sel.length} photo${sel.length === 1 ? '' : 's'}.` : `Cleared the city on ${sel.length} photo${sel.length === 1 ? '' : 's'}.`);
  }
  if (act === 'bulk-star-on' || act === 'bulk-star-off') {
    sel.forEach((p) => { p.featured = act === 'bulk-star-on'; });
    rerenderPhotos(); return touch(t.id, 200);
  }
  if (act === 'bulk-move') {
    const to = $('#bulk-to').value, dest = S.trips.find((o) => o.id === to);
    await flush();
    if (saveError) return toast(`Couldn’t save your last change: ${saveError}`, { bad: true });
    try {
      const r = await api('POST', `/api/trips/${encodeURIComponent(t.id)}/move`, { files: sel.map((p) => p.file), to });
      picked.clear();
      await load({ kind: 'trip', id: t.id });
      toast(`Moved ${r.moved} photo${r.moved === 1 ? '' : 's'} to ${dest?.country ?? 'the other trip'}. They are at the end of that trip.`);
    } catch (e) { toast(e.message, { bad: true }); }
    return;
  }
  if (act === 'bulk-remove') {
    const ok = await confirmBox({ title: `Remove ${sel.length} photo${sel.length === 1 ? '' : 's'}?`, text: 'They come off the site when you publish. You can undo straight afterwards.', yes: 'Remove', danger: true });
    if (!ok) return;
    const places = sel.map((p) => ({ p, i: t.photos.indexOf(p) }));
    t.photos = t.photos.filter((p) => !picked.has(p.file));
    picked.clear();
    rerenderPhotos();
    await save(t.id);
    const undos = [];
    for (const { p } of places) {
      try { const r = await api('DELETE', `/api/trips/${encodeURIComponent(t.id)}/photos/${encodeURIComponent(p.file)}${p.original ? `?original=${encodeURIComponent(p.original)}` : ''}`); if (r.undo) undos.push(r.undo); }
      catch (e) { toast(e.message, { bad: true }); }
    }
    refreshChanges();
    toast(`Removed ${places.length} photo${places.length === 1 ? '' : 's'}.`, undos.length === places.length && {
      action: 'Undo',
      onAction: async () => {
        try {
          for (const u of undos) await api('POST', '/api/undo', { ...u, id: t.id });
          for (const { p, i } of places) t.photos.splice(Math.min(i, t.photos.length), 0, p);
          if (currentTrip() === t) rerenderPhotos(); else renderSide();
          touch(t.id, 0);
        } catch (e) { toast(e.message, { bad: true }); }
      },
    });
  }
}

main.addEventListener('input', (e) => {
  const el = e.target;
  if (el.tagName === 'TEXTAREA') autosize(el);
  const t = currentTrip();

  if (el.dataset.t && t) {
    const f = el.dataset.t;
    if (f === 'cities') t.cities = el.value.split(',').map((c) => c.trim()).filter(Boolean);
    else if (f === 'draft') t.draft = el.checked;
    else if (f === 'lat' || f === 'lng') {
      const lat = parseFloat($('#t-lat').value); const lng = parseFloat($('#t-lng').value);
      t.map = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
    } else t[f] = el.value;
    if (f === 'country' || f === 'date' || f === 'dateLabel') {
      $('#trip-title').innerHTML = `${h(t.country || 'Untitled trip')}<span class="muted">, ${h(monthLabel(t))}</span>`;
      renderSide();
    }
    if (f === 'country' || f === 'lat' || f === 'lng') $('#trip-notices').innerHTML = mapNotice(t);
    if (f === 'draft') { $('#trip-sub').textContent = t.draft ? 'Hidden from the site.' : t.photos.length ? 'Shown on the site after you publish.' : 'Not on the site until it has a photo.'; renderSide(); refreshHeaderLinks(); }
    if (f === 'cities') $('#city-list').innerHTML = t.cities.map((c) => `<option value="${h(c)}">`).join('');
    el.classList.toggle('bad', (f === 'country' && !t.country.trim()) || (f === 'date' && !t.date));
    return touch(t.id);
  }
  if (el.dataset.z && t) {
    const z = t.zine || (t.zine = { hidden: false, cover: '', line: '', intro: '' });
    if (el.dataset.z === 'on') { z.hidden = !el.checked; rerenderZine(); }
    else z[el.dataset.z] = el.value;
    return touch(t.id);
  }
  if (el.dataset.p && t) {
    const i = Number(el.closest('.photo').dataset.i);
    t.photos[i][el.dataset.p] = el.value;
    if (el.dataset.p === 'zine') rerenderZine();
    if (el.dataset.p === 'title' || el.dataset.p === 'story') {
      // Keep the "missing" markers in step while typing.
      const tag = $('.missing', el.closest('.photo'));
      if (tag) { tag.textContent = missingText(t.photos[i]); tag.hidden = !tag.textContent; }
      const sum = $('#missing-summary');
      if (sum) sum.outerHTML = missingSummary(t);
      renderSide();
    }
    return touch(t.id);
  }
  if (el.dataset.a) { S.about[el.dataset.a] = el.value; if (['headline', 'headlineFont', 'lineFont'].includes(el.dataset.a)) renderFontPreview(); if (el.dataset.a === 'name') $('#brand-name').textContent = el.value ? ` · ${el.value}` : ''; return touch('about'); }
  if (el.dataset.k) {
    const row = el.closest('[data-row]');
    S.about[row.dataset.row][Number(row.dataset.i)][el.dataset.k] = el.value;
    return touch('about', 900);
  }
});

main.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const t = currentTrip();
  const card = btn.closest('.photo');
  const i = card ? Number(card.dataset.i) : -1;

  if (act === 'new-trip') return newTripDialog();
  if (t) {
    if (act === 'earlier') return movePhoto(t, i, i - 1);
    if (act === 'later') return movePhoto(t, i, i + 1);
    if (act === 'star') { t.photos[i].featured = !t.photos[i].featured; rerenderPhotos(); rerenderZine(); return touch(t.id, 200); }
    if (act === 'zine-cover') {
      const z = t.zine || (t.zine = { hidden: false, cover: '', line: '', intro: '' });
      z.cover = z.cover === t.photos[i].file ? '' : t.photos[i].file;
      rerenderPhotos(); rerenderZine();
      return touch(t.id, 200);
    }
    if (act === 'remove') return removePhoto(t, i);
    if (act.startsWith('bulk-')) return bulkAction(t, act);
    if (act === 'crop') return cropDialog(t, i);
    if (act === 'replace') return replacePhoto(t, i, (await pickFiles())[0]);
    if (act === 'sort-taken') return sortByTaken(t);
    if (act === 'zoom') return openDialog(`<div class="inner"><img class="big" src="${h(thumb(t, t.photos[i].file, 1800))}" alt="${h(t.photos[i].alt || t.photos[i].title)}"><div class="foot"><span class="muted" style="margin-right:auto">${h(t.photos[i].title || t.photos[i].file)}</span><button class="btn primary" type="button" data-close>Close</button></div></div>`, { wide: true });
    if (act === 'hero') {
      try { S.about = (await api('POST', '/api/about/hero-from', { trip: t.id, file: t.photos[i].file })).about; refreshChanges(); toast('This is now the big photo at the top of the home page.'); }
      catch (err) { toast(err.message, { bad: true }); }
      return;
    }
    if (act === 'pick-photos') return addPhotos(t, await pickFiles());
    if (act === 'pick-folder') return addPhotos(t, await pickFiles({ folder: true }));
    if (act === 'delete-trip') return deleteTrip(t);
  }
  if (act === 'pick-hero' || act === 'pick-portrait') return setImage(act.slice(5), (await pickFiles())[0]);
  if (act === 'remove-hero') {
    await flush();
    try {
      const r = await api('DELETE', '/api/about/hero'); S.about = r.about; renderSite(); refreshChanges();
      toast('Removed. The newest trip’s photo is used instead.', r.undo && { action: 'Undo', onAction: async () => {
        try { await api('POST', '/api/undo', r.undo); S.about.hero = 'hero.jpg'; await save('about'); await load({ kind: 'site' }); } catch (err) { toast(err.message, { bad: true }); }
      } });
    } catch (err) { toast(err.message, { bad: true }); }
    return;
  }
  if (act === 'add-roles' || act === 'add-links') {
    const kind = act.slice(4);
    S.about[kind].push(kind === 'roles' ? { role: '', org: '' } : { label: '', url: '' });
    $(`#${kind}`).innerHTML = rowsHtml(kind);
    $(`#${kind} .rowline:last-child input`).focus();
    return;
  }
  if (act === 'del-row') {
    const row = btn.closest('[data-row]');
    S.about[row.dataset.row].splice(Number(row.dataset.i), 1);
    $(`#${row.dataset.row}`).innerHTML = rowsHtml(row.dataset.row);
    return touch('about', 200);
  }
  if (act === 'del-visited') { S.about.alsoVisited.splice(Number(btn.dataset.i), 1); $('#visited').innerHTML = visitedHtml(); return touch('about', 200); }
});

main.addEventListener('submit', (e) => {
  if (e.target.id !== 'visited-form') return;
  e.preventDefault();
  const input = $('#visited-input');
  const name = input.value.trim();
  if (!name) return;
  if (!S.about.alsoVisited.some((v) => plain(typeof v === 'string' ? v : v.name) === plain(name))) S.about.alsoVisited.push(name);
  input.value = '';
  $('#visited').innerHTML = visitedHtml();
  touch('about', 200);
});

// Navigation and top bar
document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) return go(nav.dataset.nav === 'site' ? { kind: 'site' } : { kind: 'trip', id: nav.dataset.id });
});
$('#new-trip').addEventListener('click', () => newTripDialog());
$('#publish-btn').addEventListener('click', publishDialog);

// ---- dragging: reorder photos, or drop files from the computer ----
let dragFrom = -1;
const isFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');

main.addEventListener('dragstart', (e) => {
  const handle = e.target.closest?.('.handle');
  if (!handle) return;
  const card = handle.closest('.photo');
  dragFrom = Number(card.dataset.i);
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(dragFrom));
  e.dataTransfer.setDragImage(card, 20, 20);
});
main.addEventListener('dragend', () => { dragFrom = -1; $$('.photo').forEach((c) => c.classList.remove('dragging', 'before', 'after')); });
main.addEventListener('dragover', (e) => {
  if (dragFrom < 0) return;
  const card = e.target.closest?.('.photo');
  if (!card) return;
  e.preventDefault();
  const r = card.getBoundingClientRect();
  const after = e.clientX > r.left + r.width / 2;
  $$('.photo').forEach((c) => c.classList.remove('before', 'after'));
  card.classList.add(after ? 'after' : 'before');
});
main.addEventListener('drop', (e) => {
  if (dragFrom < 0) return;
  const card = e.target.closest?.('.photo');
  const t = currentTrip();
  if (!card || !t) return;
  e.preventDefault();
  let to = Number(card.dataset.i) + (card.classList.contains('after') ? 1 : 0);
  if (dragFrom < to) to--;
  const from = dragFrom;
  dragFrom = -1;
  movePhoto(t, from, to);
});

// Files dragged in from Finder: the whole window is a drop target.
let veilDepth = 0;
const veil = $('#drop-veil');
window.addEventListener('dragenter', (e) => {
  if (!isFiles(e) || dialog.open) return;
  veilDepth++;
  const slot = view.kind === 'site';
  $('#drop-veil-sub').textContent = slot ? 'Drop onto the top photo or the portrait to replace it, or anywhere else to start a new trip.' : currentTrip() ? `They’ll be added to ${currentTrip().country || 'this trip'}.` : 'They’ll start a new trip.';
  veil.hidden = false;
});
window.addEventListener('dragleave', (e) => { if (!isFiles(e)) return; veilDepth = Math.max(0, veilDepth - 1); if (!veilDepth) veil.hidden = true; });
window.addEventListener('dragover', (e) => { if (isFiles(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (!isFiles(e)) return;
  e.preventDefault();
  veilDepth = 0; veil.hidden = true;
  if (dialog.open) return;
  const slot = e.target.closest?.('[data-slot]');
  const files = await filesFromDrop(e.dataTransfer);
  if (slot) return setImage(slot.dataset.slot, photosOnly(files)[0]);
  const t = currentTrip();
  if (t && !t.broken) return addPhotos(t, files);
  return newTripDialog(files);
});

// Leaving the page with unsaved typing: save it first.
window.addEventListener('beforeunload', (e) => { if (pending.size || saving.size || upload) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('focus', () => { if (S) refreshChanges(); });

// ---------------------------------------------------------------- start

async function load(next) {
  try {
    S = await api('GET', '/api/state');
  } catch (e) {
    main.innerHTML = `<div class="empty"><h1>Studio couldn’t start</h1><p class="notice bad">${h(e.message)}</p></div>`;
    $('#save-state').textContent = '';
    return;
  }
  saveError = '';
  setSaveState();
  renderChrome();
  if (next && (next.kind !== 'trip' || S.trips.some((t) => t.id === next.id))) view = next;
  else view = S.trips[0] ? { kind: 'trip', id: S.trips[0].id } : { kind: 'none' };
  renderSide();
  refreshHeaderLinks();
  render();
}

// Quit Studio: saves, stops the server and the preview, and leaves a page that says so.
document.addEventListener('click', async (e) => {
  if (!e.target.closest?.('#quit-studio')) return;
  await flush();
  if (saveError) return toast(`Couldn’t save your last change, so Studio is still running: ${saveError}`, { bad: true });
  try { await api('POST', '/api/quit'); } catch { /* it may stop before answering */ }
  document.body.innerHTML = '<div class="empty" style="margin:18vh auto"><h1>Studio has stopped</h1><p class="muted">Your work is saved. You can close this tab. Open Studio again whenever you like.</p></div>';
});

load().then(syncNow);
