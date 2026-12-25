// Run with Playwright available on NODE_PATH; use BROWSER_EXECUTABLE for system Chromium.
// A disposable local HTTP fixture serves the actual app, with guest-only API responses.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { chromium } = require('playwright');

test('guest entry /account and auth forms keep the header and documents usable on small screens', { timeout: 90000 }, async t => {
  const root = resolve(__dirname, '../frontend');
  const mime = { '.js':'text/javascript', '.mjs':'text/javascript', '.html':'text/html', '.css':'text/css', '.woff2':'font/woff2', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp' };
  const server = createServer(async (req,res) => {
    const path = new URL(req.url,'http://localhost').pathname;
    if(path.startsWith('/api/')) {
      res.writeHead(401,{'Content-Type':'application/json'});
      return res.end(JSON.stringify({error:'Войдите'}));
    }
    const file = resolve(root, '.' + (/^\/(account|account-login|register)$/.test(path) ? '/player.html' : path));
    if(!file.startsWith(root+sep)){res.writeHead(404);return res.end();}
    try {
      const body = await readFile(file);
      res.writeHead(200,{'Content-Type':mime[extname(file)] || 'application/octet-stream'});
      res.end(body);
    } catch {res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const baseURL='http://127.0.0.1:'+server.address().port;
  const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE || undefined,args:['--no-sandbox']});
  t.after(()=>browser.close());
  for(const [width,height,scale] of [[320,568,1],[360,800,1],[390,844,1],[412,915,1],[320,568,1.5],[1366,768,1]]) {
    await t.test(width+'×'+height+' text '+scale, async()=>{
      const page=await browser.newPage({baseURL,viewport:{width,height},isMobile:width<760,hasTouch:width<760});
      try{
        await page.route(url=>url.origin!==baseURL,route=>route.abort());
        for(const [entry,kind] of [['/account','login'],['/register','register']]){
          await page.goto(entry);
          await page.waitForSelector('[data-form='+kind+']');
          if(entry==='/account')assert.equal(new URL(page.url()).pathname,'/account-login');
          await page.evaluate(()=>document.fonts.ready);
          if(scale!==1)await page.evaluate(scale=>{
            for(const selector of ['.header-inner .brand','#account-nav .button','.footer-documents summary']){
              const element=document.querySelector(selector);
              element.style.fontSize=parseFloat(getComputedStyle(element).fontSize)*scale+'px';
            }
          },scale);
          const nav=page.locator('#account-nav .button');
          assert.equal(await nav.textContent(),'Войти');
          const rect=await nav.evaluate(el=>{
            const range=document.createRange();range.selectNodeContents(el);
            const lines=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
            const r=el.getBoundingClientRect();
            return {lines:lines.length,left:r.left,right:r.right,width:innerWidth,scroll:document.documentElement.scrollWidth};
          });
          assert.equal(rect.lines,1,'Войти must not break');
          assert.ok(rect.left>=0 && rect.right<=rect.width+1,JSON.stringify(rect));
          assert.ok(rect.scroll<=rect.width+1,'No horizontal overflow '+JSON.stringify(rect));
          const docs=page.locator('.footer-documents');
          const links=docs.locator('a');
          assert.equal(await links.count(),4);
          for(const link of await links.all())assert.equal(await link.isVisible(),false);
          const summary=docs.locator('summary');await summary.focus();await page.keyboard.press('Enter');
          assert.equal(await docs.evaluate(el=>el.open),true);
          for(const link of await links.all())assert.equal(await link.isVisible(),true);
          assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(el=>el.getAttribute('href'))),['/player-privacy.html','/player-terms.html','/player-purchase-terms.html','/admin-login']);
          await summary.click();
          assert.equal(await docs.evaluate(el=>el.open),false);
          if(kind==='register'){
            assert.equal(await page.locator('[name=accept_terms]').isVisible(),true);
            assert.equal(await page.locator('[name=accept_personal]').isVisible(),true);
            assert.equal(await page.locator('.registration-consents a[href="/player-terms.html"]').isVisible(),true);
            assert.equal(await page.locator('.registration-consents a[href="/player-privacy.html"]').isVisible(),true);
          }
          if(process.env.MOBILE_ACCOUNT_SCREENSHOTS && width===390 && scale===1){
            await page.evaluate(()=>{document.activeElement?.blur();scrollTo(0,0);});await page.screenshot({path:process.env.MOBILE_ACCOUNT_SCREENSHOTS+'/'+kind+'-390.png',fullPage:true});
          }
        }
      } finally {await page.close();}
    });
  }
});
