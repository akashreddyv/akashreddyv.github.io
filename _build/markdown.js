/* ============================================================
   A small Markdown-to-HTML converter for newsletter issues (what the admin page's
   Markdown editor writes). No dependencies. Raw HTML in the text is escaped, never passed
   through, and links only keep http(s), mailto, tel, site paths and #anchors.

     toHtml(markdown, { origin })   origin (optional): turn site paths into full addresses,
                                    for email, where /images/x.jpg means nothing
     toText(markdown)               a plain-text version (email's text part, page summaries)

   Covers: headings (# and ## become <h2>, ### <h3>, #### <h4>), paragraphs, line breaks
   (two spaces or a backslash at the end of a line), - * + and 1. lists, > quotes, ---
   rules, ``` code blocks, **bold**, *italic*, ~~strike~~, `code`, [links](url),
   ![images](url) and <https://autolinks>.
   ============================================================ */
'use strict';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function safeUrl(url, origin) {
  const u = String(url).trim().replace(/^<|>$/g, '');
  if (/^(https?:|mailto:|tel:)/i.test(u)) return u;
  if (u.startsWith('/') && !u.startsWith('//')) return (origin || '') + u;
  if (u.startsWith('#')) return u;
  return '#';
}

// Inline Markdown in one block of text. Backslash escapes and code spans are set aside first,
// so nothing inside them is read as formatting.
function inline(text, origin) {
  const held = [];
  const hold = (html) => `\u0000${held.push(html) - 1}\u0000`;
  let s = String(text)
    .replace(/\\([\\`*_{}\[\]()#+\-.!~>|])/g, (m, c) => hold(esc(c)))
    .replace(/`([^`]+)`/g, (m, c) => hold(`<code>${esc(c)}</code>`));
  // Images, then links (a link's text may itself be an image).
  s = s.replace(/!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/g, (m, alt, url, title) =>
    hold(`<img src="${esc(safeUrl(url, origin))}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ''}>`));
  s = s.replace(/\[([^\]]+)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/g, (m, label, url, title) =>
    hold(`<a href="${esc(safeUrl(url, origin))}"${title ? ` title="${esc(title)}"` : ''}>`) + label + hold('</a>'));
  s = s.replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/g, (m, url) => hold(`<a href="${esc(safeUrl(url, origin))}">${esc(url.replace(/^mailto:/, ''))}</a>`));
  s = esc(s)
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
    .replace(/(^|[^\w*])\*(?=\S)([\s\S]*?\S)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
    .replace(/(?: {2,}|\\)\n/g, '<br>\n');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => held[Number(i)]);
}

function toHtml(markdown, { origin } = {}) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isBlank = (l) => !l || !l.trim();
  const listItem = (l) => l.match(/^ {0,3}(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/);
  const startsBlock = (l) => /^ {0,3}(#{1,6}\s|>|```|(?:[-*_]\s*){3,}$)/.test(l) || listItem(l);

  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }

    let m;
    if ((m = line.match(/^ {0,3}```\s*(\S*)\s*$/))) {                  // code block
      const code = [];
      i++;
      while (i < lines.length && !/^ {0,3}```\s*$/.test(lines[i])) code.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if ((m = line.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) {          // heading
      const level = Math.min(4, Math.max(2, m[1].length === 1 ? 2 : m[1].length));
      out.push(`<h${level}>${inline(m[2], origin)}</h${level}>`);
      i++;
      continue;
    }
    if (/^ {0,3}(?:[-*_]\s*){3,}$/.test(line)) { out.push('<hr>'); i++; continue; }   // rule
    if (/^ {0,3}>/.test(line)) {                                         // quote
      const quoted = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) quoted.push(lines[i++].replace(/^ {0,3}> ?/, ''));
      out.push(`<blockquote>\n${toHtml(quoted.join('\n'), { origin })}\n</blockquote>`);
      continue;
    }
    if ((m = listItem(line))) {                                          // list
      const ordered = !m[1];
      const items = [];
      while (i < lines.length) {
        const item = listItem(lines[i]);
        if (item && !item[1] === ordered) { items.push(item[3]); i++; continue; }
        // A line indented under an item continues it (nested lists are flattened into it).
        if (!isBlank(lines[i]) && /^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1] += '\n' + lines[i].trim(); i++; continue; }
        if (isBlank(lines[i]) && i + 1 < lines.length) {
          const next = listItem(lines[i + 1]);
          if (next && !next[1] === ordered) { i++; continue; }
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>\n${items.map((t) => `<li>${inline(t, origin)}</li>`).join('\n')}\n</${tag}>`);
      continue;
    }
    const para = [];                                                     // paragraph
    while (i < lines.length && !isBlank(lines[i]) && !(para.length && startsBlock(lines[i]))) para.push(lines[i++]);
    const text = para.join('\n');
    // A paragraph that is only an image becomes a figure (full width on the page and in email).
    const img = text.match(/^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)$/);
    out.push(img ? `<figure>${inline(text, origin)}</figure>` : `<p>${inline(text, origin)}</p>`);
  }
  return out.join('\n');
}

// Plain text: keep the words, links as "text (url)", drop the formatting marks.
function toText(markdown, { origin } = {}) {
  return String(markdown || '').replace(/\r\n?/g, '\n')
    .replace(/^ {0,3}```[^\n]*\n([\s\S]*?)\n {0,3}```\s*$/gm, '$1')
    .replace(/!\[([^\]]*)\]\(\s*([^\s)]+)[^)]*\)/g, (m, alt) => (alt ? `[${alt}]` : ''))
    .replace(/\[([^\]]+)\]\(\s*([^\s)]+)[^)]*\)/g, (m, label, url) => `${label} (${safeUrl(url, origin)})`)
    .replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/g, '$1')
    .replace(/^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/gm, (m, t) => t.toUpperCase())
    .replace(/^ {0,3}>\s?/gm, '')
    .replace(/^ {0,3}(?:[-*_]\s*){3,}$/gm, '----')
    .replace(/^ {0,3}[-*+]\s+/gm, '• ')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([\s\S]*?\S)\*(?!\*)/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1$2')
    .replace(/~~([\s\S]*?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(?: {2,}|\\)\n/g, '\n')
    .replace(/\\([\\`*_{}\[\]()#+\-.!~>|])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { toHtml, toText, safeUrl };
