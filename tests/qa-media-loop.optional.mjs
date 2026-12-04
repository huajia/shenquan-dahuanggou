import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {scanParameter,summarizeWindows} from '../tools/qa/gesture-boundaries.mjs';
const engine=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(engine,'work');
test('window summaries distinguish captured/censored intervals and retain non-monotonic scan failures',()=>{
 const q=scanParameter({values:[0,100,200,300],run:value=>({success:value!==100})});assert.equal(q.largestSampledSuccess,300);assert.equal(q.smallestSampledFailure,100);assert.equal(q.rows[1].success,false);
 assert.deepEqual(summarizeWindows([{startMs:0,endMs:100,censored:true},{startMs:100,endMs:1200,censored:false}],{frameMs:10}).minMs,1100);
});
test('loop search rejects silence, exports encoded repeated audition and detects renamed, corrupt and wrong-stream formats',()=>{
 const root=fs.mkdtempSync(path.join(work,'qa-loop-fixture-'));const code=String.raw`
import sys,importlib.util,json,wave,shutil
from pathlib import Path
import numpy as np
root=Path(sys.argv[1]);tools=Path(sys.argv[2])
def load(name,file):
 s=importlib.util.spec_from_file_location(name,tools/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
loop=load('loop','audio-loop.py');audit=load('media','media-audit.py');a=loop.audio
rate=11025;t=np.arange(rate*12)/rate;x=(.2*np.sin(2*np.pi*440*t)*(1+.2*np.sin(2*np.pi*2*t))).astype(np.float32);stereo=np.stack([x,x*.8],axis=1)
try: loop.search(stereo*0,rate,{'minSeconds':2,'maxSeconds':4});raise AssertionError('silence accepted')
except ValueError: pass
with wave.open(str(root/'master.wav'),'wb') as f:f.setnchannels(2);f.setsampwidth(2);f.setframerate(rate);f.writeframes((stereo*32767).astype('<i2').tobytes())
(root/'loop.json').write_text(json.dumps({'source':'master.wav','searchEnd':11,'minSeconds':2,'maxSeconds':4,'bpm':120,'bars':[1,2],'crossfadeMs':40,'candidates':1}))
q=loop.produce(root,'loop.json','loops');assert q['passed'] and q['auditionStatus']=='not-auditioned';r=q['candidates'][0];assert len(r['seamTimesSeconds'])==2;assert (root/r['audition']).exists();assert 1.98<r['effectiveSeconds']<4.02
# A >10-minute master is seeked by timecode, not rejected or fully decoded into memory.
with wave.open(str(root/'long.wav'),'wb') as f:f.setnchannels(1);f.setsampwidth(2);f.setframerate(2000);f.writeframes((np.sin(np.arange(2000*601)*2*np.pi*220/2000)*8000).astype('<i2').tobytes())
(root/'long-cuts.json').write_text(json.dumps({'clips':[{'id':'late','source':'long.wav','start':600,'end':600.5,'format':'m4a'}]}));assert a.produce(root,'long-cuts.json','long-cut')['passed']
runtime=root/'runtime';runtime.mkdir();shutil.copy2(root/q['candidates'][0]['output'],runtime/'real.m4a');(runtime/'index.html').write_text('<html>ok</html>');
from PIL import Image
Image.new('RGB',(8,8),'red').save(runtime/'cat.png');assert audit.audit(runtime,root/'good.json')['passed']
shutil.copy2(runtime/'cat.png',runtime/'fake.jpg');shutil.copy2(runtime/'real.m4a',runtime/'fake.mp3');shutil.copy2(runtime/'real.m4a',runtime/'fake.mp4');(runtime/'broken.png').write_bytes((runtime/'cat.png').read_bytes()[:35]);(runtime/'v').mkdir();(runtime/'v'/'LICENSE.txt').write_text('Example license')
bad=audit.audit(runtime,root/'bad.json');names={r['file'] for r in bad['files'] if not r['passed']};assert names=={'fake.jpg','fake.mp3','fake.mp4','broken.png'},names
print(json.dumps({'passed':True}))
`;
 try{const p=spawnSync(process.env.QA_PYTHON??'python',['-X','utf8','-c',code,root,path.join(engine,'tools/qa')],{encoding:'utf8',timeout:120000,env:{...process.env,TEMP:root,TMP:root,PYTHONDONTWRITEBYTECODE:'1'}});assert.equal(p.status,0,p.stdout+p.stderr);}
 finally{assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(work));fs.rmSync(root,{recursive:true,force:true});}
});
