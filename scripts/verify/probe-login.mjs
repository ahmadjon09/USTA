import { chromium } from '@playwright/test';
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH, args:['--no-sandbox','--disable-gpu'], headless:true });
const c = await b.newContext({ viewport:{width:360,height:900} });
const p = await c.newPage(); await p.goto('http://localhost:3000/login',{waitUntil:'load',timeout:90000}); await p.waitForTimeout(1500);
console.log(JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('button')].filter((el)=>/\+998/.test(el.textContent)).map((el)=>({cls:String(el.className), parent:String(el.parentElement.className), html: el.outerHTML.slice(0,200)})))));
await b.close();
