import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createRequire} from 'node:module';import vm from 'node:vm';
import {compactRuntime} from '../tools/modern-build.mjs';import {projectVariant} from '../tools/project-variant.mjs';
const require=createRequire(import.meta.url),engine=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(engine,'work');
test('project identifiers stay unique and valid, and explicit size mode remains available',()=>{
 const a=projectVariant({id:'one'},engine),b=projectVariant({id:'two'},engine),names=Array.from({length:10000},(_,n)=>a.mangle.nth_identifier.get(n));
 assert.equal(new Set(names).size,names.length);assert.ok(names.every(s=>/^[$A-Z_a-z][$\w]*$/.test(s)));assert.notEqual(a.mangle.nth_identifier.get(0),b.mangle.nth_identifier.get(0));assert.equal(projectVariant({mode:'size'},engine).mangle.nth_identifier,undefined);assert.throws(()=>projectVariant({mode:'scramble'},engine));
});
test('project bundles reproduce bytes, differ across projects, preserve public SDK properties and omit unused helpers',async()=>{
 const dep=name=>require(process.env['ENGINE_'+name.toUpperCase()+'_MODULE']||require.resolve(name,{paths:[path.join(engine,'work/build-deps'),engine]}));
 const esbuild=dep('esbuild'),terser=dep('terser'),root=fs.mkdtempSync(path.join(work,'variant-build-'));
 try{
  fs.writeFileSync(path.join(root,'unused.mjs'),'export const neverUsed = () => "unused-static-theme-marker";');
  fs.writeFileSync(path.join(root,'entry.mjs'),`/*! @license Example permitted copyright */
import {neverUsed} from './unused.mjs';
function solve(items){let total=0;for(const item of items){const weighted=item.value*item.weight;total+=weighted>3?weighted:1;}return total;}
globalThis.variantCheck={solve,call:sdk=>sdk.showRewardAdByH5Game({reward:true})};`);
  const build=id=>compactRuntime({root,esbuild,terser,entryPoint:'entry.mjs',targets:['chrome110','safari15.4'],profile:{mode:'project',id}});
  const one=await build('meadow'),same=await build('meadow'),two=await build('harbor');assert.equal(one.code,same.code);assert.notEqual(one.code,two.code);assert.ok(one.code.includes('showRewardAdByH5Game'));assert.ok(one.code.includes('@license'));assert.ok(!one.code.includes('unused-static-theme-marker'));assert.ok(!one.report.included.some(i=>i.file.includes('unused.mjs')));assert.equal(one.report.propertiesMangled,false);
  for(const packed of[one,two]){const eligible=packed.report.candidates.filter(c=>c.eligible);assert.equal(eligible[0].zipPayloadBytes,Math.min(...eligible.map(c=>c.zipPayloadBytes)));assert.equal(eligible[0].name,packed.report.selected);const context={};vm.runInNewContext(packed.code,context);assert.equal(context.variantCheck.solve([{value:2,weight:3},{value:1,weight:2}]),7);let calls=0;assert.equal(context.variantCheck.call({showRewardAdByH5Game:o=>{calls++;return o.reward;}}),true);assert.equal(calls,1);assert.equal(packed.report.candidates.find(c=>c.name===packed.report.selected).eligible,true);}
 }finally{assert.equal(path.dirname(fs.realpathSync(root)),fs.realpathSync(work));fs.rmSync(root,{recursive:true,force:true});}
});
