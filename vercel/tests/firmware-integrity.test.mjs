import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import ts from 'typescript';

const src = readFileSync(new URL('../app/installer.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {withVerifiedFirmware} = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const origin = 'https://example.test';
const assets = ['firmware','littlefs'].map(name=>({
  browser_download_url:`https://github.com/WebDev-Den/AlarmMini/releases/download/v2.1.8/alarmmini-esp8266-${name}.bin`,
  size:name.length, digest:'sha256:'+createHash('sha256').update(name).digest('hex'),
}));
const parts = assets.map((a,i)=>({path:`${origin}/api/release-asset?source=${encodeURIComponent(a.browser_download_url)}`,offset:i*2097152}));
const manifest = {name:'AlarmMini',version:'v2.1.8',builds:[{chipFamily:'ESP8266',parts}]};
const download = async url => new Response(url.includes('littlefs')?'littlefs':'firmware');

test('only verified bytes reach the flasher, local URLs are revoked even on USB failure', async()=>{
  let urls;
  await assert.rejects(withVerifiedFirmware(manifest,assets,origin,async checked=>{
    const verified = checked.builds[0].parts;
    assert.deepEqual(verified.map(p=>p.offset),[0,2097152]);
    urls = verified.map(p=>p.path);
    assert.ok(urls.every(url=>url.startsWith('blob:')));
    assert.deepEqual(await Promise.all(urls.map(async url=>(await fetch(url)).text())),['firmware','littlefs']);
    throw Error('USB disconnected');
  },download), /USB disconnected/);
  for (const url of urls) await assert.rejects(fetch(url));
  assert.equal(manifest.builds[0].parts[0].path,parts[0].path);
});

for(const [reason,metadata,request] of [
  ['corrupt final file',assets,async url=>url.includes('littlefs')?new Response('littlefX'):download(url)],
  ['no SHA-256',[assets[0],{...assets[1],digest:null}],download],
  ['wrong length',[{...assets[0],size:9},assets[1]],download],
  ['no match',assets.slice(1),download],
  ['ambiguous asset',[...assets,assets[0]],download],
  ['partial response',assets,async()=>new Response('firmware',{status:206})],
  ['network error',assets,async()=>{throw Error('network');}],
]) test(`${reason} prevents entry into erase/write`,async()=>{
  let calls=0;
  await assert.rejects(withVerifiedFirmware(manifest,metadata,origin,async()=>calls++,request), /перевірити файли/i);
  assert.equal(calls,0);
});
