const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || path.join(process.env.USERPROFILE,
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const [base, out, phase, build] = process.argv.slice(2);
const url = base + '#/library/main';
const chrome = process.env.CHROME_PATH || path.join(process.env['ProgramFiles(x86)'], 'Google/Chrome/Application/chrome.exe');
async function main() {
  const browser = await chromium.launch({ executablePath: chrome, headless:true, args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--autoplay-policy=document-user-activation-required'] });
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(18000);
  const errors = [], models = [], deps = [], snaps = [];
  page.on('pageerror', err => { console.log('PAGE ERROR',String(err).slice(0,400)); errors.push(String(err)); });
  page.on('console', msg => { if (msg.type()==='error') console.log('CONSOLE',msg.text().slice(0,260)); });
  page.on('response', response => {
    const u = new URL(response.url());
    if (u.pathname.endsWith('/model')) models.push(u.searchParams.get('path'));
    if (u.pathname.endsWith('/model-resource')) deps.push(u.searchParams.get('path'));
    if (u.pathname.endsWith('/model-thumbnail')) snaps.push([response.request().method(),response.status()]);
    if (response.status()>=400) errors.push([u.pathname,response.status()]);
  });
  async function capture(name) { await page.screenshot({path:path.join(out,name+'.png')}); }
  try {
    if(phase==='media'){
      const {platformAddress,configuredShareLocation}=await import('../src/shareAddress.js');
      const root=String.raw`\\media.example.invalid\文档\模型 A`;
      const location=configuredShareLocation(root);
      assert.equal(platformAddress(location,'素材 #1/a%20.png','windows'),root+String.raw`\素材 #1\a%20.png`);
      assert.equal(platformAddress(location,'素材 #1/a%20.png','mac'),
        'smb://media.example.invalid/'+['文档','模型 A','素材 #1','a%20.png'].map(encodeURIComponent).join('/'));
      let interrupted=0;
      await page.route('**/api/preview?*',route=>{
        if(new URL(route.request().url()).searchParams.get('path')?.endsWith('preview.mov') && !interrupted++){
          return route.abort('failed');
        }
        return route.continue();
      });
      await page.goto(url+'?folder='+encodeURIComponent('外部 贴图'));
      const video=page.locator('button.asset-cover[aria-label="预览preview.mov"]');
      await video.locator('img').waitFor();
      await page.waitForFunction(()=>document.querySelector('img[alt="preview.mov"]')?.naturalWidth>0);
      assert(interrupted>=2, 'MOV poster retry was not attempted');
      console.log('PASS: MOV poster recovered after intentionally interrupted request');
      await video.hover();
      await video.locator('video[data-playing=true], .hover-generating:text-is("点击预览后播放")').first().waitFor();
      if(await video.locator('video[data-playing=true]').count()){
        console.log('Chrome allowed hover playback. Exercising a simulated NotAllowedError as well.');
        await page.mouse.move(10,10);
        await video.locator('video').waitFor({state:'detached'});
        await page.evaluate(()=>{
          const original=HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play=function(){
            HTMLMediaElement.prototype.play=original;
            return Promise.reject(new DOMException('Test: playback blocked','NotAllowedError'));
          };
        });
        await video.hover();
      } else console.log('Chrome blocked hover playback natively');
      await video.getByText('点击预览后播放').waitFor();
      await capture('blocked');
      await video.click();
      await page.waitForFunction(()=>document.querySelector('.preview-content video')?.currentTime>0);
      const isLight=await page.locator('.preview-content video').evaluate(v=>v.src.includes('mode=light'));
      console.log('MOV playback:',isLight?'light fallback':'native');
      await page.getByRole('button',{name:'关闭预览',exact:true}).click();
      assert.deepEqual(errors,[]);
      console.log('PASS: Windows and Mac address formatting, MOV poster, blocked autoplay and click to play');
      return;
    }
    await page.goto(url);
    await page.waitForSelector('.asset-card .model-thumbnail');
    await page.mouse.move(15,100);
    await page.waitForFunction(()=> document.querySelectorAll('.model-thumbnail').length>=30);
    const cards=page.locator('.asset-card .model-thumbnail');
    const checkThumbs=async()=>{
      const stats=await cards.evaluateAll(nodes=>nodes.map(node=>{
        const img=node.querySelector('img');
        if(!img?.naturalWidth || !img.complete) return 0;
        const c=document.createElement('canvas');c.width=120;c.height=90;
        const ctx=c.getContext('2d');ctx.drawImage(img,0,0,120,90);
        const px=ctx.getImageData(0,0,120,90).data;
        let n=0;
        for(let i=3;i<px.length;i+=4) if(px[i]>10)n++;
        return n;
      }));
      console.log('Visible pixels (120x90)', stats.length, Math.min(...stats));
      assert.equal(stats.length,30);
      assert(stats.every(n=>n>10));
    };
    for (let k=0;k<30;k+=5) await cards.nth(k).scrollIntoViewIfNeeded();
    await cards.last().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.model-thumbnail')).filter(t=>t.querySelector('img')?.naturalWidth).length===30,null,{timeout:115000});
    await checkThumbs();
    await page.locator('.gallery-assets').evaluate(n=>n.scrollTop=0);
    await page.waitForTimeout(300);
    await capture('cards-'+phase);
    console.log('Requests',phase,models.length,deps,snaps.length);
    if (phase==='warm') {
      assert.equal(models.length,0);
      assert.equal(snaps.filter(([m,s])=>m==='GET'&&s===200).length,30);
      assert.deepEqual(errors,[]);
      return;
    }
    assert(deps.some(p=>p.endsWith('.png'))&&deps.some(p=>p.endsWith('.bin')));
    for(let i=0; i<120 && snaps.filter(([m])=>m==='POST').length<30;i++) await page.waitForTimeout(100);
    assert.equal(snaps.filter(([m,s])=>m==='POST'&&s===200).length,30);
    await page.route('**/api/model?*', async route=>{
      await new Promise(r=>setTimeout(r,350));
      await route.continue();
    });
    const detail=page.locator('.preview-content .model-viewer');
    const axis=detail.locator('.orientation-gizmo');
    const clickMode=async label=>detail.getByRole('button',{name:label,exact:true}).click();
    const toggle=label=>detail.locator('.model-viewer-toggle').filter({hasText:label}).locator('button');
    for(const [n,name] of ['01-animated.glb','02-model.FBX','03-外部模型.gltf','04-20MB.glb'].entries()){
      const cover=page.locator('button.asset-cover[aria-label="预览'+name+'"]');
      const img=cover.locator('.model-thumbnail img');
      const initial=await img.getAttribute('src');
      await cover.hover();
      if(n===0) {
        await cover.getByText('读取中').waitFor();
        assert(await img.isVisible());
        assert.equal(await cover.locator('.model-viewer-placeholder').count(),0);
      }
      const hover=cover.locator('.asset-hover .model-viewer[data-status=ready] canvas');
      await hover.waitFor({timeout:30000});
      assert.equal(await img.evaluate(e=>getComputedStyle(e).visibility),'hidden');
      const a=await hover.screenshot({timeout:10000});
      await page.waitForTimeout(500);
      const b=await hover.screenshot({timeout:10000});
      assert(!a.equals(b),'no hover motion');
      await cover.click();
      await page.waitForSelector('.preview-content .model-viewer[data-status=ready] canvas');
      assert.equal(await detail.locator('iframe').count(),0);
      assert.equal(await detail.locator('.model-dependency-note').count(),0);
      await axis.waitFor();
      const size=await detail.boundingBox();
      console.log('detail',name,size,await detail.locator('.model-viewer-stats').innerText());
      assert(Math.abs(size.width-1008)<3 && Math.abs(size.height-720)<3);
      if(n===0){
        await page.waitForFunction(()=>Number(document.querySelector('.model-animation-timeline')?.value)>0);
        await clickMode('暂停动画');
        await capture('viewer');
        await clickMode('循环播放');
        assert.equal(await detail.locator('[aria-label="循环播放"]').getAttribute('aria-pressed'),'false');
        await clickMode('循环播放');
        await detail.locator('.ant-select').click();
        await page.locator('.ant-select-item-option').nth(1).click();
        await clickMode('播放动画');
        await page.waitForTimeout(350);
        assert(Number(await detail.locator('.model-animation-timeline').inputValue())>0);
        const dot=axis.locator('[data-view=side]');
        const old=await dot.getAttribute('style');
        const g=await axis.boundingBox();
        await page.mouse.move(g.x+50,g.y+50);await page.mouse.down();
        await page.mouse.move(g.x+108,g.y+78,{steps:7});await page.mouse.up();
        await page.waitForTimeout(220);
        assert.notEqual(old,await dot.getAttribute('style'));
        await dot.click();
        await page.waitForFunction(()=>document.querySelector('[data-view=side]')?.getAttribute('aria-pressed')==='true');
        await axis.locator('[data-view=angle]').click();
        await toggle('线框').click();
        await clickMode('法线');
        await toggle('包围盒').click();
        await capture('wire-overlay');
        await clickMode('仅线框');
        assert(await toggle('线框').isDisabled());
        await clickMode('白模');
        assert.equal(await toggle('线框').getAttribute('aria-checked'),'true');
        await toggle('线框').click();
        await clickMode('仅线框');
        await clickMode('材质');
        assert.equal(await toggle('线框').getAttribute('aria-checked'),'false');
        await toggle('统计').click();
        assert.equal(await detail.locator('.model-viewer-stats').count(),0);
        await toggle('贴图').click();
        await detail.locator('.model-viewer-canvas canvas').click();
        assert(await detail.isVisible());
      }
      if(n===1 || n===3) await capture(n===1?'fbx':'large');
      if(n===1) {
        const canvas=detail.locator('.model-viewer-canvas canvas');
        const still=await canvas.screenshot();
        await page.waitForTimeout(400);
        assert(still.equals(await canvas.screenshot()),'non-animated detail should stay still');
      }
      if(n===2){
        await clickMode('UV');
        const uv=detail.locator('.model-uv-canvas');
        await uv.waitFor();
        const rect=await uv.boundingBox();
        assert(Math.abs(rect.width-rect.height)<1);
        await capture('uv');
        const color=await uv.evaluate(c=>Array.from(c.getContext('2d').getImageData(200,400,1,1).data));
        assert.deepEqual(color,[23,157,207,255]);
        await toggle('贴图').click();
        assert.equal(await uv.evaluate(c=>c.getContext('2d').getImageData(200,400,1,1).data[3]),0);
        await clickMode('材质');
      }
      await page.getByRole('button',{name:'关闭预览',exact:true}).click();
      await detail.waitFor({state:'detached'});
      await page.mouse.move(10,10);
      assert.equal(await img.getAttribute('src'),initial);
      assert(await img.isVisible());
    }
    await checkThumbs();
    const first=page.locator('.asset-card').filter({hasText:'01-animated.glb'}).first();
    for(const selector of ['.favorite-button','.item-cart-button']){
      const button=first.locator(selector);
      await first.hover();
      await button.click();
      await first.locator(selector+'[aria-pressed="true"]').waitFor({state:'attached'});
    }
    await page.mouse.move(10,10);
    await page.route('**/api/search?*',async route=>{
      await new Promise(r=>setTimeout(r,500));
      await route.continue();
    });
    const search=page.getByPlaceholder('搜索文件名');
    await search.fill('01-animated');
    await search.press('Enter');
    await page.locator('.search-progress [role=progressbar]').waitFor();
    await page.locator('.search-progress').waitFor({state:'detached',timeout:35000});
    await page.locator('.asset-card').filter({hasText:'01-animated.glb'}).first().waitFor();
    assert.equal(await page.locator('.asset-card').count(),1);
    await page.locator('.account-menu-button').click();
    await page.getByText('版本 '+build).waitFor();
    assert.deepEqual(errors,[]);
    console.log('OK: thumbnails, hover motion, full preview, gizmo, modes, loop, UV, version',build);
  } catch (err) {
    await capture('failure-'+phase).catch(()=>{});
    console.log((await page.locator('body').innerText()).slice(0,420), errors.slice(0,10),models.length, snaps.length);
    throw err;
  } finally { await browser.close(); }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
