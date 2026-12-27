// Ekran suratlari: 360/768/1440 px, yorug‘ va qorong‘i. Konsol xatolari va gorizontal siljish tekshiriladi.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = 'http://localhost:3000';
const OUT = 'docs/screenshots';
mkdirSync(OUT, { recursive: true });
const PAGES = (process.env.PAGES ?? '/|overview,/?view=equipment|equipment,/?view=organizations|organizations,/?view=team|team,/?view=reports|reports,/?view=settings|settings,/crm|crm,/login|login').split(',');
const WIDTHS = [360, 768, 1440];
const THEMES = ['light', 'dark'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
const login = await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = login.ok() ? await seed.storageState() : undefined;
await seed.close();
const report = [];
for (const entry of PAGES) {
  const [route, name] = entry.split('|');
  for (const width of WIDTHS) for (const theme of THEMES) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, storageState: state, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 500 });
    await ctx.addInitScript((t) => { localStorage.setItem('xolt.preferences.v1', JSON.stringify({ theme: t })); }, theme);
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
    page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message.slice(0, 140)));
    await page.goto(BASE + route, { waitUntil: 'load', timeout: 90000 }).catch((e) => errors.push('GOTO ' + e.message.slice(0, 100)));
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const file = `${OUT}/${name}-${width}-${theme}.png`;
    await page.screenshot({ path: file, fullPage: false });
    report.push({ page: name, width, theme, horizontalOverflowPx: overflow, consoleErrors: errors.length, firstError: errors[0] ?? null });
    await ctx.close();
  }
}
await browser.close();
writeFileSync('docs/screenshots/results.json', JSON.stringify(report, null, 2));
for (const r of report) console.log(`${r.page.padEnd(14)} ${String(r.width).padEnd(5)} ${r.theme.padEnd(6)} overflow=${r.horizontalOverflowPx} errors=${r.consoleErrors} ${r.firstError ?? ''}`);
