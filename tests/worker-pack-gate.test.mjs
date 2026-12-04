import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {milestoneArgs} from './milestone-fixture.mjs';
test('real package command rejects native Worker before compression and reports platform unsupported',()=>{
  const work=fs.realpathSync('work'),root=fs.mkdtempSync(path.join(work,'worker-gate-'));
  try{
    const runtime=path.join(root,'runtime');fs.mkdirSync(runtime);fs.writeFileSync(path.join(runtime,'index.html'),'<html><script src="app.js"></script></html>');fs.writeFileSync(path.join(runtime,'app.js'),'new Worker("task.js")');
    const output=path.join(root,'blocked.zip');const run=spawnSync(process.execPath,['tools/pack.mjs',runtime,output,...milestoneArgs()],{encoding:'utf8',windowsHide:true});
    assert.notEqual(run.status,0);assert.match(run.stderr,/PLATFORM_UNSUPPORTED_WORKER/);assert.match(run.stderr,/目标平台不支持 Worker/);assert.equal(fs.existsSync(output),false);assert.equal(fs.existsSync(output+'.compression.json'),false);
  }finally{assert.equal(path.dirname(fs.realpathSync(root)),work);fs.rmSync(root,{recursive:true,force:true});}
});
