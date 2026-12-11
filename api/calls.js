// Call List backend. Called ONLY by the Command Center (command-center-hub), which sends the hub secret
// in the x-hub-secret header after checking the person is signed in. Never linked from the public site.
// Lists the outreach prospects and records who called whom, the result and a note.
import { sb, clean } from './_lib/design.js';

const OUTCOMES = ['No answer', 'Left voicemail', 'Spoke: interested', 'Spoke: not interested', 'Call back', 'Do not call'];

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const secret = String(req.headers['x-hub-secret'] || '');
  let ok = false;
  try { ok = secret.length > 10 && (await sb('rpc/hub_check', { method: 'POST', body: JSON.stringify({ p_secret: secret }) })) === true; } catch (e) { ok = false; }
  if (!ok) return res.status(401).json({ error: 'unauthorized' });

  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { body = {}; } }
  const who = clean(body.who, 40) || 'Team';

  try {
    if (body.action === 'log' || body.action === 'claim' || body.action === 'emailed') {
      const id = parseInt(body.prospect_id, 10);
      const outcome = body.action === 'claim' ? 'Claimed' : body.action === 'emailed' ? 'Emailed audit' : String(body.outcome || '');
      if (!id || (body.action === 'log' && !OUTCOMES.includes(outcome))) return res.status(400).json({ error: 'Pick a result for the call.' });
      await sb('rpc/hub_call_log', { method: 'POST', body: JSON.stringify({ p_prospect: id, p_who: who, p_outcome: outcome, p_note: clean(body.note, 2000) || '' }) });
    }
    const [prospects, logs] = await Promise.all([
      sb('call_prospects?select=id,market,industry,agency,website,phone,fix,assigned_to,status,last_called_at,last_called_by,calls,audit,audit_at,contact_email,email_note,emailed_at,emailed_by&order=id.asc&limit=500', { method: 'GET' }),
      sb('call_logs?select=id,created_at,prospect_id,who,outcome,note&order=created_at.desc&limit=300', { method: 'GET' })
    ]);
    return res.status(200).json({ ok: true, prospects: prospects || [], logs: logs || [], outcomes: OUTCOMES });
  } catch (e) {
    console.error('calls', e);
    return res.status(500).json({ error: 'The call list could not be loaded or saved. Try again in a minute.' });
  }
}
