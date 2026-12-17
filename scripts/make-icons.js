// Usage: node scripts/make-icons.js [source-image]
// Renders PWA icons from public/img/assistant.png (or the given file / assistant-mark.svg).
// Requires playwright (already installed globally in the build container).
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

(async () => {
  const root = path.join(__dirname, '..');
  const img = path.join(root, 'public/img');
  const placeholder = path.join(__dirname, 'assistant-mark.svg');
  const src = process.argv[2] || (fs.existsSync(path.join(img, 'assistant.png')) ? path.join(img, 'assistant.png') : placeholder);
  const mime = src.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
  const dataUrl = `data:${mime};base64,${fs.readFileSync(src).toString('base64')}`;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  async function render(size, pad, bg, out) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0;background:${bg};display:grid;place-items:center;width:${size}px;height:${size}px">
      <img src="${dataUrl}" style="width:${size - pad * 2}px;height:${size - pad * 2}px;object-fit:contain"></body>`);
    await page.waitForFunction(() => document.images[0].complete);
    await page.screenshot({ path: out, omitBackground: bg === 'transparent' });
  }
  if (!fs.existsSync(path.join(img, 'assistant.png')) || process.argv[2]) await render(600, 0, 'transparent', path.join(img, 'assistant.png'));
  await render(192, 20, '#ffffff', path.join(img, 'icon-192.png'));
  await render(512, 56, '#ffffff', path.join(img, 'icon-512.png'));
  await render(512, 110, '#ffffff', path.join(img, 'icon-maskable.png'));
  await render(180, 18, '#ffffff', path.join(img, 'apple-touch-icon.png'));
  await browser.close();
  console.log('icons done');
})();
