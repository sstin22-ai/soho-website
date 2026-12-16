// Extra Call List actions: evaluation notes, a second site to audit, editing the fix,
// changing the contact email, and re-running the main audit. Used only by api/calls.js after its sign-in check.
import { sb, clean } from './design.js';

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i;

async function runAudit(site) {
  try {
    const r = await fetch('https://www.sohomediahouse.com/api/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: site, source: 'prospect-audit' }) });
    const a = await r.json();
    if (r.ok && a && typeof a.overall === 'number') return a;
  } catch (e) { /* caller decides */ }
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

  if (body.action === 'reaudit') {
    const site = clean(rows[0].website, 200).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!site) return 'This business has no website on file.';
    const a = await runAudit(site);
    if (!a) return 'The audit could not be run just now. Try again in a minute.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ audit: a, audit_at: new Date().toISOString() }) });
    return null;
  }

  if (body.action === 'site2') {
    const site = clean(body.website2, 200).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (site && !/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(site)) return 'Enter a website address, like example.com.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ website2: site || null, audit2: null, audit2_at: null }) });
    if (!site) return null;
    const a = await runAudit(site);
    if (a) await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ audit2: a, audit2_at: new Date().toISOString() }) });
    return null;
  }
  return 'Unknown action.';
}
