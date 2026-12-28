import { chromium } from '@playwright/test';
const BASE='http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args:['--no-sandbox','--disable-gpu'], headless:true });
const seed = await b.newContext();
await seed.request.post(BASE+'/api/auth/login',{headers:{Origin:BASE},data:{phone:'+998901234567',password:'XoltDemo2026!'}});
const st = await seed.storageState(); await seed.close();
const out={};
for (const w of [1440,360]) {
  const ctx = await b.newContext({viewport:{width:w,height:900},storageState:st});
  const p = await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto(BASE+'/?view=equipment',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(2500);
  out[w] = { rows: await p.locator('.equipment-table tbody tr').count(), wrap: await p.locator('.table-scroll').count(), busy: await p.locator('table[aria-busy]').count(), errors: errs.length };
  await ctx.close();
}
console.log(JSON.stringify(out)); await b.close();
