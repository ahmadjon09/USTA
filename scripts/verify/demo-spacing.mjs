// Kirish sahifasi demo blokining tashqi masofasi: tugmadan kartagacha va karta–izoh oralig‘i (px).
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const out = {};
for (const w of [360, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(BASE + '/login', { waitUntil: 'load', timeout: 90000 });
  await p.waitForTimeout(1500);
  out[w] = await p.evaluate(() => {
    const r = (e) => e.getBoundingClientRect();
    const card = document.querySelector('.demo-credentials');
    const disc = document.querySelector('.demo-disclaimer');
    const btn = [...document.querySelectorAll('button')].find((b) => /Tizimga kirish/.test(b.textContent));
    return {
      btnToCard: Math.round(r(card).top - r(btn).bottom),
      cardToDisclaimer: Math.round(r(disc).top - r(card).bottom),
      errors: 0,
    };
  });
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
