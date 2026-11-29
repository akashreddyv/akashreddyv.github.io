#!/usr/bin/env node
/* ============================================================
   Pictures added to newsletter issues on the admin page (images/newsletter/) come straight off
   a phone. In place, under the same name (so the issue's links keep working): turn them upright,
   shrink to at most 1400px wide and save afresh, which drops all camera data, including GPS.
   A picture already that small with no camera data is left alone. Needs sharp (GitHub Actions
   installs it, see .github/workflows/build.yml); without it this only warns.
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = path.resolve(__dirname, '..', 'images/newsletter');
const MAX = 1400;

(async () => {
  if (!fs.existsSync(DIR)) return;
  const files = fs.readdirSync(DIR).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  if (!files.length) return;
  let sharp;
  try { sharp = require('sharp'); } catch (e) { console.warn('process-newsletter-images: sharp is not installed; pictures left as they are'); return; }

  for (const f of files) {
    const file = path.join(DIR, f);
    const meta = await sharp(file).metadata();
    if (meta.width <= MAX && !meta.exif && !meta.icc && !(meta.orientation > 1)) continue;
    let img = sharp(file).rotate().resize({ width: MAX, withoutEnlargement: true });
    const ext = path.extname(f).toLowerCase();
    img = ext === '.png' ? img.png({ compressionLevel: 9 }) : ext === '.webp' ? img.webp({ quality: 82 }) : img.jpeg({ quality: 82, mozjpeg: true });
    const out = await img.toBuffer();
    fs.writeFileSync(file, out);
    console.log(`newsletter picture ${f}: ${meta.width}x${meta.height} -> ${Math.min(meta.width, MAX)} wide, camera data removed`);
  }
  for (const f of fs.readdirSync(DIR).filter((n) => /\.(heic|heif)$/i.test(n))) {
    console.warn(`process-newsletter-images: ${f} is a HEIC photo, which browsers and email apps can't show. Upload it as a JPEG instead.`);
  }
})().catch((e) => { console.error('process-newsletter-images: ' + e.message); process.exit(1); });
