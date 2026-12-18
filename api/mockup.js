// Prospect mockups for the Call List.
// GET  /api/mockup?t=<id>  (also /m/<id>)  shows one finished concept. The link is unguessable; anyone with it can view.
// POST (internal only, needs the row's build code) runs the two build steps, each in its own 300s window:
//   step "direct" reads the prospect's current homepage and writes the art direction; step "build" writes the page.
// Started from the Command Center Call List ("Make a mockup"). Nobody is emailed.
import { waitUntil } from '@vercel/functions';
import { createHash } from 'node:crypto';
import { sb, clean, esc, artDirect, build, missingEnv, sendEmail, SITE, FROM, TEAM_INBOX } from './_lib/design.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RULES = 'This is a redesign concept for an existing business, made from its current website. Use ONLY facts that appear in the current site text in the brief: the business name, services, phone, address, hours and service area exactly as written. Do NOT invent testimonials, reviews, star ratings, awards, statistics, years in business, staff names, prices, licenses or guarantees. Leave the social proof section out entirely; use a "why choose us" section built only from facts on the current site instead. If a fact is missing, leave it out. Keep the motion calm and professional. Do NOT carry over mistakes from the current site: write the footer copyright with the year 2026, and leave out leftover template or placeholder text, outdated news items, broken links and logos of other firms. ALWAYS INCLUDE, even if the current site has none: (1) social media buttons for Facebook, Instagram and LinkedIn in the footer and near the contact area, each with href set to # and a title saying the page link goes here (use the real links only if they appear in the brief); (2) a News and tips blog section about the business industry (for an insurance agency: Insurance news and tips) with three post cards marked Coming soon and bracketed placeholder titles such as [Blog post title], and one line saying it is an optional blog updated weekly or monthly. These two placeholders are the only placeholders allowed.';
const LOOK = ' LOOK AND FEEL: this must look like an established, premium local firm, never a cheap template and never a cartoon. Lead with real photography. If photos are listed in brand_assets, use them with <img> and the exact URLs: the hero must feature one large photo (the portrait of the owner or team when one is listed, otherwise an area photo), shown with object-fit: cover, rich overlays and confident typography; use the other photos in the story and services sections; use a listed logo in the header. Photos marked "from their current site" are the real people and places of this business, so show them with respect and never crop faces badly or distort them. Do NOT draw people, houses, cars, umbrellas or scenery as SVG illustration, and do NOT leave empty "photo goes here" panels. Inline SVG is only for small icons and subtle texture. If no usable photos are listed, still deliver a rich, art-directed homepage worthy of a premium agency: a bold editorial hero with large expressive type and a confident color system, generous spacing, layered sections with subtle texture and tasteful geometric shapes, strong calls to action, and a clear services and why-us layout. Where a hero photo would go, use a confident art-directed color panel or gradient with the headline over it, labeled subtly. Never ship a plain, thin, centered-text or wireframe-looking page.';
const CHECK = ' PHOTO CHECK: look closely at every attached image before planning. An image is usable only if it is a clean photograph of a person, a team, a building or a place, or the business own logo. An image is NOT usable if it has sentences, quotes, headlines or slogans baked into it, if it is a banner or collage, if it is a strip of other companies logos, or if it is blurry or tiny. Start the asset_plan field with exactly this format: USE: then the numbers of the usable images separated by commas (or the word none), then a semicolon, then SKIP: and the other numbers, then a semicolon, then the plan. In the plan, refer to each image by the Image number in its label. Never place text over an image that already contains text.';
const placeRule = (market) => market ? ' PLACE: this business serves ' + market + '. The design must feel rooted in that place and its nearest big city: its landscape, landmarks, colors, materials and local character. For the Nashville and Middle Tennessee area that means warm Southern and Western character, such as rolling hills, horse farms and fence lines, boots and hats, music-city energy. For another area, use what that region is known for. Use it with taste for a professional firm, as a sense of home and not a costume, and name the area in the copy.' : '';
const notesRule = (notes) => notes ? ' NOTES FROM OUR TEAM about this business (use them to decide what the concept emphasizes, clarifies and fixes; never print these notes on the page): ' + notes : '';
const STYLE_GUIDE = {
  modern: 'STYLE — Modern & sleek: a clean, contemporary site. Generous white space, a crisp modern sans-serif (e.g. Inter-tier quality but not a default), a tight restrained palette with one accent, precise alignment on a clear grid, large soft-cornered cards and buttons, and only subtle, tasteful motion. Think a well-funded tech or fintech brand: calm, confident, uncluttered.',
  editorial: 'STYLE — Editorial: a magazine-quality site. A striking serif display face paired with a clean sans for body, strong typographic hierarchy with oversized headlines, an asymmetric, column-aware layout, hairline rules, pull quotes and captions, lots of air. Refined, literary and premium, not corporate.',
  bold: 'STYLE — Bold & vibrant: high energy and high contrast. A confident, saturated color palette, very large expressive headline type, strong geometric shapes and color blocks, punchy buttons, lively but tasteful motion and hover states. Memorable and modern, never garish.',
  warm: 'STYLE — Warm & local: an inviting, human, neighborly feel. An earthy, warm palette (creams, clay, deep greens or warm blues), soft textures, friendly rounded type, real photography front and center, approachable copy. Rooted in the local area and community; feels trustworthy and personal.',
  classic: 'STYLE — Classic & trusted: timeless and authoritative, well suited to insurance, law and finance. A conservative palette (deep navy or charcoal with gold or a single accent), an elegant serif for headlines, clean structure, understated detailing, quiet confidence. Established and dependable, never trendy.'
};
const styleRule = (style) => STYLE_GUIDE[style] ? ' ' + STYLE_GUIDE[style] + ' Build all three directions firmly in this style; it is what the client chose.' : '';
const insuranceRule = (industry) => /insur/i.test(industry || '') ? ' INSURANCE FEATURE (required): give the homepage a prominent "Get a free quote" call to action in the hero AND repeat it near the contact section. Include a simple "Upload your current declarations (dec) page for a faster quote" area styled as a drop zone or file button (it does not need to work in the concept, just show it clearly). This fast-quote / dec-page upload is the single feature insurance customers want most, so make it obvious.' : '';
const rulesFor = (p, style) => RULES + LOOK + CHECK + placeRule(p.market) + notesRule(clean(p.notes, 1500)) + styleRule(style) + insuranceRule(p.industry);

const UA = 'Mozilla/5.0 (compatible; SoHoMediaHouse-Concept/1.0; +https://www.sohomediahouse.com)';
// Photos already published on the prospect's own homepage (portraits, team, office, logo). Checked so a broken link never reaches the design step.
async function sitePhotos(html, base) {
  const seen = new Set(), cand = [];
  const tags = html.match(/<img\b[^>]*>/gi) || [];
  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]*>/i);
  if (og) tags.unshift(og[0].replace(/content=/i, 'src='));
  for (const t of tags) {
    const src = (t.match(/\b(?:data-src|src)=["']([^"']+)["']/i) || [])[1];
    const alt = clean((t.match(/\balt=["']([^"']*)["']/i) || [])[1] || '', 120);
    if (!src || /^data:/i.test(src)) continue;
    let u; try { u = new URL(src.replace(/&amp;/g, '&'), base).href; } catch (e) { continue; }
    if (!/^https:\/\//i.test(u) || /[\s"'<>]/.test(u) || seen.has(u)) continue;
    if (!/\.(jpe?g|png|webp)(\?|$)/i.test(u) || /(icon|sprite|pixel|spacer|loader|arrow|button|badge|favicon|captcha|emoji)/i.test(u)) continue;
    seen.add(u); cand.push({ u, alt });
    if (cand.length >= 14) break;
  }
  const bg = html.match(/url\((['"]?)([^'")]+\.(?:jpe?g|png|webp)(?:\?[^'")]*)?)\1\)/gi) || [];
  for (const m of bg) {
    const src = (m.match(/url\((['"]?)([^'")]+)\1\)/i) || [])[2];
    if (!src || /^data:/i.test(src)) continue;
    let u; try { u = new URL(src.replace(/&amp;/g, '&'), base).href; } catch (e) { continue; }
    if (!/^https:\/\//i.test(u) || /[\s"'<>]/.test(u) || seen.has(u)) continue;
    if (/(icon|sprite|pixel|spacer|loader|arrow|button|badge|favicon|pattern|texture|bg-pattern)/i.test(u)) continue;
    seen.add(u); cand.push({ u, alt: 'Hero/background image' });
    if (cand.length >= 20) break;
  }
  const out = [];
  await Promise.all(cand.map(async (c) => {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(c.u, { method: 'HEAD', signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': UA } });
      clearTimeout(tm);
      const type = String(r.headers.get('content-type') || ''), len = parseInt(r.headers.get('content-length') || '0', 10);
      if (!r.ok || !/^image\/(jpeg|png|webp)/i.test(type) || len < 9000 || len > 4500000) return;
      const logo = /logo/i.test(c.u + ' ' + c.alt);
      const file = decodeURIComponent(c.u.split('?')[0].split('/').pop() || '').replace(/[-_]+/g, ' ').slice(0, 60);
      out.push({ url: c.u, role: logo ? 'logo' : 'photo', label: (c.alt || file || 'Image') + ' (from their current site)', len });
    } catch (e) { }
  }));
  return out.sort((a, b) => (a.role === 'logo' ? -1 : 0) - (b.role === 'logo' ? -1 : 0) || b.len - a.len).slice(0, 6).map(({ len, ...a }) => a);
}
// Area photos we keep for each market (hub_settings key "locale_photos": { "Nashville TN": [{ "url": "...", "label": "..." }] }).
async function areaPhotos(market) {
  try {
    const r = await sb('hub_settings?select=value&key=eq.locale_photos', { method: 'GET' });
    const map = JSON.parse((r && r[0] && r[0].value) || '{}');
    return (Array.isArray(map[market]) ? map[market] : []).filter((a) => a && /^https:\/\/[^\s"'<>]+$/.test(a.url || '')).slice(0, 4)
      .map((a) => ({ url: a.url, role: 'photo', label: 'Area photo for ' + market + ': ' + clean(a.label, 120) }));
  } catch (e) { return []; }
}


const shell = (title, msg, refresh) => `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">${refresh ? '<meta http-equiv="refresh" content="20">' : ''}<title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0f;color:#fff;font-family:'Segoe UI',system-ui,sans-serif;padding:24px}.c{max-width:480px;text-align:center}.b{font-family:Georgia,serif;letter-spacing:.18em;text-transform:uppercase;color:#C9A96E;font-size:13px;margin-bottom:18px}h1{font-family:Georgia,serif;font-weight:400;font-size:30px;margin:0 0 10px}p{color:rgba(255,255,255,.6);line-height:1.7;margin:0}</style></head>
<body><div class="c"><div class="b">SoHo Media House</div><h1>${title}</h1><p>${msg}</p></div></body></html>`;

async function siteText(domain) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://' + domain, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': UA } });
    const html = (await r.text()).slice(0, 400000);
    const title = (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
    const photos = await sitePhotos(html, r.url || 'https://' + domain).catch(() => []);
    return { text: ('Page title: ' + title.trim() + '. ' + text).slice(0, 5000), photos };
  } catch (e) { return { text: '', photos: [] }; } finally { clearTimeout(timer); }
}

const patch = (id, fields) => sb('call_mockups?id=eq.' + id, { method: 'PATCH', body: JSON.stringify(fields) });
const fail = (id, e) => patch(id, { status: 'failed', error: String((e && e.message) || e).slice(0, 900), done_at: new Date().toISOString() }).catch(() => {});

function leadFor(p, text, assets) {
  return { business_name: p.agency, first_name: '', last_name: '', service: 'Redesign of the existing website (' + (p.industry || 'local business') + ', ' + (p.market || '') + ')', style: 'Premium, photo-led and rooted in ' + (p.market || 'its home area') + '; trustworthy and easy to use on a phone', brand_colors: '', inspiration: '',
    current_website: p.website, goals: 'CURRENT SITE TEXT (the only source of facts): ' + text, assets: assets || [] };
}

async function stepDirect(m) {
  try {
    const [p] = await sb('call_prospects?select=id,agency,website,industry,market,status,notes&id=eq.' + m.prospect_id, { method: 'GET' });
    if (!p || !p.website) throw new Error('This business has no website on file.');
    const { text, photos } = await siteText(p.website);
    if (text.length < 200) throw new Error('Their current site could not be read, so no concept was made.');
    const area = await areaPhotos(p.market);
    let assets = photos.concat(area).map((a, i) => ({ ...a, label: 'Image ' + (i + 1) + ': ' + a.label }));
    const mine = assets.slice(photos.length);
    const rules = rulesFor(p, m.style);
    let directions, dir;
    try {
      directions = await artDirect(leadFor(p, text, assets), rules, null);
      dir = directions[0];
      // Keep only the images the art director judged usable after looking at them. Area photos are ours and always stay.
      const use = String((dir && dir.asset_plan) || '').match(/USE:\s*([^;]*)/i);
      const nums = use ? (use[1].match(/\d+/g) || []).map(Number) : null;
      assets = assets.filter((a, i) => mine.includes(a) || (nums && nums.includes(i + 1)));
    } catch (e) {
      console.error('mockup direct with photos', e);
      assets = mine;
      directions = await artDirect(leadFor(p, text, assets), rules, null);
      dir = directions[0];
    }
    await patch(m.id, { direction: { dir, text, assets, rules }, name: clean(dir && dir.name, 80) || 'Concept' });
    const r = await fetch(SITE.replace('https://', 'https://www.') + '/api/mockup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id, k: m.build_key, step: 'build' }) });
    if (!r.ok) throw new Error('build step did not start (' + r.status + ')');
  } catch (e) { console.error('mockup direct', e); await fail(m.id, e); }
}

async function stepBuild(m, lean) {
  try {
    const [p] = await sb('call_prospects?select=id,agency,website,industry,market&id=eq.' + m.prospect_id, { method: 'GET' });
    const d = m.direction || {};
    if (!p || !d.dir) throw new Error('Art direction is missing.');
    const html = await build(leadFor(p, d.text || '', d.assets || []), d.dir, m.name || 'Concept', d.rules || RULES, lean);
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


// View tracking: one row per real open of /m/<id>. Link-preview robots (text messages, Facebook, Slack...) are skipped.
// Add ?preview=1 to your own link so your own opens are not counted.
// The team gets an email on the first open and whenever a NEW device opens it (a sign the link was passed on).
const BOTS = /bot|crawl|spider|preview|facebookexternalhit|facebot|whatsapp|telegram|slack|discord|skype|linkedin|twitter|embedly|quora|pinterest|vkshare|w3c_validator|curl|wget|python|node-fetch|axios|headless|lighthouse|vercel|google-|bingpreview|applebot|iframely|outbrain|metainspector/i;
const deviceOf = (ua) => /ipad|tablet/i.test(ua) ? 'Tablet' : /mobi|iphone|android/i.test(ua) ? 'Phone' : 'Computer';
const browserOf = (ua) => /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : /firefox|fxios/i.test(ua) ? 'Firefox' : 'Browser';
async function logView(t, req, name) {
  try {
    const h = req.headers || {};
    const ua = String(h['user-agent'] || '');
    if (!ua || BOTS.test(ua)) return;
    const ip = String(h['x-forwarded-for'] || '').split(',')[0].trim();
    const visitor = createHash('sha256').update('soho-mockup|' + ip + '|' + ua).digest('hex').slice(0, 24);
    const dec = (v) => { try { return decodeURIComponent(String(v || '')); } catch (e) { return String(v || ''); } };
    const row = { mockup_id: t, visitor, city: dec(h['x-vercel-ip-city']).slice(0, 80) || null, region: String(h['x-vercel-ip-country-region'] || '').slice(0, 20) || null, country: String(h['x-vercel-ip-country'] || '').slice(0, 4) || null, device: deviceOf(ua) + ' · ' + browserOf(ua), referrer: String(h['referer'] || '').slice(0, 300) || null };
    const before = await sb('mockup_views?select=visitor&mockup_id=eq.' + t + '&limit=2000', { method: 'GET' }).catch(() => []);
    await sb('mockup_views', { method: 'POST', body: JSON.stringify(row) });
    const views = (before || []).length + 1;
    const seen = new Set((before || []).map((r) => r.visitor));
    if (seen.has(visitor)) return;
    const people = seen.size + 1;
    const where = [row.city, row.region, row.country].filter(Boolean).join(', ') || 'unknown place';
    const first = people === 1;
    const subject = first ? 'Opened: ' + (name || 'your concept') : 'Opened on a new device (may have been shared): ' + (name || 'your concept');
    const link = SITE.replace('https://', 'https://www.') + '/m/' + t;
    const html = '<p><b>' + esc(subject) + '</b></p><p>When: ' + esc(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' })) + ' (Central)<br>Where: ' + esc(where) + '<br>Device: ' + esc(row.device) + '</p><p>Total opens: <b>' + views + '</b><br>Different devices: <b>' + people + '</b>' + (people > 1 ? ' (more than one device usually means the link was passed on)' : '') + '</p><p><a href="' + link + '?preview=1">' + esc(link) + '</a></p><p style="color:#777;font-size:12px">Opens by link-preview robots and links with ?preview=1 are not counted. Places come from the network, so they are approximate.</p>';
    await sendEmail({ from: FROM, to: TEAM_INBOX, subject, html });
  } catch (e) { console.error('mockup view', e); }
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const t = String((req.query && req.query.t) || '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    if (!UUID.test(t)) return res.status(404).send(shell('Link not valid', 'This concept link is incomplete or has been removed.'));
    const rows = await sb('call_mockups?select=status,html,name&id=eq.' + t, { method: 'GET' }).catch(() => null);
    const m = rows && rows[0];
    if (!m) return res.status(404).send(shell('Link not valid', 'This concept link is incomplete or has been removed.'));
    if (m.status === 'done' && m.html) {
      const own = String((req.query && req.query.preview) || '') === '1';
      if (!own) waitUntil(logView(t, req, m.name));
      return res.status(200).send(m.html);
    }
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
