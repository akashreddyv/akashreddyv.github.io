#!/usr/bin/env node
/* ============================================================
   Email newsletter issues (GitHub Actions, after the site is built and published).

   For each issue in _build/data/newsletter/ from the last 30 days whose "Email it" is:
     test  a copy to Akash's Gmail: the contact Worker sends it, once per version of the issue.
     all   every subscriber, once, from Akash's own Gmail as "Akash Reddy <mail@reachakash.com>"
           (Gmail sends as mail@ because it is set up there under "Send mail as"). Needs
           "Show on the website" on, the mailing address (admin page, Site text) that US law
           requires in marketing email, and the Gmail secrets below. Waits until the issue's page
           is live (its "read it on the web" link), asks the Worker who still needs it, sends one
           email each with its own unsubscribe link, and reports back as it goes, so nobody gets
           an issue twice. Up to 300 people a run, under Gmail's daily limit; the next run
           (the workflow also runs daily) carries on.

     NEWSLETTER_TOKEN=...  GMAIL_USER=...  GMAIL_APP_PASSWORD=...  node _build/newsletter-send.js
     node _build/newsletter-send.js --dry-run     show what would be sent, send nothing

   Needs nodemailer for "all" (the workflow installs it outside the checkout). Never fails the
   build: problems are printed as GitHub warnings. Never prints subscriber addresses.
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const newsletter = require('./newsletter.js');

const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'https://reachakash.com';
const API = 'https://api.reachakash.com';
const FROM = { name: 'Akash Reddy', address: 'mail@reachakash.com' };
const DRY = process.argv.includes('--dry-run');
const TOKEN = process.env.NEWSLETTER_TOKEN || '';
const GMAIL_USER = process.env.GMAIL_USER || '';
const GMAIL_PASS = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const WINDOW_DAYS = 30;
const PER_RUN = 300;

const warn = (msg) => console.log(`::warning title=Newsletter::${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function worker(pathname, body) {
  const res = await fetch(API + pathname, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${pathname} answered ${res.status} ${data.error || ''}`.trim());
  return data;
}

// Wait (up to about 5 minutes) until GitHub Pages serves the issue's page.
async function waitUntilLive(url, title) {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
      if (res.ok && (await res.text()).includes(title.replace(/&/g, '&amp;').replace(/</g, '&lt;'))) return true;
    } catch (e) { /* not yet */ }
    await sleep(10000);
  }
  return false;
}

async function sendTest(issue, payload, label) {
  const data = await worker('/newsletter/send', payload);
  if (data.status === 'sent') console.log(`Newsletter: ${label} test copy sent to Akash.`);
  else if (data.status === 'already') console.log(`Newsletter: ${label} already had a test copy for this version; nothing sent.`);
  else warn(`${label}: the test copy didn't go out (${data.error || data.status}).`);
}

async function sendAll(issue, payload, label) {
  if (!GMAIL_USER || !GMAIL_PASS) { warn(`${label} was not emailed: Gmail isn't connected yet (GMAIL_USER and GMAIL_APP_PASSWORD).`); return; }
  let nodemailer;
  try { nodemailer = require('nodemailer'); } catch (e) { warn('nodemailer is not installed, so nothing was emailed.'); return; }

  const list = await worker('/newsletter/recipients', { slug: issue.slug, limit: PER_RUN });
  if (list.status === 'already') { console.log(`Newsletter: ${label} already went to everyone (${list.count}).`); return; }

  const sent = [];
  const flush = async () => { if (sent.length) await worker('/newsletter/progress', { slug: issue.slug, sent: sent.splice(0) }); };
  let stopped = '';
  if (list.recipients.length) {
    const mailer = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: GMAIL_USER, pass: GMAIL_PASS },
      pool: true, maxConnections: 1, rateDelta: 1000, rateLimit: 4   // gently: at most 4 a second
    });
    try {
      await mailer.verify();
    } catch (e) {
      warn(`${label} was not emailed: Gmail didn't accept the login (${e.responseCode || e.code || ''} ${String(e.message).slice(0, 120)}). Make a new app password and connect it again.`);
      mailer.close();
      return;
    }
    for (const r of list.recipients) {
      try {
        await mailer.sendMail({
          from: FROM,
          replyTo: FROM.address,
          to: r.email,
          subject: issue.title,
          html: payload.html.split('{{unsubscribe_url}}').join(r.unsubscribe),
          text: payload.text.split('{{unsubscribe_url}}').join(r.unsubscribe),
          headers: {
            'List-Unsubscribe': `<${r.unsubscribe}>, <mailto:${FROM.address}?subject=unsubscribe>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
          }
        });
        sent.push(r.email);
        if (sent.length >= 5) await flush();
      } catch (e) {
        // Most Gmail errors here are about the account (daily limit, too fast), not one address: stop and
        // let the next run carry on from where this one got to.
        stopped = `${e.responseCode || e.code || ''} ${String(e.message).slice(0, 160)}`.trim();
        break;
      }
    }
    mailer.close();
    await flush();
  }

  if (stopped) { warn(`${label}: Gmail stopped the send (${stopped}). The next run carries on with the rest.`); return; }
  if (list.remaining > list.recipients.length) {
    console.log(`Newsletter: ${label} went to ${list.recipients.length} more people; ${list.remaining - list.recipients.length} to go on the next run.`);
    return;
  }
  const done = await worker('/newsletter/progress', { slug: issue.slug, sent: [], finished: true, subject: issue.title, url: payload.url });
  if (done.status === 'done') console.log(`Newsletter: ${label} sent to all ${done.count} subscriber(s).`);
  else console.log(`Newsletter: ${label}: ${done.remaining || 'some'} subscriber(s) joined while it was sending; the next run reaches them.`);
}

(async () => {
  const site = JSON.parse(fs.readFileSync(path.join(ROOT, '_build/data/site.json'), 'utf8'));
  const address = String(site.newsletterAddress || '').trim();
  const { all } = newsletter.load(ROOT);
  const cutoff = new Date(Date.now() - WINDOW_DAYS * 864e5).toISOString().slice(0, 10);
  const due = all.filter((i) => i.email !== 'none' && i.date >= cutoff);
  if (!due.length) { console.log('Newsletter: nothing to email.'); return; }
  if (!TOKEN && !DRY) { warn('NEWSLETTER_TOKEN is not set, so nothing was emailed.'); return; }

  for (const issue of due) {
    const label = `"${issue.title}" (${issue.slug})`;
    if (issue.email === 'all' && !issue.publish) { warn(`${label} is set to email everyone but not to show on the website. Turn on "Show on the website" and publish again.`); continue; }
    if (issue.email === 'all' && !address) { warn(`${label} was not emailed: add your mailing address on the admin page (Site text, "Newsletter mailing address") first. US law requires one in marketing email.`); continue; }

    const webUrl = issue.publish ? ORIGIN + newsletter.pagePath(issue.slug) : null;
    const opts = { origin: ORIGIN, address, webUrl };
    const payload = {
      slug: issue.slug,
      mode: issue.email,
      subject: issue.title,
      html: newsletter.emailHtml(issue, opts),
      text: newsletter.emailText(issue, opts),
      url: webUrl,
      // A new test copy only when the issue itself changed.
      hash: crypto.createHash('sha1').update(JSON.stringify([issue.title, issue.date, issue.summary, issue.body, address])).digest('hex').slice(0, 12)
    };
    if (DRY) { console.log(`Newsletter (dry run): would send ${label} as "${issue.email}", ${payload.html.length} bytes of HTML.`); continue; }

    try {
      if (issue.email === 'test') { await sendTest(issue, payload, label); continue; }
      if (!(await waitUntilLive(webUrl, issue.title))) { warn(`${label}: its page isn't live yet, so it wasn't emailed. The next run tries again.`); continue; }
      await sendAll(issue, payload, label);
    } catch (e) {
      warn(`${label}: ${e.message}. The next run tries again.`);
    }
  }
})().catch((e) => { warn(`stopped: ${e.message}`); });
