// Prospect mockups for the Call List.
// GET  /api/mockup?t=<id>  (also /m/<id>)  shows one finished concept. The link is unguessable; anyone with it can view.
// POST (internal only, needs the row's build code) runs the two build steps, each in its own 300s window:
//   step "direct" reads the prospect's current homepage and writes the art direction; step "build" writes the page.
// Started from the Command Center Call List ("Make a mockup"). Nobody is emailed.
import { waitUntil } from '@vercel/functions';
import { sb, clean, artDirect, build, missingEnv, SITE } from './_lib/design.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RULES = 'This is a redesign concept for an existing business, made from its current website. Use ONLY facts that appear in the current site text in the brief: the business name, services, phone, address, hours and service area exactly as written. Do NOT invent testimonials, reviews, star ratings, awards, statistics, years in business, staff names, prices, licenses or guarantees. Leave the social proof section out entirely; use a "why choose us" section built only from facts on the current site instead. If a fact is missing, leave it out. Keep the motion calm and professional. Do NOT carry over mistakes from the current site: write the footer copyright with the year 2026, and leave out leftover template or placeholder text, outdated news items, broken links and logos of other firms.';

const shell = (title, msg, refresh) => `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">${refresh ? '<meta http-equiv="refresh" content="20">' : ''}<title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0f;color:#fff;font-family:'Segoe UI',system-ui,sans-serif;padding:24px}.c{max-width:480px;text-align:center}.b{font-family:Georgia,serif;letter-spacing:.18em;text-transform:uppercase;color:#C9A96E;font-size:13px;margin-bottom:18px}h1{font-family:Georgia,serif;font-weight:400;font-size:30px;margin:0 0 10px}p{color:rgba(255,255,255,.6);line-height:1.7;margin:0}</style></head>
<body><div class="c"><div class="b">SoHo Media House</div><h1>${title}</h1><p>${msg}</p></div></body></html>`;

async function siteText(domain) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://' + domain, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SoHoMediaHouse-Concept/1.0; +https://www.sohomediahouse.com)' } });
    const html = (await r.text()).slice(0, 400000);
    const title = (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
    return ('Page title: ' + title.trim() + '. ' + text).slice(0, 5000);
  } catch (e) { return ''; } finally { clearTimeout(timer); }
}

const patch = (id, fields) => sb('call_mockups?id=eq.' + id, { method: 'PATCH', body: JSON.stringify(fields) });
const fail = (id, e) => patch(id, { status: 'failed', error: String((e && e.message) || e).slice(0, 900), done_at: new Date().toISOString() }).catch(() => {});

function leadFor(p, text) {
  return { business_name: p.agency, first_name: '', last_name: '', service: 'Redesign of the existing website (' + (p.industry || 'local business') + ', ' + (p.market || '') + ')', style: 'Modern, trustworthy, easy to use on a phone', brand_colors: '', inspiration: '',
    current_website: p.website, goals: 'CURRENT SITE TEXT (the only source of facts): ' + text, assets: [] };
}

async function stepDirect(m) {
  try {
    const [p] = await sb('call_prospects?select=id,agency,website,industry,market,status&id=eq.' + m.prospect_id, { method: 'GET' });
    if (!p || !p.website) throw new Error('This business has no website on file.');
    const text = await siteText(p.website);
    if (text.length < 200) throw new Error('Their current site could not be read, so no concept was made.');
    const directions = await artDirect(leadFor(p, text), RULES, null);
    const dir = directions[0];
    await patch(m.id, { direction: { dir, text }, name: clean(dir && dir.name, 80) || 'Concept' });
    const r = await fetch(SITE.replace('https://', 'https://www.') + '/api/mockup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, k: m.build_key, step: 'build' }) });
    if (!r.ok) throw new Error('build step did not start (' + r.status + ')');
  } catch (e) { console.error('mockup direct', e); await fail(m.id, e); }
}

async function stepBuild(m, lean) {
  try {
    const [p] = await sb('call_prospects?select=id,agency,website,industry,market&id=eq.' + m.prospect_id, { method: 'GET' });
    const d = m.direction || {};
    if (!p || !d.dir) throw new Error('Art direction is missing.');
    const html = await build(leadFor(p, d.text || ''), d.dir, m.name || 'Concept', RULES, lean);
    await patch(m.id, { status: 'done', html, error: null, done_at: new Date().toISOString() });
  } catch (e) {
    if (e && e.cutOff && !lean) {
      try {
        const r = await fetch(SITE.replace('https://', 'https://www.') + '/api/mockup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, k: m.build_key, step: 'build', lean: 1 }) });
        if (r.ok) return;
      } catch (x) { }
    }
    console.error('mockup build', e); await fail(m.id, e);
  }
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const t = String((req.query && req.query.t) || '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    if (!UUID.test(t)) return res.status(404).send(shell('Link not valid', 'This concept link is incomplete or has been removed.'));
    const rows = await sb('call_mockups?select=status,html&id=eq.' + t, { method: 'GET' }).catch(() => null);
    const m = rows && rows[0];
    if (!m) return res.status(404).send(shell('Link not valid', 'This concept link is incomplete or has been removed.'));
    if (m.status === 'done' && m.html) return res.status(200).send(m.html);
    if (m.status === 'building') return res.status(200).send(shell('In the studio', 'This concept is being built. It usually takes 3 to 5 minutes. This page refreshes on its own.', true));
    return res.status(200).send(shell('Not available', 'This concept could not be finished.'));
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (missingEnv().length) return res.status(500).json({ error: 'CFG' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const id = String(b.id || ''), k = String(b.k || '');
  if (!UUID.test(id) || !UUID.test(k)) return res.status(400).json({ error: 'bad request' });
  const rows = await sb('call_mockups?select=*&id=eq.' + id + '&build_key=eq.' + k, { method: 'GET' });
  const m = rows && rows[0];
  if (!m) return res.status(403).json({ error: 'forbidden' });
  if (m.status !== 'building') return res.status(200).json({ ok: true, status: m.status });
  if (b.step === 'direct' && !m.direction) waitUntil(stepDirect(m));
  else if (b.step === 'build' && m.direction) waitUntil(stepBuild(m, Boolean(b.lean)));
  else return res.status(400).json({ error: 'bad step' });
  return res.status(202).json({ ok: true });
}
