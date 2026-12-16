// Resend webhook receiver for email open/delivery tracking on the Call List.
// Resend sends events here (configured in the Resend dashboard). We verify the Svix signature
// with RESEND_WEBHOOK_SECRET, then record delivered/opened against the matching sent email.
// Open tracking is best-effort and not precise: some mail apps (notably Apple Mail Privacy
// Protection) pre-load images and report an "open" the person never made, and no reliable
// location is available. We record only that an open event arrived and when it first arrived.
import crypto from 'crypto';
import { sb } from './_lib/design.js';

export const config = { api: { bodyParser: false } };

function readRaw(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1000000) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// Svix signature check. Header svix-signature is space-separated "v1,<base64sig>" items.
function verify(secret, id, timestamp, body, header) {
  try {
    const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const signed = id + '.' + timestamp + '.' + body;
    const expected = crypto.createHmac('sha256', key).update(signed).digest('base64');
    const got = String(header || '').split(/\s+/).map((p) => p.split(',')[1] || p);
    return got.some((s) => {
      try { return s && s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)); } catch (e) { return false; }
    });
  } catch (e) { return false; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const secret = process.env.RESEND_WEBHOOK_SECRET || '';
  if (!secret) return res.status(500).json({ error: 'not configured' });
  const raw = await readRaw(req).catch(() => '');
  const id = String(req.headers['svix-id'] || '');
  const ts = String(req.headers['svix-timestamp'] || '');
  const sig = req.headers['svix-signature'];
  if (!verify(secret, id, ts, raw, sig)) return res.status(401).json({ error: 'bad signature' });
  let evt = {};
  try { evt = JSON.parse(raw || '{}'); } catch (e) { return res.status(400).json({ error: 'bad json' }); }
  const type = String(evt.type || '');
  const emailId = String((evt.data && (evt.data.email_id || evt.data.id)) || '');
  if (emailId && (type === 'email.opened' || type === 'email.delivered')) {
    try { await sb('rpc/hub_email_event', { method: 'POST', body: JSON.stringify({ p_resend_id: emailId, p_type: type }) }); } catch (e) { /* ignore */ }
  }
  return res.status(200).json({ ok: true });
}
