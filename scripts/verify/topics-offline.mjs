// Topics ofllayn va o‘rnatish holatlari (1440 va 360): keshli ma’lumot banneri, kesh yo‘q bo‘lsa launch xabari, o‘rnatish maslahati.
import { chromium } from '@playwright/test';
const BASE='http://localhost:3000';
const b=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox','--disable-gpu'],headless:true});
const seed=await b.newContext(); await seed.request.post(BASE+'/api/auth/login',{headers:{Origin:BASE},data:{phone:'+998901234567',password:'XoltDemo2026!'}});
const st=await seed.storageState(); await seed.close();
const out={};
for (const w of [1440, 360]) {
  const r={};
  // A) yuklangan, keyin ofllayn
  let ctx=await b.newContext({viewport:{width:w,height:900},storageState:st}); let p=await ctx.newPage();
  await p.goto(BASE+'/topics/',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(2500);
  await ctx.setOffline(true); await p.waitForTimeout(1200);
  r.cacheBanner = await p.locator('.cache-banner').count();
  r.cacheBannerText = (await p.locator('.cache-banner').textContent().catch(()=>'')).trim().slice(0,40);
  // o‘rnatish
  const install=p.locator('button[aria-label*="rnatish"]').first();
  r.installBtn = await install.count();
  if (r.installBtn) { await install.click({timeout:4000}).catch(()=>{}); await p.waitForTimeout(600); r.installHint = await p.locator('[role="status"], [role="alert"], .notice, .toast').filter({hasText:/.+/}).count(); }
  await ctx.close();
  // B) avval onlayn (SW o‘rnatiladi), keyin yangi sahifa ofllaynda
  ctx=await b.newContext({viewport:{width:w,height:900},storageState:st}); p=await ctx.newPage();
  await p.goto(BASE+'/topics/',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(3000);
  await p.close();
  await ctx.setOffline(true);
  p=await ctx.newPage();
  await p.goto(BASE+'/topics/',{waitUntil:'domcontentloaded',timeout:30000}).catch(()=>{});
  await p.waitForTimeout(2500);
  r.coldOfflineUrl = p.url().replace(BASE,'');
  r.coldOfflineBanner = await p.locator('.cache-banner').count();
  r.coldOfflineLaunch = await p.locator('.launch-card').count();
  r.coldOfflineRetry = await p.locator('.launch-card button, .overview-error button').count();
  r.coldUndersized = await p.locator('.launch-card button, .launch-card a, .overview-error button').evaluateAll(els=>els.filter(e=>{const q=e.getBoundingClientRect();return q.width>0&&(q.width<44||q.height<44);}).map(e=>{const q=e.getBoundingClientRect();return e.className.toString().slice(0,24)+'|'+e.textContent.trim().slice(0,16)+'|'+Math.round(q.width)+'x'+Math.round(q.height);}));
  r.coldOfflineBody = (await p.evaluate(()=>document.body.innerText)).trim().slice(0,60);
  await ctx.close();
  out[w]=r;
}
console.log(JSON.stringify(out)); await b.close();
