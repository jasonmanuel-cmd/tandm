/**
 * Instant text alert to the crew when a website form lead comes in.
 *
 * Off unless LEAD_SMS_ALERTS=on. Needs the same Twilio vars as the phone
 * system (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER) plus
 * LEAD_ALERT_PHONE: one or more US numbers, comma-separated.
 *
 * A lead that looks like a bot is still saved (see api/leads.js) but never texted,
 * so a real customer misjudged as a bot is never lost, only not pinged.
 */
import { sendSms, normalizePhone } from './twilio.js';

const MIN_FILL_MS = 2500;
const DEDUPE_MS = 10 * 60 * 1000;
const LINK = /(https?:\/\/|www\.)\S+/i;

/** Returns why a submission looks automated, or '' when it looks human. */
export function leadSpamReason(body = {}) {
    if (String(body.website || '').trim() || String(body._gotcha || '').trim()) return 'honeypot';
    // Only judge timing when the page sent it; older cached pages don't.
    if (body.form_started_at !== undefined && body.form_started_at !== '') {
        const t = Number(body.form_started_at);
        if (!Number.isFinite(t) || t <= 0 || Date.now() - t < MIN_FILL_MS) return 'too_fast';
    }
    if (!normalizePhone(body.phone || '')) return 'bad_phone';
    if (LINK.test(String(body.message || ''))) return 'link_in_message';
    return '';
}

export function buildLeadAlert(lead) {
    const service = lead.service || 'Website lead';
    const note = String(lead.message || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    return `New T&M lead (${service}): ${lead.name || 'No name'}, ${lead.phone || 'no phone'}.${note ? ' ' + note : ''}`;
}

export function alertRecipients() {
    return String(process.env.LEAD_ALERT_PHONE || '')
        .split(',')
        .map((n) => normalizePhone(n))
        .filter(Boolean);
}

const recent = new Map(); // customer phone -> last alert time (per warm lambda)

export function _resetLeadAlertMemory() { recent.clear(); }

/** Sends the alert. Never throws: a failed text must not fail the lead save. */
export async function sendLeadAlert(lead, { send = sendSms } = {}) {
    if (process.env.LEAD_SMS_ALERTS !== 'on') return { skipped: 'disabled' };
    const to = alertRecipients();
    if (!to.length) return { skipped: 'no_recipient' };

    const key = normalizePhone(lead.phone || '');
    const last = recent.get(key);
    if (key && last && Date.now() - last < DEDUPE_MS) return { skipped: 'duplicate' };
    if (key) recent.set(key, Date.now());

    const text = buildLeadAlert(lead);
    const results = await Promise.allSettled(to.map((n) =>
        Promise.race([
            send(n, text),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))
        ])
    ));
    results.forEach((r) => { if (r.status === 'rejected') console.error('lead alert failed:', r.reason?.message); });
    return { sent: results.filter((r) => r.status === 'fulfilled').length };
}
