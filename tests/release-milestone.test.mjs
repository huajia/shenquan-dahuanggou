import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {requireReleaseMilestone} from '../tools/release-milestone.mjs';
import {milestoneArgs} from './milestone-fixture.mjs';
test('routine pack without a milestone stops before ZIP or audit output',()=>{
 const dir=fs.mkdtempSync(path.join(path.resolve('work'),'milestone-denied-')),runtime=path.join(dir,'runtime'),target=path.join(dir,'cats.zip');fs.mkdirSync(runtime);fs.writeFileSync(path.join(runtime,'index.html'),'<!doctype html>');
 const run=spawnSync(process.execPath,[new URL('../tools/pack.mjs',import.meta.url).pathname.replace(/^\/(.:)/,'$1'),runtime,target],{encoding:'utf8'});
 assert.notEqual(run.status,0);assert.match(run.stderr,/仅上线前大版本里程碑允许打包/);assert.equal(fs.existsSync(target),false);assert.equal(fs.existsSync(target+'.audit.json'),false);
});
test('draft, minor, empty verification and missing scope cannot unlock packaging',()=>{
 const args=milestoneArgs(),file=args[1],good=JSON.parse(fs.readFileSync(file));
 for(const patch of [{status:'draft'},{kind:'patch'},{verification:[]},{summary:''},{version:''}]){fs.writeFileSync(file,JSON.stringify({...good,...patch}));assert.throws(()=>requireReleaseMilestone(args));}
 fs.writeFileSync(file,JSON.stringify(good));const valid=requireReleaseMilestone(args);assert.equal(valid.record.kind,'prelaunch-major');assert.match(valid.sha256,/^[a-f0-9]{64}$/);
});
test('an actual explicit user request can be recorded without inventing a major milestone, but still needs completed verification',()=>{
 const args=milestoneArgs(),file=args[1],good=JSON.parse(fs.readFileSync(file));const record={...good,kind:'explicit-user-request',authorization:{source:'current-human-request',text:'修完记得打包。'}};fs.writeFileSync(file,JSON.stringify(record));assert.equal(requireReleaseMilestone(args).record.kind,'explicit-user-request');fs.writeFileSync(file,JSON.stringify({...record,verification:[]}));assert.throws(()=>requireReleaseMilestone(args));fs.writeFileSync(file,JSON.stringify({...record,authorization:undefined}));assert.throws(()=>requireReleaseMilestone(args));
});
