// Extra Call List actions: evaluation notes and a second site to audit. Used only by api/calls.js after its sign-in check.
import { sb, clean } from './design.js';

// Returns an error message to show the caller, or null when the change was saved.
export async function extra(body, who) {
  const id = parseInt(body.prospect_id, 10);
  if (!id) return 'Unknown business.';
  const rows = await sb('call_prospects?select=id&id=eq.' + id, { method: 'GET' });
  if (!rows || !rows[0]) return 'Unknown business.';

  if (body.action === 'note') {
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ notes: clean(body.notes, 4000) || null, notes_by: who, notes_at: new Date().toISOString() }) });
    return null;
  }

  if (body.action === 'site2') {
    const site = clean(body.website2, 200).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (site && !/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(site)) return 'Enter a website address, like example.com.';
    await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ website2: site || null, audit2: null, audit2_at: null }) });
    if (!site) return null;
    try {
      const r = await fetch('https://www.sohomediahouse.com/api/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: site, source: 'prospect-audit' }) });
      const a = await r.json();
      if (r.ok && a && typeof a.overall === 'number') {
        await sb('call_prospects?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ audit2: a, audit2_at: new Date().toISOString() }) });
      }
    } catch (e) { /* the site is saved; the audit can be run again from the card */ }
    return null;
  }
  return 'Unknown action.';
}
