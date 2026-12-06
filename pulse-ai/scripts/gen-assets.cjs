// Gera ícones PNG e telas de abertura do iOS a partir do SVG. Uso: node scripts_gen_assets.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const svg = fs.readFileSync('public/icons/icon.svg', 'utf8');
const mark = svg.replace('<rect width="512" height="512" fill="#070808"/>', '');
const SPLASH = [
  [1290, 2796], [1179, 2556], [1284, 2778], [1170, 2532], [1125, 2436], [1242, 2688], [828, 1792], [750, 1334], [1320, 2868], [1206, 2622],
];
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const shot = async (w, h, html, out) => {
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(`<html><body style="margin:0;background:#070808">${html}</body></html>`);
    await p.screenshot({ path: out });
  };
  for (const s of [192, 512, 180]) await shot(s, s, svg.replace('<svg ', `<svg width="${s}" height="${s}" `), `public/icons/${s === 180 ? 'apple-touch-icon' : 'icon-' + s}.png`);
  await shot(512, 512, `<div style="width:512px;height:512px;display:grid;place-items:center">${mark.replace('<svg ', '<svg width="360" height="360" ')}</div>`, 'public/icons/icon-maskable-512.png');
  for (const [w, h] of SPLASH) {
    const s = Math.round(w * 0.28);
    await shot(w, h, `<div style="width:${w}px;height:${h}px;display:grid;place-items:center">${mark.replace('<svg ', `<svg width="${s}" height="${s}" `)}</div>`, `public/splash/splash-${w}x${h}.png`);
  }
  await b.close();
  console.log('ok');
})();
