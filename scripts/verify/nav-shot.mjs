import { chromium } from '@playwright/test';
const BASE='http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args:['--no-sandbox','--disable-gpu'], headless:true });
const s = await b.newContext(); await s.request.post(BASE+'/api/auth/login',{headers:{Origin:BASE},data:{phone:'+998901234567',password:'XoltDemo2026!'}});
const c = await b.newContext({viewport:{width:1440,height:900},storageState: await s.storageState()});
const p = await c.newPage(); await p.goto(BASE+'/?view=equipment',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(2500);
await p.screenshot({path:'docs/screenshots/nav-1440.png'}); await b.close(); console.log('ok');
