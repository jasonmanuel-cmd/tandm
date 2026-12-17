import test from 'node:test';
import assert from 'node:assert/strict';

import { leadSpamReason, buildLeadAlert, alertRecipients, sendLeadAlert, _resetLeadAlertMemory } from '../api/_lib/leadAlert.js';

const human = { name: 'Jane Doe', phone: '(661) 555-0142', message: 'Old couch and a fridge', form_started_at: String(Date.now() - 60_000) };

test('lead alert: a normal submission is not flagged', () => {
    assert.equal(leadSpamReason(human), '');
});

test('lead alert: older pages without a timer are not flagged for timing', () => {
    const { form_started_at, ...rest } = human;
    assert.equal(leadSpamReason(rest), '');
});

test('lead alert: honeypot, speed, bad phone and links are flagged', () => {
    assert.equal(leadSpamReason({ ...human, website: 'x' }), 'honeypot');
    assert.equal(leadSpamReason({ ...human, _gotcha: 'x' }), 'honeypot');
    assert.equal(leadSpamReason({ ...human, form_started_at: String(Date.now()) }), 'too_fast');
    assert.equal(leadSpamReason({ ...human, form_started_at: 'abc' }), 'too_fast');
    assert.equal(leadSpamReason({ ...human, phone: '12345' }), 'bad_phone');
    assert.equal(leadSpamReason({ ...human, message: 'cheap seo at https://spam.example' }), 'link_in_message');
});

test('lead alert: text names the service, customer and phone', () => {
    const t = buildLeadAlert({ name: 'Jane Doe', phone: '(661) 555-0142', service: 'Junk Removal', message: 'Old  couch\nand a fridge' });
    assert.equal(t, 'New T&M lead (Junk Removal): Jane Doe, (661) 555-0142. Old couch and a fridge');
});

test('lead alert: recipients are normalised and bad numbers dropped', () => {
    process.env.LEAD_ALERT_PHONE = '(661) 555-0100, 12, +44 20 7946 0000';
    assert.deepEqual(alertRecipients(), ['+16615550100']);
    delete process.env.LEAD_ALERT_PHONE;
});

test('lead alert: nothing is sent unless switched on', async () => {
    _resetLeadAlertMemory();
    delete process.env.LEAD_SMS_ALERTS;
    process.env.LEAD_ALERT_PHONE = '6615550100';
    let calls = 0;
    const r = await sendLeadAlert(human, { send: async () => { calls++; } });
    assert.deepEqual(r, { skipped: 'disabled' });
    assert.equal(calls, 0);
    delete process.env.LEAD_ALERT_PHONE;
});

test('lead alert: sends once, dedupes a repeat, survives a failed send', async () => {
    _resetLeadAlertMemory();
    process.env.LEAD_SMS_ALERTS = 'on';
    process.env.LEAD_ALERT_PHONE = '6615550100';
    const sent = [];
    const r1 = await sendLeadAlert(human, { send: async (to, body) => { sent.push([to, body]); } });
    assert.deepEqual(r1, { sent: 1 });
    assert.equal(sent[0][0], '+16615550100');
    const r2 = await sendLeadAlert(human, { send: async () => { sent.push('again'); } });
    assert.deepEqual(r2, { skipped: 'duplicate' });

    _resetLeadAlertMemory();
    const r3 = await sendLeadAlert(human, { send: async () => { throw new Error('Twilio down'); } });
    assert.deepEqual(r3, { sent: 0 });
    delete process.env.LEAD_SMS_ALERTS;
    delete process.env.LEAD_ALERT_PHONE;
});
