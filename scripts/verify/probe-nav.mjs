import { chromium } from '@playwright/test';
const BASE = 'http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox','--disable-gpu'], headless: true });
const s = await b.newContext(); await s.request.post(BASE+'/api/auth/login',{headers:{Origin:BASE},data:{phone:'+998901234567',password:'XoltDemo2026!'}});
const c = await b.newContext({viewport:{width:360,height:900},storageState: await s.storageState()});
const p = await c.newPage(); await p.goto(BASE+'/?view=equipment',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(2000);
console.log(JSON.stringify(await p.evaluate(() => { const t = document.querySelector('.mobile-tabbar'); if (!t) return 'none'; const cs = getComputedStyle(t); const r = t.getBoundingClientRect(); return { display: cs.display, top: r.top, h: r.height, w: r.width, vis: cs.visibility, items: t.querySelectorAll('a,button').length, itemH: [...t.querySelectorAll('a,button')].slice(0,3).map(e=>Math.round(e.getBoundingClientRect().height)) }; })));
await b.close();
