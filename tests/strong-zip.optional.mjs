import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {inflateRawSync} from 'node:zlib';
import {encodeZipEntry,strongZipVersion} from '../tools/zip-entry.mjs';import {prepareStrongZip} from '../tools/strong-zip.mjs';
const root=path.resolve('work/strong-zip-test');fs.mkdirSync(root,{recursive:true});
test('strong cached candidates remain ordinary DEFLATE and preserve every source byte',()=>{
 const runtime=path.join(root,'runtime'),report=path.join(root,'compression.json');fs.mkdirSync(runtime,{recursive:true});const bytes=Buffer.from(JSON.stringify(Array.from({length:2000},(_,n)=>({a:n%31,b:n/7,c:'独立检验'})))),sha256=crypto.createHash('sha256').update(bytes).digest('hex');fs.writeFileSync(path.join(runtime,'data.json'),bytes);prepareStrongZip(runtime,[{path:'data.json',bytes:bytes.length,sha256}],report);const normal=encodeZipEntry(bytes,{strong:false}),strong=encodeZipEntry(bytes);assert.ok(strong.data.length<=normal.data.length);assert.equal(strong.method,8);assert.ok(inflateRawSync(strong.data).equals(bytes));
});
test('a corrupt strong cache fails closed instead of changing the audited bytes',()=>{
 const cache=path.join(root,'corrupt-cache');fs.mkdirSync(cache,{recursive:true});const bytes=Buffer.from('unique-corruption-fixture'),sha256=crypto.createHash('sha256').update(bytes).digest('hex');fs.writeFileSync(path.join(cache,strongZipVersion+'-'+sha256+'.deflate'),Buffer.from([1,2,3,4]));assert.throws(()=>encodeZipEntry(bytes,{cache}));assert.ok(encodeZipEntry(bytes,{strong:false}).data.length>0);
});
test('identical source files can populate the same content cache concurrently',()=>{
 const runtime=path.join(root,'duplicates');fs.mkdirSync(runtime,{recursive:true});const bytes=Buffer.from((crypto.randomUUID()+' identical byte content ').repeat(120)),sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 const files=['one.json','two.json'].map(name=>{fs.writeFileSync(path.join(runtime,name),bytes);return {path:name,bytes:bytes.length,sha256};});
 const report=prepareStrongZip(runtime,files,path.join(root,'duplicates-report.json'));assert.equal(report.files.length,2);assert.ok(inflateRawSync(encodeZipEntry(bytes).data).equals(bytes));
});
