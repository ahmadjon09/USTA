// Topics telefon (360 px): tuman URL bilan ochiladi; tashkilot va qurilma ko‘rinishi; qurilma paneli ochiladimi.
import { chromium } from '@playwright/test';
const BASE='http://localhost:3000';
const b=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox','--disable-gpu'],headless:true});
const seed=await b.newContext(); await seed.request.post(BASE+'/api/auth/login',{headers:{Origin:BASE},data:{phone:'+998901234567',password:'XoltDemo2026!'}});
const st=await seed.storageState(); await seed.close();
const c=await b.newContext({viewport:{width:360,height:740},storageState:st}); const p=await c.newPage();
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto(BASE+'/topics/?district=namangan-shahri',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(2500);
const vis = async (sel) => p.locator(sel).evaluateAll((els)=>els.filter(e=>{const r=e.getBoundingClientRect();const cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&r.right>0&&r.left<innerWidth;}).length);
const r={ url: p.url().replace(BASE,''), topicRowsVisible: await vis('.topic-row'), bubbleVisible: await vis('.bubble-action'), orgRowsVisible: await vis('.org-row, .organization-row, [class*=org] button') };
r.buttonsVisible = await p.evaluate(()=>[...document.querySelectorAll('button')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.left<innerWidth&&r.right>0;}).slice(0,10).map(e=>(e.className.toString().slice(0,24)+'|'+e.textContent.trim().slice(0,20))));
  await p.locator('.topic-row.organization-row, .organization-row').filter({ visible: true }).first().click({ timeout: 8000 }).catch((e) => { r.orgClickErr = e.message.slice(0, 120); });
await p.waitForTimeout(1200);
r.urlAfterOrg = p.url().replace(BASE, '');
r.bubbleAfterOrg = await vis('.bubble-action');
if (r.bubbleAfterOrg) {
  await p.locator('.bubble-action').filter({ visible: true }).first().click({ timeout: 8000 }).catch((e) => { r.bubbleClickErr = e.message.slice(0, 120); });
  await p.waitForTimeout(1200);
  r.urlAfterDevice = p.url().replace(BASE, '');
  r.panelOpen = await p.locator('[aria-labelledby="device-title"]').count();
  const panel = p.locator('[aria-labelledby="device-title"]');
  r.formFields = await panel.locator('select, textarea, input').count();
  r.undersizedInPanel = await panel.locator('button, a[href]').evaluateAll((els) => els.filter((el) => { const q = el.getBoundingClientRect(); return q.width > 0 && (q.width < 44 || q.height < 44); }).map((el) => { const q = el.getBoundingClientRect(); return `${el.tagName}.${String(el.className).slice(0, 24)}|${el.textContent.trim().slice(0, 18)}|${Math.round(q.width)}x${Math.round(q.height)}`; }));
  await panel.locator('button[aria-label]').first().click({ timeout: 5000 }).catch((e) => { r.closeErr = e.message.slice(0, 100); });
  await p.waitForTimeout(800);
  r.closedByButton = (await panel.count()) === 0;
  r.urlAfterClose = p.url().replace(BASE, '');
}
r.errors = errs.length;
console.log(JSON.stringify(r));
await b.close();
