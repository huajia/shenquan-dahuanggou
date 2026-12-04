import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const engine=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(engine,'work');
test('timecode tool decodes real AAC, records master hashes and catches silent/clipped audio without claiming listening approval',()=>{
 const root=fs.mkdtempSync(path.join(work,'qa-audio-fixture-')),script=String.raw`
import importlib.util,json,sys,wave
from pathlib import Path
import numpy as np
root=Path(sys.argv[1]);spec=importlib.util.spec_from_file_location('audio_cuts',sys.argv[2]);tool=importlib.util.module_from_spec(spec);spec.loader.exec_module(tool)
rate=44100;t=np.arange(rate*2)/rate;x=(np.sin(2*np.pi*440*t)*.3).astype(np.float32);master=root/'master.wav'
with wave.open(str(master),'wb') as f: f.setnchannels(1);f.setsampwidth(2);f.setframerate(rate);f.writeframes((x*32767).astype('<i2').tobytes())
plan={'clips':[{'id':'tap','source':'master.wav','start':.2,'end':.7,'format':'m4a','fadeMs':3},{'id':'loop','source':'master.wav','start':0,'end':1,'format':'m4a','loop':True,'crossfadeMs':20}]};(root/'cues.json').write_text(json.dumps(plan))
report=tool.produce(root,'cues.json','cuts');assert report['passed'];assert report['auditionStatus']=='not-auditioned';assert all(c['codec']=='aac' and c['profile']=='LC' for c in report['clips']);assert all(c['sourceSha256'] for c in report['clips']);assert abs(report['clips'][1]['effectivePcmSeconds']-.98)<.001
_,quiet=tool.analyse(np.zeros((rate,2),np.float32),rate);assert any(f['code']=='AUDIO_SILENT' for f in quiet)
_,clipped=tool.analyse(np.ones((rate,2),np.float32),rate);assert any(f['code']=='AUDIO_CLIPPING' for f in clipped)
plan['clips'][0]['end']=3;(root/'bad.json').write_text(json.dumps(plan))
try: tool.produce(root,'bad.json','bad-cuts');raise AssertionError('out-of-range cut accepted')
except ValueError: pass
try: tool.contained(root,'../outside.wav');raise AssertionError('traversal accepted')
except ValueError: pass
print(json.dumps({'clips':len(report['clips']),'passed':True}))
`;
 try{const result=spawnSync(process.env.QA_PYTHON??'python',['-X','utf8','-c',script,root,path.join(engine,'tools/qa/audio-cuts.py')],{encoding:'utf8',timeout:120000,env:{...process.env,TEMP:root,TMP:root}});assert.equal(result.status,0,result.stdout+result.stderr);assert.equal(JSON.parse(result.stdout).clips,2);}
 finally{assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(work));fs.rmSync(root,{recursive:true,force:true});}
});
