// Call List backend. Called ONLY by the Command Center (command-center-hub), which sends the hub secret
// in the x-hub-secret header after checking the person is signed in. Never linked from the public site.
// Lists the outreach prospects, records who called whom, and sends one email at a time when a signed-in person presses Send.
import { sb, clean, sendEmail, REPLY_INBOX } from './_lib/design.js';
import PAGE from './_lib/calls-page.js';
import { extra, addProspect, chat } from './_lib/calls-extra.js';

const OUTCOMES = ['No answer', 'Left voicemail', 'Spoke: interested', 'Spoke: not interested', 'Call back', 'Do not call'];
const STYLES = ['modern', 'editorial', 'bold', 'warm', 'classic'];
const EXTRA_ACTIONS = ['note', 'site2', 'set_fix', 'set_email', 'reaudit', 'set_details', 'set_assignee', 'hide_prospect', 'unhide_prospect'];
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
    if (body.action === 'leads') {
      const [leads, audit_leads] = await Promise.all([
        sb('intake_submissions?select=id,created_at,first_name,last_name,business_name,email,phone,current_website,service,goals,status,mockups_sent_at&status=not.in.(archived_test,archived,deleted)&order=created_at.desc&limit=50', { method: 'GET' }).catch(() => []),
        sb('audit_requests?select=created_at,url,overall,contact_email,source&contact_email=not.is.null&order=created_at.desc&limit=50', { method: 'GET' }).catch(() => [])
      ]);
      return res.status(200).json({ ok: true, leads: leads || [], audit_leads: audit_leads || [] });
    }
    if (body.action === 'mockup_start') {
      const id = parseInt(body.prospect_id, 10);
      const rows = id ? await sb('call_prospects?select=id,website,status&id=eq.' + id, { method: 'GET' }) : null;
      if (!rows || !rows[0]) return res.status(400).json({ error: 'Unknown business.' });
      if (!rows[0].website) return res.status(400).json({ error: 'This business has no website on file, so a mockup cannot be made.' });
      if (rows[0].status === 'do not call') return res.status(400).json({ error: 'This business asked not to be contacted.' });
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const recent = await sb('call_mockups?select=id,prospect_id,status,created_at&created_at=gte.' + encodeURIComponent(since), { method: 'GET' });
      const capRow = await sb('hub_settings?select=value&key=eq.mockups_per_day', { method: 'GET' }).catch(() => null);
      const cap = parseInt(capRow && capRow[0] && capRow[0].value, 10) || 25;
      if (recent.length >= cap) return res.status(400).json({ error: 'Daily mockup limit reached (' + cap + '). Try again tomorrow or ask to raise it.' });
      if (recent.some((m) => m.prospect_id === id && m.status === 'building' && Date.now() - new Date(m.created_at).getTime() < 12 * 60000)) return res.status(400).json({ error: 'A mockup for this business is already being built.' });
      const style = STYLES.includes(body.style) ? body.style : null;
      const made = await sb('call_mockups', { method: 'POST', body: JSON.stringify({ prospect_id: id, created_by: who, style }) });
      const mk = made && made[0];
      const started = await fetch('https://www.sohomediahouse.com/api/mockup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: mk.id, k: mk.build_key, step: 'direct' }) });
      if (!started.ok) {
        await sb('call_mockups?id=eq.' + mk.id, { method: 'PATCH', body: JSON.stringify({ status: 'failed', error: 'could not start (' + started.status + ')' }) });
        return res.status(502).json({ error: 'The mockup could not be started. Try again in a minute.' });
      }
    }

    if (body.action === 'send_test') {
      await sendEmail({ to: [REPLY_INBOX], reply_to: REPLY_INBOX, subject: 'Call List test email', text: 'This is a test from the Command Center Call List, sent by ' + who + '. Sending works.\n\n--\nSoHo Media House' });
      return res.status(200).json({ ok: true, test: 'sent to ' + REPLY_INBOX });
    }

    if (body.action === 'send_email') {
      const id = parseInt(body.prospect_id, 10);
      const kind = body.kind === 'audit' ? 'audit' : 'followup';
      const toList = [...new Set(clean(body.to, 600).toLowerCase().split(/[\s,;]+/).filter(Boolean))];
      const to = toList.join(', ');
      const files = Array.isArray(body.attachments) ? body.attachments.slice(0, 4) : [];
      const subject = clean(body.subject, 150);
      const text = clean(body.body, 6000);
      if (!address) return res.status(400).json({ error: 'Sending is switched off until the mailing address is confirmed.' });
      if (!id) return res.status(400).json({ error: 'Unknown business.' });
      if (!toList.length) return res.status(400).json({ error: 'Enter at least one email address.' });
      if (toList.length > 5) return res.status(400).json({ error: 'Send to 5 addresses or fewer.' });
      const badTo = toList.filter((e) => !EMAIL_RE.test(e));
      if (badTo.length) return res.status(400).json({ error: 'Check this email address: ' + badTo[0] });
      const attach = [];
      let attachBytes = 0;
      for (const f of files) {
        const name = clean(f && f.filename, 120).replace(/[^\w .()-]/g, '_');
        const content = String((f && f.content) || '').replace(/^data:[^,]*,/, '');
        if (!/\.(pdf|png|jpe?g|docx?)$/i.test(name)) return res.status(400).json({ error: 'Attach PDF, Word, PNG or JPG files only.' });
        if (!content || !/^[A-Za-z0-9+/=\s]+$/.test(content)) return res.status(400).json({ error: 'One attachment could not be read. Remove it and add it again.' });
        attachBytes += Math.floor(content.replace(/\s/g, '').length * 3 / 4);
        attach.push({ filename: name, content: content.replace(/\s/g, '') });
      }
      if (attachBytes > 3 * 1024 * 1024) return res.status(400).json({ error: 'Attachments are too large. Keep them under 3 MB in total.' });
      if (!subject || text.length < 40) return res.status(400).json({ error: 'The email needs a subject and a message.' });
      if (/add what you discussed and what you promised|add your recommendation/i.test(text + ' ' + subject)) return res.status(400).json({ error: 'Type your recap and your recommendation over the two [add ...] lines first, or delete those lines.' });
      const rows = await sb('call_prospects?select=id,status&id=eq.' + id, { method: 'GET' });
      if (!rows || !rows[0]) return res.status(400).json({ error: 'Unknown business.' });
      if (rows[0].status === 'do not call') return res.status(400).json({ error: 'This business asked not to be contacted. Nothing was sent.' });
      const full = text + '\n\n--\nSoHo Media House\n' + address + '\n' + OPT_OUT;
      const sj = await sendEmail({ to: toList, bcc: [REPLY_INBOX], reply_to: REPLY_INBOX, subject, text: full, ...(attach.length ? { attachments: attach } : {}) });
      await sb('rpc/hub_call_email', { method: 'POST', body: JSON.stringify({ p_prospect: id, p_who: who, p_kind: kind, p_to: to, p_subject: subject + (attach.length ? ' \u00b7 Files: ' + attach.map((x) => x.filename).join(', ') : '') }) });
      try { await sb('sent_emails', { method: 'POST', body: JSON.stringify({ prospect_id: id, who, kind, to_addr: to, subject, resend_id: sj && sj.id ? String(sj.id) : null }) }); } catch (e) { /* tracking is best-effort */ }
    }

    if (body.action === 'chat') {
      const out = await chat(body);
      if (out.error) return res.status(400).json({ error: out.error });
      return res.status(200).json({ ok: true, reply: out.reply });
    }

    if (body.action === 'add_prospect') {
      const bad = await addProspect(body, who);
      if (bad) return res.status(400).json({ error: bad });
    }

    if (EXTRA_ACTIONS.includes(body.action)) {
      const bad = await extra(body, who);
      if (bad) return res.status(400).json({ error: bad });
    }

    if (body.action === 'log' || body.action === 'claim' || body.action === 'emailed') {
      const id = parseInt(body.prospect_id, 10);
      const outcome = body.action === 'claim' ? 'Claimed' : body.action === 'emailed' ? 'Emailed audit' : String(body.outcome || '');
      if (!id || (body.action === 'log' && !OUTCOMES.includes(outcome))) return res.status(400).json({ error: 'Pick a result for the call.' });
      await sb('rpc/hub_call_log', { method: 'POST', body: JSON.stringify({ p_prospect: id, p_who: who, p_outcome: outcome, p_note: clean(body.note, 2000) || '' }) });
    }

    const [prospects, logs] = await Promise.all([
      sb('call_prospects?select=id,market,industry,agency,website,phone,fix,assigned_to,status,hidden,last_called_at,last_called_by,calls,audit,audit_at,contact_email,email_note,emailed_at,emailed_by,followup_at,followup_by,notes,notes_by,notes_at,website2,audit2,audit2_at&order=id.asc&limit=500', { method: 'GET' }),
      sb('call_logs?select=id,created_at,prospect_id,who,outcome,note&order=created_at.desc&limit=300', { method: 'GET' })
    ]);
    const mockups = await sb('call_mockups?select=id,prospect_id,status,name,style,created_at,created_by,done_at,error&order=created_at.desc&limit=400', { method: 'GET' }).catch(() => []);
    const emails = await sb('sent_emails?select=prospect_id,kind,to_addr,subject,sent_at,delivered_at,opened_at,opens&order=sent_at.desc&limit=400', { method: 'GET' }).catch(() => []);
    return res.status(200).json({ ok: true, mockups: mockups || [], emails: emails || [], prospects: prospects || [], logs: logs || [], outcomes: OUTCOMES, sending_ready: Boolean(address), sent: body.action === 'send_email' });
  } catch (e) {
    console.error('calls', e);
    const msg = String((e && e.message) || '');
    if (body.action === 'send_email' || body.action === 'send_test') return res.status(502).json({ error: 'The email could not be sent. Nothing was recorded. ' + (msg.indexOf('Resend') === 0 ? msg.slice(0, 160) : 'Try again in a minute.') });
    return res.status(500).json({ error: 'The call list could not be loaded or saved. Try again in a minute.' });
  }
}
