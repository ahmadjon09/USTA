// Kichik nishonlarni ro‘yxatlaydi: ROUTE va W muhit o‘zgaruvchilari bilan.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const route = process.env.ROUTE || '/?view=equipment';
const width = Number(process.env.W || 360);
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const s = await b.newContext(); await s.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const c = await b.newContext({ viewport: { width, height: 900 }, storageState: await s.storageState() });
const p = await c.newPage(); await p.goto(BASE + route, { waitUntil: 'load', timeout: 90000 }); await p.waitForTimeout(2000);
console.log(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('button, a[href]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && (r.width < 44 || r.height < 44); }).map((el) => ({ cls: String(el.className).slice(0, 50), w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height), t: el.textContent.trim().slice(0, 24) })))));
await b.close();
