// Weekly review worker. Serves the client weekly review page at messickmarketing.com/review/?c=<code>.
//
// Public (the code is the only key; it is unguessable and never appears in the public repo):
//   GET  /api/week?c=         posts for the review week (Status = Ready for Client Review, plus rows the
//                             client commented on that are now Edits Needed), approved insights, review state
//   POST /api/approve         {c, post, name, approved}   -> Airtable record comment + state
//   POST /api/comment         {c, post, name, text}       -> Airtable record comment + state
//   POST /api/submit          {c, name, approvals?, comments?} -> Telegram summary to Morgan + state
//                             (held weeks: the approvals and comments ride in here, see HELD_FROM)
//   GET  /img?c=&k=           highlight images stored by the weekly insights job
// Admin (Bearer ADMIN_KEY):
//   PUT  /admin/client?c=     {name, baseId, tz}
//   PUT  /admin/insights?c=   {weekStart, period, takeaway, tops, quotes, audience}
//   PUT  /admin/img?c=&k=     raw image bytes, Content-Type header kept
//   PUT  /admin/draft?c=      same body as insights; returns draftKey for the private preview (?c=&d=)
//   POST /admin/approve?c=    promotes the draft to live insights
//   GET  /admin/clients       list of configured clients
//
// The review week flips to next week at Friday 6:00 AM Eastern for every client (Morgan, 2026-10-01):
// highlights are drafted at 6, Morgan reviews at 7, the Friday emails go at 8. Before that the page
// shows the current week.
//
// Held weeks (Morgan, 2026-10-30): from the week of Nov 9, approvals and comments stay on the
// client's device until Send my review, which posts them all and texts Morgan once. Clients kept
// adding a late comment after their first batch, and that one slipped past the alert window.
// /api/approve and /api/comment refuse held weeks; earlier weeks keep posting each one at once.
//
// Working calendars (Morgan, 2026-12-17): the free "Preview Calendars (Client-Facing)" workspace hit
// Airtable's monthly API cap, so each client's config now points at its working calendar in the paid
// workspace. Rows marked "Ready for Client Review" show, and stay on the page with a small label once
// they are Scheduled or Posted (Morgan, 2026-12-28: TVI's page emptied after its week was scheduled), with client-safe fields only (title,
// date, caption, hashtags, platforms, the Image attachments). Rida's other statuses never show. A row
// the client commented on flips to Edits Needed and stays on the page with a banner; an Edits Needed
// row nobody commented on is internal and stays hidden. Video posters live in KV as img:<code>:cover-<recId>,
// never as an image on the working row (an image there could be posted with the video).

import { aios } from './aios.js';

const HELD_FROM = '2026-11-09';
// A client record may carry its own heldFrom, to test held mode on one link without moving the rest.
const isHeld = (client, start) => ymd(start) >= (client.heldFrom || HELD_FROM);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS } });
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p.startsWith('/admin/')) return await admin(req, env, url);
      if (p.startsWith('/aios/')) return await aios(req, env, url, { json, at, clean });
      if (p === '/img' && req.method === 'GET') return await img(env, url);
      if (p === '/api/week' && req.method === 'GET') return await week(env, url.searchParams.get('c'), url.searchParams.get('d'));
      if (req.method === 'POST' && ['/api/approve', '/api/comment', '/api/submit'].includes(p)) {
        const body = await req.json().catch(() => ({}));
        return await action(env, p.slice(5), body);
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'server', detail: String(e.message || e) }, 500);
    }
  },
};

async function getClient(env, code) {
  if (!code || !/^[a-z0-9]{8,24}$/.test(code)) return null;
  return env.REVIEW.get('client:' + code, 'json');
}

// ---------- dates ----------
function todayIn(tz) {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(s + 'T00:00:00Z');
}
const ymd = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
// Flips at Friday 6:00 AM Eastern for every client, whatever its own time zone: Eastern wall-clock
// time + 66 hours lands on Monday 00:00 exactly at that moment. The tz argument is kept for callers.
function reviewWeek(tz) { // eslint-disable-line no-unused-vars
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  const t0 = new Date(local + 66 * 3600e3);
  const t = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth(), t0.getUTCDate()));
  const monday = addDays(t, -((t.getUTCDay() + 6) % 7));
  return { start: monday, end: addDays(monday, 6) };
}
const label = d => `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}`;

// ---------- Airtable ----------
async function at(env, path, init = {}) {
  const r = await fetch('https://api.airtable.com/v0/' + path, {
    ...init, headers: { Authorization: 'Bearer ' + env.AIRTABLE_PAT, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Airtable ${r.status} ${JSON.stringify(data.error || data).slice(0, 200)}`);
  return data;
}

// Month tables are named like "October 2026". A month's first posts can sit in the previous
// month's table, so the month before the week is read too.
function monthTables(tables, start, end) {
  const want = new Set();
  for (let d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1)); d <= end; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    want.add(`${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`);
  }
  return tables.filter(t => want.has(t.name.trim()));
}

const READY = /^ready for client review$/i;
const LIVE = /^(scheduled|posted)$/i;
const NETWORKS = new Set(['facebook', 'instagram', 'linkedin', 'tiktok', 'youtube', 'x', 'twitter', 'pinterest', 'threads', 'google business profile']);

async function loadPosts(env, client, start, end) {
  const cacheKey = `posts:${client.baseId}:${ymd(start)}`;
  const cached = await env.REVIEW.get(cacheKey, 'json');
  if (cached) return cached;
  const meta = await at(env, `meta/bases/${client.baseId}/tables`);
  const posts = [];
  for (const t of monthTables(meta.tables, start, end)) {
    const byName = n => t.fields.find(f => f.name.trim().toLowerCase() === n);
    const f = {
      title: t.fields.find(x => x.id === t.primaryFieldId),
      date: byName('publishing date'), status: byName('status'), caption: byName('caption'),
      tags: byName('hashtags') || byName('hashtag'),
      // JVI keeps its networks in a multi-select called "Tags"; only network names are read from it.
      platforms: byName('platforms') || (byName('tags')?.type === 'multipleSelects' ? byName('tags') : null),
      media: byName('image'),
    };
    if (!f.date) continue;
    let offset;
    do {
      const q = new URLSearchParams({ pageSize: '100', returnFieldsByFieldId: 'true' });
      if (offset) q.set('offset', offset);
      const page = await at(env, `${client.baseId}/${t.id}?${q}`);
      for (const r of page.records) {
        const v = r.fields, d = v[f.date.id];
        if (!d || d < ymd(start) || d > ymd(end)) continue;
        const status = f.status && v[f.status.id];
        const statusName = typeof status === 'string' ? status : status?.name;
        // "Edits Needed" rows stay on the page with a banner (Morgan, 2026-10-16).
        const editsNeeded = /^edits needed$/i.test(String(statusName || '').trim());
        const live = LIVE.test(String(statusName || '').trim()) ? String(statusName).trim().toLowerCase() : null;
        if (!READY.test(String(statusName || '').trim()) && !editsNeeded && !live) continue;
        let plats = f.platforms ? (v[f.platforms.id] || []).map(x => (typeof x === 'string' ? x : x.name)) : [];
        if (f.platforms && !/^platforms$/i.test(f.platforms.name.trim())) plats = plats.filter(x => NETWORKS.has(String(x).trim().toLowerCase()));
        const media = (f.media ? v[f.media.id] || [] : []).map(a => ({
          url: a.url, type: a.type || '', w: a.width, h: a.height,
          thumb: a.thumbnails?.large?.url || null,
        }));
        posts.push({
          id: `${t.id}:${r.id}`, date: d,
          title: f.title ? String(v[f.title.id] || '') : '',
          caption: f.caption ? v[f.caption.id] || '' : '', hashtags: f.tags ? v[f.tags.id] || '' : '',
          platforms: plats, media, editsNeeded, live,
        });
      }
      offset = page.offset;
    } while (offset);
  }
  posts.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  for (const x of posts) { const d = new Date(x.date + 'T00:00:00Z'); x.day = DAYS[d.getUTCDay()]; x.dateLabel = label(d); }
  // No count of unfinished rows: what else sits in a working calendar is internal.
  const out = { posts, unfinished: 0 };
  // Attachment URLs from Airtable last about two hours; five minutes of cache is safe.
  await env.REVIEW.put(cacheKey, JSON.stringify(out), { expirationTtl: 300 });
  return out;
}

// Edits Needed rows show only when this client commented on them this week; otherwise they are the team's own.
const visible = (posts, state) => posts.filter(x => !x.editsNeeded || (state.comments || []).some(c => c.post === x.id));

// Video posters stored by weekly-review.mjs mark-ready, keyed by record id.
async function addCovers(env, code, posts) {
  const vids = posts.filter(x => x.media.some(m => m.type.startsWith('video/')) && !x.media.some(m => !m.type.startsWith('video/')));
  if (!vids.length) return posts;
  const keys = new Set((await env.REVIEW.list({ prefix: `img:${code}:cover-` })).keys.map(k => k.name));
  return posts.map(x => {
    const rec = x.id.split(':')[1];
    if (!vids.includes(x) || !keys.has(`img:${code}:cover-${rec}`)) return x;
    return { ...x, media: [...x.media, { url: `https://weekly-review.morgan-2bf.workers.dev/img?c=${code}&k=cover-${rec}`, type: 'image/jpeg' }] };
  });
}

// Approved highlights are stored per review week, so approving next week's on Thursday night never
// takes the current week's off the client's page. The unkeyed record is the pre-2026-12-31 format.
async function liveInsights(env, code, weekStart) {
  return (await env.REVIEW.get(`insights:${code}:${weekStart}`, 'json')) || (await env.REVIEW.get('insights:' + code, 'json'));
}
const putInsights = (env, code, b) => env.REVIEW.put(`insights:${code}:${b.weekStart}`, JSON.stringify(b), { expirationTtl: 60 * 60 * 24 * 60 });
async function dropInsights(env, code, weekStart) {
  await env.REVIEW.delete(`insights:${code}:${weekStart}`);
  const old = await env.REVIEW.get('insights:' + code, 'json');
  if (old && old.weekStart === weekStart) await env.REVIEW.delete('insights:' + code);
}

// ---------- routes ----------
async function week(env, code, draftKey) {
  const client = await getClient(env, code);
  if (!client) return json({ error: 'unknown link' }, 404);
  const draft = draftKey ? await env.REVIEW.get('draft:' + code, 'json') : null;
  const isDraft = !!(draft && draft.draftKey === draftKey);
  const { start, end } = isDraft ? { start: new Date(draft.weekStart + 'T00:00:00Z'), end: addDays(new Date(draft.weekStart + 'T00:00:00Z'), 6) } : reviewWeek(client.tz);
  const loaded = await loadPosts(env, client, start, end);
  // An empty draft (no posts of ours last week) previews the week with no highlights section.
  const insights = isDraft ? (draft.empty ? null : { ...draft, draftKey: undefined, draft: true }) : await liveInsights(env, code, ymd(start));
  const state = (await env.REVIEW.get(`review:${code}:${ymd(start)}`, 'json')) || { approvals: {}, comments: [], submitted: null };
  const posts = await addCovers(env, code, visible(loaded.posts, state)), unfinished = 0;
  // Soft deadline: Monday 9 AM of the review week, client's own time (Morgan, 2026-09-30).
  const nowLocal = new Intl.DateTimeFormat('en-CA', { timeZone: client.tz || 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).format(new Date()).replace(', ', 'T');
  const deadline = { label: `Monday, ${label(start)} at 9 AM`, passed: nowLocal >= `${ymd(start)}T09` };
  return json({
    client: { name: client.name },
    draft: isDraft,
    deadline,
    week: { start: ymd(start), end: ymd(end), label: `${label(start)} to ${start.getUTCMonth() === end.getUTCMonth() ? end.getUTCDate() : label(end)}`, held: isHeld(client, start) },
    posts, unfinished,
    insights: insights && insights.weekStart === ymd(start) ? insights : null,
    state,
  });
}

const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);

async function action(env, kind, body) {
  const client = await getClient(env, body.c);
  if (!client) return json({ error: 'unknown link' }, 404);
  const name = clean(body.name, 60);
  if (!name) return json({ error: 'name required' }, 400);
  const { start } = reviewWeek(client.tz);
  const key = `review:${body.c}:${ymd(start)}`;
  const state = (await env.REVIEW.get(key, 'json')) || { approvals: {}, comments: [], submitted: null };
  const held = isHeld(client, start);

  // Writes one approval or comment to the working calendar row and to state. Returns whether a
  // comment's Edits Needed flip worked; throws if the Airtable comment itself fails.
  const record = async (k, post, value) => {
    const [tableId, recordId] = post.split(':');
    const text = k === 'comment' ? `Client review, ${name}: ${value}`
      : value ? `Client review: approved by ${name}.` : `Client review: approval withdrawn by ${name}.`;
    await at(env, `${client.baseId}/${tableId}/${recordId}/comments`, { method: 'POST', body: JSON.stringify({ text }) });
    if (k === 'approve') {
      if (value) state.approvals[post] = { by: name, at: new Date().toISOString() };
      else delete state.approvals[post];
      return false;
    }
    state.comments.push({ post, by: name, text: value, at: new Date().toISOString() });
    // A comment flips the row to Edits Needed so the team sees it before queueing, not only in the
    // comment thread (JVI 2026-10-23: three of four commented posts went out unchanged).
    return at(env, `${client.baseId}/${tableId}/${recordId}`, { method: 'PATCH', body: JSON.stringify({ fields: { Status: 'Edits Needed' }, typecast: true }) }).then(() => true, () => false);
  };
  const validPost = id => /^tbl\w{14}:rec\w{14}$/.test(String(id || ''));

  if (kind === 'approve' || kind === 'comment') {
    if (held) return json({ error: 'held week: send with the review' }, 409);
    if (!validPost(body.post)) return json({ error: 'bad post' }, 400);
    // Only posts that are actually on this week's page can be touched.
    const posts = visible((await loadPosts(env, client, start, reviewWeek(client.tz).end)).posts, state);
    if (!posts.some(x => x.id === body.post)) return json({ error: 'post not in this week' }, 400);
    const msg = kind === 'comment' ? clean(body.text, 2000) : !!body.approved;
    if (kind === 'comment' && !msg) return json({ error: 'empty' }, 400);
    const flagged = await record(kind, body.post, msg);
    if (kind === 'comment') await env.REVIEW.delete(`posts:${client.baseId}:${ymd(start)}`);
    await env.REVIEW.put(key, JSON.stringify(state));
    // Text Morgan on every comment, not only on Send my review: clients often comment and never send
    // (Jessica at JVI and Lew at ECCO, 2026-10-16, never alerted).
    if (kind === 'comment') {
      const x = posts.find(y => y.id === body.post);
      const row = flagged ? 'Saved as a comment on the working calendar row, and the row is now Edits Needed.' : 'Saved as a comment on the working calendar row. Setting the row to Edits Needed FAILED, so set it by hand.';
      const late = x && x.live ? (x.live === 'posted' ? ' This post is ALREADY LIVE, so fix it on the platforms too.' : ' This post is ALREADY SCHEDULED, so fix it in Metricool too.') : '';
      await telegram(env, [`Review page comment from ${client.name}`, `${name} on ${x ? `${x.day} ${x.dateLabel}, ${x.title}` : 'a post'}:`, `"${state.comments[state.comments.length - 1].text}"`, '', row + late].join('\n').replace(/[—–]/g, ','));
    }
    return json({ ok: true, state });
  }

  if (kind === 'submit') {
    const posts = visible((await loadPosts(env, client, start, reviewWeek(client.tz).end)).posts, state);
    const where = id => { const x = posts.find(y => y.id === id); return x ? `${x.day} ${x.dateLabel}, ${x.title}` : 'A post'; };
    // Held weeks: post this batch first. Each item stands alone, so one failed write is reported and
    // handed back to the page to retry instead of losing the rest.
    const failed = [], added = [], noFlag = [];
    if (held) {
      const onPage = id => validPost(id) && posts.some(x => x.id === id);
      const ap = (Array.isArray(body.approvals) ? body.approvals : []).slice(0, 40).filter(a => onPage(a && a.post));
      const cm = (Array.isArray(body.comments) ? body.comments : []).slice(0, 40)
        .map(c => ({ post: c && c.post, text: clean(c && c.text, 2000) })).filter(c => c.text && onPage(c.post));
      for (const a of ap) {
        try { await record('approve', a.post, !!a.approved); } catch (e) { failed.push({ post: a.post, approved: !!a.approved }); }
      }
      for (const c of cm) {
        try { (await record('comment', c.post, c.text)) || noFlag.push(c.post); added.push(c); } catch (e) { failed.push(c); }
      }
      if (cm.length) await env.REVIEW.delete(`posts:${client.baseId}:${ymd(start)}`);
    }
    const approved = posts.filter(x => state.approvals[x.id]).length;
    const commented = new Set(state.comments.map(c => c.post)).size;
    const open = posts.filter(x => !state.approvals[x.id] && !state.comments.some(c => c.post === x.id)).length;
    const again = !!state.submitted;
    state.submitted = { by: name, at: new Date().toISOString(), approved, commented, open };
    await env.REVIEW.put(key, JSON.stringify(state));
    const lines = [`${client.name} weekly review ${again && held ? 'sent again' : 'sent'} by ${name}: ${approved} approved, ${commented} with comments, ${open} left open.`];
    if (held) {
      // Only what this send added, so a second send reads as new notes rather than a repeat.
      lines.push(added.length ? `${added.length} new ${added.length === 1 ? 'comment' : 'comments'}, saved on the working calendar rows and set to Edits Needed:` : 'No new comments in this send.');
      for (const c of added) {
        const x = posts.find(y => y.id === c.post);
        lines.push('', where(c.post), `${name}: "${c.text}"`);
        if (x && x.live) lines.push(x.live === 'posted' ? 'ALREADY LIVE: fix it on the platforms too.' : 'ALREADY SCHEDULED: fix it in Metricool too.');
      }
      if (noFlag.length) lines.push('', `Setting Edits Needed FAILED on ${noFlag.map(where).join('; ')}. Set it by hand.`);
      if (failed.length) lines.push('', `${failed.length} ${failed.length === 1 ? 'item' : 'items'} did not save to Airtable; the page asked them to send again:`, ...failed.map(f => `${where(f.post)}${f.text ? `: "${f.text}"` : f.approved ? ': approval' : ': approval withdrawn'}`));
    } else {
      for (const c of state.comments) lines.push('', where(c.post), `${c.by}: "${c.text}"`);
    }
    await telegram(env, lines.join('\n').replace(/[—–]/g, ','));
    return json({ ok: true, state, failed });
  }
  return json({ error: 'not found' }, 404);
}

async function telegram(env, text) {
  if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TG_CHAT_ID, text: text.slice(0, 4000), disable_web_page_preview: true }),
  }).catch(() => {});
}

async function img(env, url) {
  const c = url.searchParams.get('c'), k = url.searchParams.get('k');
  if (!(await getClient(env, c)) || !/^[\w.-]{1,80}$/.test(k || '')) return new Response('not found', { status: 404 });
  const { value, metadata } = await env.REVIEW.getWithMetadata(`img:${c}:${k}`, 'arrayBuffer');
  if (!value) return new Response('not found', { status: 404 });
  return new Response(value, { headers: { 'Content-Type': metadata?.type || 'image/jpeg', 'Cache-Control': 'public, max-age=86400', ...CORS } });
}

async function admin(req, env, url) {
  if (req.headers.get('Authorization') !== 'Bearer ' + env.ADMIN_KEY) return json({ error: 'unauthorized' }, 401);
  const c = url.searchParams.get('c');
  const p = url.pathname;
  if (p === '/admin/clients' && req.method === 'GET') {
    const list = await env.REVIEW.list({ prefix: 'client:' });
    const out = [];
    for (const k of list.keys) out.push({ code: k.name.slice(7), ...(await env.REVIEW.get(k.name, 'json')) });
    return json(out);
  }
  if (!/^[a-z0-9]{8,24}$/.test(c || '')) return json({ error: 'bad code' }, 400);
  if (p === '/admin/client' && req.method === 'PUT') {
    const b = await req.json();
    if (!/^app\w{14}$/.test(b.baseId || '') || !b.name) return json({ error: 'name and baseId required' }, 400);
    await env.REVIEW.put('client:' + c, JSON.stringify({ name: b.name, baseId: b.baseId, tz: b.tz || 'America/Chicago' }));
    return json({ ok: true });
  }
  if (p === '/admin/insights' && req.method === 'PUT') {
    const b = await req.json();
    if (!/^\d{4}-\d\d-\d\d$/.test(b.weekStart || '')) return json({ error: 'weekStart required' }, 400);
    if (/[—–]/.test(JSON.stringify(b))) return json({ error: 'em or en dash in client copy' }, 400);
    await putInsights(env, c, b);
    return json({ ok: true });
  }
  if (p === '/admin/insights' && req.method === 'DELETE') { await dropInsights(env, c, ymd(reviewWeek().start)); return json({ ok: true }); }
  // Drafts: Morgan previews at /review/?c=<code>&d=<draftKey> before anything reaches the client.
  if (p === '/admin/draft' && req.method === 'PUT') {
    const b = await req.json();
    if (!/^\d{4}-\d\d-\d\d$/.test(b.weekStart || '')) return json({ error: 'weekStart required' }, 400);
    if (/[—–]/.test(JSON.stringify(b))) return json({ error: 'em or en dash in client copy' }, 400);
    const draftKey = [...crypto.getRandomValues(new Uint8Array(12))].map(x => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');
    await env.REVIEW.put('draft:' + c, JSON.stringify({ ...b, draftKey }), { expirationTtl: 60 * 60 * 24 * 14 });
    return json({ ok: true, draftKey });
  }
  if (p === '/admin/approve' && req.method === 'POST') {
    const d = await env.REVIEW.get('draft:' + c, 'json');
    if (!d) return json({ error: 'no draft' }, 404);
    const { draftKey, ...live } = d;
    if (live.empty) await dropInsights(env, c, live.weekStart);
    else await putInsights(env, c, live);
    await env.REVIEW.delete('draft:' + c);
    return json({ ok: true, weekStart: live.weekStart });
  }
  if (p === '/admin/img' && req.method === 'PUT') {
    const k = url.searchParams.get('k');
    if (!/^[\w.-]{1,80}$/.test(k || '')) return json({ error: 'bad key' }, 400);
    await env.REVIEW.put(`img:${c}:${k}`, await req.arrayBuffer(), { metadata: { type: req.headers.get('Content-Type') || 'image/jpeg' }, expirationTtl: 60 * 60 * 24 * 60 });
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}
