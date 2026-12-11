// Call List backend. Called ONLY by the Command Center (command-center-hub), which sends the hub secret
// in the x-hub-secret header after checking the person is signed in. Never linked from the public site.
// Lists the outreach prospects, records who called whom, and sends one email at a time when a signed-in person presses Send.
import { sb, clean, sendEmail, REPLY_INBOX } from './_lib/design.js';
import PAGE from './_lib/calls-page.js';

const OUTCOMES = ['No answer', 'Left voicemail', 'Spoke: interested', 'Spoke: not interested', 'Call back', 'Do not call'];
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i;
const OPT_OUT = 'If you would rather not hear from us again, reply to this email and say so, and we will not contact you again.';

async function mailingAddress() {
  try {
    const r = await sb('hub_settings?select=value&key=eq.mailing_address', { method: 'GET' });
    return clean(r && r[0] && r[0].value, 300);
  } catch (e) { return ''; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const secret = String(req.headers['x-hub-secret'] || '');
  let ok = false;
  try { ok = secret.length > 10 && (await sb('rpc/hub_check', { method: 'POST', body: JSON.stringify({ p_secret: secret }) })) === true; } catch (e) { ok = false; }
  if (!ok) return res.status(401).json({ error: 'unauthorized' });

  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (e) { body = {}; } }
  const who = clean(body.who, 40) || 'Team';
  const address = await mailingAddress();

  try {
    if (body.action === 'page') return res.status(200).json({ ok: true, html: PAGE });
    if (body.action === 'send_test') {
      await sendEmail({ to: [REPLY_INBOX], reply_to: REPLY_INBOX, subject: 'Call List test email', text: 'This is a test from the Command Center Call List, sent by ' + who + '. Sending works.\n\n--\nSoHo Media House' });
      return res.status(200).json({ ok: true, test: 'sent to ' + REPLY_INBOX });
    }

    if (body.action === 'send_email') {
      const id = parseInt(body.prospect_id, 10);
      const kind = body.kind === 'audit' ? 'audit' : 'followup';
      const to = clean(body.to, 200).toLowerCase();
      const subject = clean(body.subject, 150);
      const text = clean(body.body, 6000);
      if (!address) return res.status(400).json({ error: 'Sending is switched off until the mailing address is confirmed.' });
      if (!id) return res.status(400).json({ error: 'Unknown business.' });
      if (!EMAIL_RE.test(to)) return res.status(400).json({ error: 'Enter one valid email address.' });
      if (!subject || text.length < 40) return res.status(400).json({ error: 'The email needs a subject and a message.' });
      if (/\[[^\]]{2,}\]/.test(text) || /\[[^\]]{2,}\]/.test(subject)) return res.status(400).json({ error: 'Fill in or remove the parts in [brackets] first.' });
      const rows = await sb('call_prospects?select=id,status&id=eq.' + id, { method: 'GET' });
      if (!rows || !rows[0]) return res.status(400).json({ error: 'Unknown business.' });
      if (rows[0].status === 'do not call') return res.status(400).json({ error: 'This business asked not to be contacted. Nothing was sent.' });
      const full = text + '\n\n--\nSoHo Media House\n' + address + '\n' + OPT_OUT;
      await sendEmail({ to: [to], bcc: [REPLY_INBOX], reply_to: REPLY_INBOX, subject, text: full });
      await sb('rpc/hub_call_email', { method: 'POST', body: JSON.stringify({ p_prospect: id, p_who: who, p_kind: kind, p_to: to, p_subject: subject }) });
    }

    if (body.action === 'log' || body.action === 'claim' || body.action === 'emailed') {
      const id = parseInt(body.prospect_id, 10);
      const outcome = body.action === 'claim' ? 'Claimed' : body.action === 'emailed' ? 'Emailed audit' : String(body.outcome || '');
      if (!id || (body.action === 'log' && !OUTCOMES.includes(outcome))) return res.status(400).json({ error: 'Pick a result for the call.' });
      await sb('rpc/hub_call_log', { method: 'POST', body: JSON.stringify({ p_prospect: id, p_who: who, p_outcome: outcome, p_note: clean(body.note, 2000) || '' }) });
    }

    const [prospects, logs] = await Promise.all([
      sb('call_prospects?select=id,market,industry,agency,website,phone,fix,assigned_to,status,last_called_at,last_called_by,calls,audit,audit_at,contact_email,email_note,emailed_at,emailed_by,followup_at,followup_by&order=id.asc&limit=500', { method: 'GET' }),
      sb('call_logs?select=id,created_at,prospect_id,who,outcome,note&order=created_at.desc&limit=300', { method: 'GET' })
    ]);
    return res.status(200).json({ ok: true, prospects: prospects || [], logs: logs || [], outcomes: OUTCOMES, sending_ready: Boolean(address), sent: body.action === 'send_email' });
  } catch (e) {
    console.error('calls', e);
    const msg = String((e && e.message) || '');
    if (body.action === 'send_email' || body.action === 'send_test') return res.status(502).json({ error: 'The email could not be sent. Nothing was recorded. ' + (msg.indexOf('Resend') === 0 ? msg.slice(0, 160) : 'Try again in a minute.') });
    return res.status(500).json({ error: 'The call list could not be loaded or saved. Try again in a minute.' });
  }
}
