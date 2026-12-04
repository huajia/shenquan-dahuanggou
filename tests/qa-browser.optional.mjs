import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {playwright,qaDependencyPath} from '../tools/qa/dependencies.mjs';import {nestedServer} from '../tools/qa/browser.mjs';import {inspectLayout} from '../tools/qa/layout-probe.mjs';import {instrumentCanvasText,inspectCanvasText} from '../tools/qa/canvas-probe.mjs';
const work=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../work');
test('browser checks catch deliberate clipping, obstruction, contrast, unstructured text and blank panels without mistaking scrollable text for clipped copy',async()=>{
 const root=fs.mkdtempSync(path.join(work,'qa-browser-')),temp=path.join(root,'temp');fs.mkdirSync(temp);process.env.TEMP=temp;process.env.TMP=temp;
 fs.writeFileSync(path.join(root,'index.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>检查夹具</title><style>body{margin:0;background:white;color:black}#cut{position:absolute;left:10px;top:10px;width:80px;height:24px;overflow:hidden;white-space:nowrap}#covered{position:absolute;left:200px;top:10px;width:100px;height:50px}#block{position:absolute;left:200px;top:10px;width:100px;height:50px;background:black;z-index:5}#bad{position:absolute;top:70px;color:#bbb;background:#ccc}#long{position:absolute;top:110px;width:350px;font-size:16px;line-height:17px}#panel{position:absolute;left:400px;top:250px;width:390px;height:540px;border:1px solid black}#scroll{position:absolute;top:600px;left:10px;width:300px;height:100px;overflow:auto}canvas{position:absolute;top:480px;left:10px}</style><button id="cut">过长的按钮文字肯定装不下</button><button id="covered">被挡住</button><div id="block"></div><span id="bad">底色接近文字</span><div id="long">${'这是未经分段的长文本。'.repeat(48)}</div><div id="panel">菜单</div><div id="scroll"><p id="scroll-text">${'可以滚动阅读。'.repeat(100)}</p></div><canvas id="canvas" width="300" height="80"></canvas><script>const ctx=document.querySelector('canvas').getContext('2d');ctx.font='20px sans-serif';ctx.beginPath();ctx.rect(0,0,50,80);ctx.clip();ctx.fillText('这一段会超出裁切框',20,40);</script></html>`);
 const served=nestedServer(root),base=await served.start();let browser;
 try{browser=await playwright().chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:800,height:800}});await page.addInitScript(instrumentCanvasText);await page.goto(base);const result=await page.evaluate(inspectLayout,{panelSelectors:['#panel']});
  for(const code of ['CONTROL_TEXT_OVERFLOW','CONTROL_OCCLUDED','TEXT_LOW_CONTRAST','UNSTRUCTURED_TEXT','PANEL_LOW_CONTENT'])assert.ok(result.findings.some(f=>f.code===code),code);
  assert.ok(!result.findings.some(f=>f.code==='TEXT_CLIPPED'&&f.evidence.target==='#scroll-text'));
  const canvas=inspectCanvasText(await page.evaluate(()=>window.__qaReadCanvasText()));assert.ok(canvas.findings.some(f=>f.code==='CANVAS_TEXT_CLIP'));
  await page.addScriptTag({path:qaDependencyPath('axe-core','axe.min.js')});const axe=await page.evaluate(async()=>{const result=await window.axe.run(document);return result.violations.map(v=>v.id);});assert.ok(axe.includes('color-contrast'));
  const response=await page.request.get(new URL('/index.html',base).href);assert.equal(response.status(),404);assert.equal((await page.request.get(base+'INDEX.html')).status(),404);
  await page.setContent(`<!doctype html><style>
    #shelf{position:relative;width:220px;height:120px;overflow:auto;margin:120px 0 0 20px}
    #shelf button{display:block;width:160px;height:48px}
    #blocked-row{position:relative}
    #blocked-row span{position:absolute;inset:0;background:black}
    #spacer{height:10px}
  </style><div id="shelf">
    <button id="above">最上面的服装</button>
    <div id="blocked-row"><button id="covered-in-scroll">真的被遮挡</button><span></span></div>
    <div id="spacer"></div><button id="partial">只露出一小段</button>
    <button id="below">下方的服装</button>
  </div>`);
  await page.locator('#shelf').evaluate(element=>{element.scrollTop=48;});
  const occlusion=async()=> (await page.evaluate(inspectLayout)).findings
    .filter(finding=>finding.code==='CONTROL_OCCLUDED').map(finding=>finding.evidence.target);
  assert.deepEqual(await occlusion(),['#covered-in-scroll']);
  await page.locator('#shelf').evaluate(element=>{element.scrollTop=0;});
  assert.deepEqual(await occlusion(),['#covered-in-scroll']);
 }finally{if(browser)await browser.close();await served.close();assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(work));fs.rmSync(root,{recursive:true,force:true});}
});
