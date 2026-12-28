// Pastki tab-bar (360 px): ko‘rinadi, pastki chetda, kontent tab-bar ostida qolmaydi; topbar siljishsiz.
import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox', '--disable-gpu'], headless: true });
const seed = await browser.newContext();
await seed.request.post(BASE + '/api/auth/login', { headers: { Origin: BASE }, data: { phone: '+998901234567', password: 'XoltDemo2026!' } });
const state = await seed.storageState(); await seed.close();
const out = {};
for (const view of ['overview', 'equipment', 'organizations', 'settings']) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, storageState: state });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?view=' + view, { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const bar = document.querySelector('.mobile-tabbar');
    if (!bar) return { bar: false };
    const r = bar.getBoundingClientRect(); const cs = getComputedStyle(bar);
    const tabs = [...bar.querySelectorAll('button')];
    const sm = tabs.filter((b) => { const q = b.getBoundingClientRect(); return q.height < 44 || q.width < 44; }).length;
    const lastTable = [...document.querySelectorAll('table, .mobile-equipment-list, .panel, .stats-grid')].pop();
    const lastBottom = lastTable ? lastTable.getBoundingClientRect().bottom + window.scrollY : 0;
    const docH = document.documentElement.scrollHeight;
    const pad = parseFloat(getComputedStyle(document.querySelector('.main-area') || document.body).paddingBottom);
    const topbar = document.querySelector('.topbar');
    return {
      bar: true,
      visible: cs.display !== 'none' && r.height > 0,
      atBottom: Math.round(innerHeight - r.bottom) <= 2,
      heightPx: Math.round(r.height),
      tabs: tabs.length,
      tabsUnder44: sm,
      mainPadBottom: Math.round(pad),
      contentHiddenRisk: pad + 1 < Math.round(r.height),
      topbarOverflow: topbar ? Math.max(0, topbar.scrollWidth - topbar.clientWidth) : -1,
      docH: Math.round(docH), lastBottom: Math.round(lastBottom),
      lastBottomViewport: lastTable ? Math.round(lastTable.getBoundingClientRect().bottom) : null,
      barTopViewport: Math.round(r.top),
      coveredAtBottom: lastTable ? lastTable.getBoundingClientRect().bottom > r.top : null,
    };
  });
  out[view] = { ...m, errors: errors.length };
  await ctx.close();
}
console.log(JSON.stringify(out)); await browser.close();
