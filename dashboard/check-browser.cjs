// Run with Playwright installed. Provide the current origin and a fresh test code via stdin.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const [url,code]=require('node:fs').readFileSync(0,'utf8').trim().split(/\s+/);
assert.ok(/^https:\/\/[a-z0-9.-]+\.cpolar\.top$/.test(url)&&/^\d{10}$/.test(code));

(async()=>{
    const browser=await chromium.launch({channel:'msedge',headless:true});
    try{
        const page=await browser.newPage({viewport:{width:390,height:840}});
        page.setDefaultTimeout(16000);
        const submit=async(selector,path)=>{
            const [response]=await Promise.all([
                page.waitForResponse(r=>r.url()===url+path&&r.request().method()==='POST'),
                page.click(selector)
            ]);
            assert.equal(response.request().headers().origin,url);
            assert.equal(response.status(),303);
        };
        await page.goto(url+'/');
        await page.fill('input[name=code]',code);
        await submit('form[action="/login"] button','/login');
        await page.waitForSelector('.kpi');
        await page.click('#open');
        await page.click('nav [data-page="4"]');
        await page.waitForSelector('.mread');
        assert.ok(await page.locator('button.mrow').count()>0);
        await page.click('[data-service="home-ai-monitor"]');
        await page.click('[data-period="7d"]');
        await page.waitForSelector('.mread');
        assert.equal(await page.inputValue('#mscope'),'home-ai-monitor');
        await page.reload();
        await page.waitForSelector('.mgraph');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        await page.click('#open');
        await submit('form[action="/logout"] button','/logout');
        await page.waitForSelector('input[name=code]');
        assert.equal((await page.request.get(url+'/api/home',{headers:{'X-Home-AI':'dashboard'}})).status(),401);
        for(const route of ['metrics','history']){
            assert.equal((await page.request.get(url+'/api/'+route,{headers:{'X-Home-AI':'dashboard'}})).status(),401);
        }
        console.log('Edge form login, dashboard, mobile logout and session revocation OK');
    }finally{await browser.close();}
})().catch(e=>{console.error('Browser test failed:',e.name,e.message.split('\n')[0].replace(/\d{10}/g,'[redacted]'));process.exitCode=1;});
