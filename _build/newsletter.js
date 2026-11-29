/* ============================================================
   The newsletter: issues written on the admin page (reachakash.com/admin, "Newsletter"),
   saved one per file as _build/data/newsletter/<slug>.json:
     { title, date (YYYY-MM-DD), summary, body (Markdown), publish (true/false),
       email ("none" | "test" | "all") }
   - build.js turns the published ones into /newsletter (the archive, with a sign-up form)
     and /newsletter/<slug> (one page per issue), plus a section in llms.txt.
   - newsletter-send.js (GitHub Actions) emails them: "test" sends a copy to Akash,
     "all" sends to every subscriber, once. emailHtml()/emailText() below make the email.
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const md = require('./markdown.js');

const DIR = '_build/data/newsletter';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const human = (d) => { const [y, m, day] = d.split('-').map(Number); return `${MONTHS[m - 1]} ${day}, ${y}`; };
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…');

// Every issue file, checked. Returns { all, published } with published newest first.
function load(root) {
  const dir = path.join(root, DIR);
  const all = [];
  const errors = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const slug = f.replace(/\.json$/, '');
      const where = `${DIR}/${f}`;
      let d;
      try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { errors.push(`${where}: not valid JSON (${e.message})`); continue; }
      if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) errors.push(`${where}: the file name must be lowercase letters, numbers and hyphens`);
      for (const k of ['title', 'date', 'body']) if (typeof d[k] !== 'string' || !d[k].trim()) errors.push(`${where}: ${k} is missing`);
      const date = String(d.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push(`${where}: date must look like 2026-11-29`);
      const email = d.email || 'none';
      if (!['none', 'test', 'all'].includes(email)) errors.push(`${where}: email must be none, test or all`);
      all.push({
        slug, file: where, title: String(d.title || '').trim(), date, summary: String(d.summary || '').trim(),
        body: String(d.body || ''), publish: d.publish !== false, email
      });
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  const published = all.filter((i) => i.publish).sort((a, b) => (a.date === b.date ? (a.slug < b.slug ? 1 : -1) : a.date < b.date ? 1 : -1));
  return { all, published };
}

const pagePath = (slug) => '/newsletter/' + slug;
const describe = (issue) => clip(issue.summary || md.toText(issue.body).replace(/\s+/g, ' '), 155);

// The sign-up form on the newsletter pages (js/newsletter.js handles it, like the pop-up card's).
function signupForm(source, heading) {
  return [
    '  <section class="nl-signup" aria-labelledby="nl-signup-title">',
    `    <h2 class="nl-signup-title" id="nl-signup-title">${heading}</h2>`,
    '    <p class="nl-signup-text">Now and then: what I\'m building, AI tips you can use, and new referral offers. No spam, and you can unsubscribe any time.</p>',
    `    <form class="nl-form nl-inline" data-newsletter-form data-source="${source}" novalidate>`,
    '      <div class="nl-trap" aria-hidden="true"><label>Website (leave this empty)<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>',
    `      <label class="visually-hidden" for="nl-email-${source}">Your email</label>`,
    `      <input type="email" id="nl-email-${source}" name="email" maxlength="254" autocomplete="email" placeholder="you@example.com" required>`,
    '      <button type="submit" class="btn btn-primary nl-submit">Subscribe</button>',
    '    </form>',
    '    <p class="nl-status" role="status" aria-live="polite"></p>',
    '  </section>'
  ].join('\n');
}

function crumbs(origin, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [['Home', '/'], ...items].map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: origin + p }))
  };
}
const AUTHOR = (origin) => ({ '@type': 'Person', '@id': origin + '/#person', name: 'Akash Reddy', url: origin });
const PUBLISHER = (origin) => ({ '@type': 'Organization', '@id': origin + '/#brand', name: 'Reach Akash', url: origin });

// The archive page and one page per published issue, as build.js routes.
function pages(loaded, origin) {
  const issues = loaded.published;
  const sources = ['_build/template.html', '_build/newsletter.js', DIR + '/*.json'];
  const list = issues.length
    ? [
        '    <ol class="nl-issues">',
        ...issues.map((i) => [
          '      <li>',
          `        <a href="${pagePath(i.slug)}">`,
          `          <time datetime="${i.date}">${human(i.date)}</time>`,
          `          <span class="nl-issue-title">${esc(i.title)}</span>`,
          i.summary ? `          <span class="nl-issue-summary">${esc(i.summary)}</span>` : null,
          '        </a>',
          '      </li>'
        ].filter(Boolean).join('\n')),
        '    </ol>'
      ].join('\n')
    : '    <p class="nl-empty">The first issue is on its way. Subscribe above and it lands in your inbox.</p>';

  const archive = {
    slug: 'newsletter', path: '/newsletter', out: 'newsletter.html', source: null, sources,
    // Until the first issue is out the page is only a sign-up form: keep it out of search results.
    draft: issues.length === 0,
    title: 'Reach Akash Newsletter | Akash Reddy',
    description: 'The Reach Akash newsletter from Akash Reddy: what he is building, AI tips you can use and new referral offers. Read past issues or subscribe.',
    ogType: 'website',
    ogTitle: 'The Reach Akash newsletter',
    ogDesc: 'What Akash Reddy is building, AI tips you can use and new referral offers. Read past issues or subscribe.',
    content: [
      '<div class="page-inner newsletter-page">',
      '',
      '  <div class="page-header">',
      '    <p class="page-eyebrow">Newsletter</p>',
      '    <h1 class="page-title">The Reach Akash <em>newsletter</em></h1>',
      '    <p class="page-subtitle">Every issue lands in your inbox and on this page.</p>',
      '  </div>',
      '',
      signupForm('page', 'Subscribe'),
      '',
      '  <section class="nl-archive" aria-labelledby="nl-archive-title">',
      '    <h2 class="skills-heading" id="nl-archive-title">Past issues</h2>',
      list,
      '  </section>',
      '',
      '</div>'
    ].join('\n'),
    jsonld: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        '@id': origin + '/newsletter#webpage',
        name: 'The Reach Akash newsletter',
        author: AUTHOR(origin),
        ...(issues.length ? {
          mainEntity: {
            '@type': 'ItemList',
            itemListElement: issues.map((i, n) => ({ '@type': 'ListItem', position: n + 1, url: origin + pagePath(i.slug), name: i.title }))
          }
        } : {})
      },
      crumbs(origin, [['Newsletter', '/newsletter']])
    ],
    sitemap: { changefreq: 'weekly', priority: '0.6' },
    llmsName: 'Newsletter',
    llms: 'The Reach Akash newsletter: past issues and a sign-up form.'
  };

  const issuePages = issues.map((i) => {
    const p = pagePath(i.slug);
    const title = [`${i.title} | Reach Akash Newsletter`, `${i.title} | Reach Akash`, i.title].find((t) => t.length <= 60) || clip(i.title, 60);
    return {
      slug: 'newsletter-issue', path: p, out: `newsletter/${i.slug}.html`, source: null, sources,
      title, description: describe(i),
      ogType: 'article', ogTitle: i.title, ogDesc: describe(i),
      content: [
        '<div class="page-inner newsletter-page">',
        '',
        '  <div class="page-header">',
        '    <p class="page-eyebrow"><a href="/newsletter">Newsletter</a></p>',
        `    <h1 class="page-title nl-issue-heading">${esc(i.title)}</h1>`,
        `    <p class="page-subtitle"><time datetime="${i.date}">${human(i.date)}</time>${i.summary ? ` &middot; ${esc(i.summary)}` : ''}</p>`,
        '  </div>',
        '',
        '  <article class="legal nl-article">',
        md.toHtml(i.body),
        '  </article>',
        '',
        signupForm('issue', 'Get the next one in your inbox'),
        '',
        '  <p class="nl-back"><a href="/newsletter">All issues</a></p>',
        '',
        '</div>'
      ].join('\n'),
      jsonld: [
        {
          '@context': 'https://schema.org',
          '@type': 'Article',
          '@id': origin + p + '#article',
          headline: clip(i.title, 110),
          description: describe(i),
          datePublished: i.date,
          author: AUTHOR(origin),
          publisher: PUBLISHER(origin),
          isPartOf: { '@type': 'CollectionPage', '@id': origin + '/newsletter#webpage', name: 'The Reach Akash newsletter', url: origin + '/newsletter' },
          inLanguage: 'en'
        },
        crumbs(origin, [['Newsletter', '/newsletter'], [clip(i.title, 60), p]])
      ],
      sitemap: { changefreq: 'yearly', priority: '0.5' },
      llms: null
    };
  });

  return [archive, ...issuePages];
}

// llms.txt lines for the published issues.
function llmsLines(loaded, origin) {
  return loaded.published.map((i) => `[${i.title}](${origin + pagePath(i.slug)}) (${i.date})${i.summary ? `: ${i.summary}` : ''}`);
}

// ── Email ────────────────────────────────────────────────────────
// Inline styles only: email apps ignore style sheets. {{unsubscribe_url}} is filled in per person
// by the contact Worker when it sends.
const FONT = "Arial, Helvetica, sans-serif";
const STYLE = {
  p: 'margin:0 0 16px;font-size:16px;line-height:1.6;color:#222;',
  h2: 'margin:28px 0 12px;font-size:21px;line-height:1.3;color:#111;',
  h3: 'margin:24px 0 10px;font-size:18px;line-height:1.3;color:#111;',
  h4: 'margin:20px 0 8px;font-size:16px;line-height:1.3;color:#111;',
  ul: 'margin:0 0 16px;padding-left:22px;',
  ol: 'margin:0 0 16px;padding-left:22px;',
  li: 'margin:0 0 6px;font-size:16px;line-height:1.6;color:#222;',
  blockquote: 'margin:0 0 16px;padding:2px 0 2px 16px;border-left:3px solid #FF0000;color:#444;',
  figure: 'margin:0 0 16px;',
  img: 'display:block;max-width:100%;height:auto;border:0;border-radius:6px;',
  a: 'color:#c00000;text-decoration:underline;',
  code: 'font-family:Consolas,Menlo,monospace;font-size:14px;background:#f2f2f2;padding:1px 4px;border-radius:3px;',
  pre: 'margin:0 0 16px;padding:12px;background:#f2f2f2;border-radius:6px;overflow:auto;font-size:14px;',
  hr: 'border:0;border-top:1px solid #e5e5e5;margin:24px 0;'
};
function styled(html) {
  return html.replace(/<(p|h2|h3|h4|ul|ol|li|blockquote|figure|img|a|code|pre|hr)(?=[\s>])/g, (m, tag) => `<${tag} style="${STYLE[tag]}"`);
}

function emailHtml(issue, { origin, address, webUrl }) {
  const body = styled(md.toHtml(issue.body, { origin }));
  return [
    '<!DOCTYPE html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(issue.title)}</title></head>`,
    '<body style="margin:0;padding:0;background:#f4f4f4;">',
    issue.summary ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(issue.summary)}</div>` : '',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:24px 12px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border-radius:10px;">',
    `<tr><td style="padding:28px 32px 4px;font-family:${FONT};">`,
    `<p style="margin:0 0 22px;font-size:20px;font-weight:bold;color:#111;"><a href="${origin}/" style="color:#111;text-decoration:none;">reach<span style="color:#FF0000;">Akash</span></a></p>`,
    `<p style="margin:0 0 6px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#888;">Newsletter &middot; ${human(issue.date)}</p>`,
    `<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:#111;">${esc(issue.title)}</h1>`,
    body,
    webUrl ? `<p style="${STYLE.p}"><a href="${webUrl}" style="${STYLE.a}">Read it on the web</a></p>` : '',
    '</td></tr>',
    '</table>',
    `<p style="max-width:600px;margin:16px auto 0;font-family:${FONT};font-size:12px;line-height:1.6;color:#777;text-align:center;">`,
    `You're getting this because you subscribed at <a href="${origin}/" style="color:#777;">reachakash.com</a>. `,
    '<a href="{{unsubscribe_url}}" style="color:#777;">Unsubscribe</a><br>',
    `Reach Akash${address ? ' &middot; ' + esc(address) : ''}`,
    '</p>',
    '</td></tr></table>',
    '</body></html>'
  ].filter(Boolean).join('\n');
}

function emailText(issue, { origin, address, webUrl }) {
  return [
    `${issue.title}`,
    `Reach Akash newsletter · ${human(issue.date)}`,
    '',
    md.toText(issue.body, { origin }),
    '',
    webUrl ? `Read it on the web: ${webUrl}` : null,
    '',
    '--',
    "You're getting this because you subscribed at reachakash.com.",
    'Unsubscribe: {{unsubscribe_url}}',
    `Reach Akash${address ? ' · ' + address : ''}`
  ].filter((l) => l !== null).join('\n');
}

module.exports = { DIR, load, pages, llmsLines, pagePath, emailHtml, emailText, human };
