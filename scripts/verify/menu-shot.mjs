import { chromium } from '@playwright/test';
const BASE='http://localhost:3000';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox','--disable-gpu'], headless: true });
const seed = await b.newContext();
await seed.request.post(BASE+'/api/auth/login',{headers:{Origin:BASE},data:{phone:'+998901234567',password:'XoltDemo2026!'}});
const state = await seed.storageState(); await seed.close();
for (const [w,name] of [[1440,'desktop'],[360,'mobile']]) {
  const ctx = await b.newContext({ viewport:{width:w,height:900}, storageState: state });
  const p = await ctx.newPage();
  await p.goto(BASE+'/topics/'+(w<500?'?district=namangan-shahri&organization=050eef91-6043-478e-8c22-c0769e9c42cd':''),{waitUntil:'load',timeout:90000});
  await p.waitForSelector('.message-card',{timeout:60000});
  await p.locator('.message-card').first().locator('.bubble-title').click({button:'right'});
  await p.waitForTimeout(300);
  await p.screenshot({ path: `docs/screenshots/topics-menu-${name}.png` });
  await ctx.close();
}
await b.close(); console.log('ok');
