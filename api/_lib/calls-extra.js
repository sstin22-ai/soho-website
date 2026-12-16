// Extra Call List actions used only by api/calls.js after its sign-in check:
// evaluation notes, a second site to audit, editing the fix, changing the contact email,
// running the main audit, editing a business's details, reassigning, hiding, and adding a business.
import { sb, clean } from './design.js';

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i;
const SITE_RE = /^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i;
const ASSIGNEES = ['Sandra', 'Tiara'];
const site = (v) => clean(v, 200).replace(/^https?:\/\//i, '').replace(/\/+$/, '');

async function runAudit(s) {
  try {
    const r = await fetch('https://www.sohomediahouse.com/api/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: s, source: 'prospect-audit' }) });
    const a = await r.json();
    if (r.ok && a && typeof a.overall === 'number') return a;
  } catch (e) { /* caller decides */ }
  return null;
}

// Add a new business by hand. No prospect_id. Returns an error string or null.
export async function addProspect(body, who) {
  const agency = clean(body.agency, 160);
  if (!agency) return 'Type the business name.';
  const web = site(body.website);
  if (web && !SITE_RE.test(web)) return 'Enter a website like example.com, or leave it blank.';
  const row = {
    agency,
    website: web || null,
    phone: clean(body.phone, 40) || null,
    industry: clean(body.industry, 80) || null,
    market: clean(body.market, 80) || null,
    assigned_to: ASSIGNEES.includes(body.assigned_to) ? body.assigned_to : null,
    status: 'new',
    hidden: false
  };
  const made = await sb('call_prospects', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(row) });
  const p = made && made[0];
  if (p && p.id && web) {
    const a = await runAudit(web);
    if (a) await sb('call_prospects?id=eq.' + p.id, { method: 'PATCH', body: JSON.stringify({ audit: a, audit_at: new Date().toISOString() }) });
  }
  return null;
}

// Returns an error message to show the caller, or null when the change was saved.
export async function extra(body, who) {
  const id = parseInt(body.prospect_id, 10);
  if (!id) return 'Unknown business.';
  const rows = await sb('call_prospects?select=id,website&id=eq.' + id, { method: 'GET' });
  if (!rows || !rows[0]) return 'Unknown business.';

  if (body.action === 'note') {
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ notes: clean(body.notes, 4000) || null, notes_by: who, notes_at: new Date().toISOString() }) });
    return null;
  }

  if (body.action === 'set_fix') {
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ fix: clean(body.fix, 600) || null }) });
    return null;
  }

  if (body.action === 'set_email') {
    const email = clean(body.contact_email, 200).toLowerCase();
    if (email && !EMAIL_RE.test(email)) return 'Enter a valid email address, like name@example.com.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ contact_email: email || null, email_note: clean(body.email_note, 200) || null }) });
    return null;
  }

  if (body.action === 'set_details') {
    const web = site(body.website);
    if (web && !SITE_RE.test(web)) return 'Enter a website like example.com, or leave it blank.';
    const fields = {};
    if ('agency' in body) { const a = clean(body.agency, 160); if (!a) return 'The business name cannot be blank.'; fields.agency = a; }
    if ('website' in body) fields.website = web || null;
    if ('phone' in body) fields.phone = clean(body.phone, 40) || null;
    if ('industry' in body) fields.industry = clean(body.industry, 80) || null;
    if ('market' in body) fields.market = clean(body.market, 80) || null;
    if (!Object.keys(fields).length) return 'Nothing to change.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify(fields) });
    return null;
  }

  if (body.action === 'set_assignee') {
    const who2 = ASSIGNEES.includes(body.assigned_to) ? body.assigned_to : null;
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ assigned_to: who2 }) });
    return null;
  }

  if (body.action === 'hide_prospect' || body.action === 'unhide_prospect') {
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ hidden: body.action === 'hide_prospect' }) });
    return null;
  }

  if (body.action === 'reaudit') {
    const s = site(rows[0].website);
    if (!s) return 'This business has no website on file.';
    const a = await runAudit(s);
    if (!a) return 'The audit could not be run just now. Try again in a minute.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ audit: a, audit_at: new Date().toISOString() }) });
    return null;
  }

  if (body.action === 'site2') {
    const s = site(body.website2);
    if (s && !SITE_RE.test(s)) return 'Enter a website address, like example.com.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ website2: s || null, audit2: null, audit2_at: null }) });
    if (!s) return null;
    const a = await runAudit(s);
    if (a) await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ audit2: a, audit2_at: new Date().toISOString() }) });
    return null;
  }
  return 'Unknown action.';
}
