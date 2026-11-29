#!/usr/bin/env node
/* ============================================================
   Email newsletter issues (GitHub Actions, after the site is built and published).

   For each issue in _build/data/newsletter/ from the last 30 days whose "Email it" is:
     test  a copy to Akash's Gmail (the contact Worker sends it once per version of the issue)
     all   every subscriber, once: waits until the issue's page is live (its "read it on the
           web" link), then asks the Worker to send. Needs "Show on the website" on, and the
           mailing address (admin page, Site text) that US law requires in marketing email.
   The Worker (api.reachakash.com/newsletter/send) keeps track of who already has an issue,
   so running this again never sends anyone a second copy.

     NEWSLETTER_TOKEN=... node _build/newsletter-send.js
     node _build/newsletter-send.js --dry-run     show what would be sent, send nothing

   Never fails the build: problems are printed as GitHub warnings.
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const newsletter = require('./newsletter.js');

const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'https://reachakash.com';
const ENDPOINT = 'https://api.reachakash.com/newsletter/send';
const DRY = process.argv.includes('--dry-run');
const TOKEN = process.env.NEWSLETTER_TOKEN || '';
const WINDOW_DAYS = 30;

const warn = (msg) => console.log(`::warning title=Newsletter::${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

    if (issue.email === 'all' && !(await waitUntilLive(webUrl, issue.title))) {
      warn(`${label}: its page isn't live yet, so it wasn't emailed. The next run tries again.`);
      continue;
    }
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (data.status === 'sent') console.log(`Newsletter: ${label} ${issue.email === 'test' ? 'test copy sent to Akash' : `sent to ${data.count} subscriber(s)`}.`);
      else if (data.status === 'already') console.log(`Newsletter: ${label} already ${issue.email === 'test' ? 'had a test copy for this version' : 'went out'}; nothing sent.`);
      else if (data.status === 'not-configured') warn(`${label} was not emailed: the email service (Resend) isn't connected yet. ${data.pending} subscriber(s) waiting.`);
      else if (data.status === 'partial') warn(`${label} reached ${data.sent} subscriber(s); ${data.pending} still to go (${data.error}). The next run carries on.`);
      else warn(`${label}: the Worker answered ${res.status} ${data.error || ''}`.trim());
    } catch (e) {
      warn(`${label}: couldn't reach the Worker (${e.message}). The next run tries again.`);
    }
  }
})().catch((e) => { warn(`stopped: ${e.message}`); });
