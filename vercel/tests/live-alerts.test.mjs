import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const now = Date.parse('2026-04-10T00:00:00Z');
const iso = delta => new Date(now + delta).toISOString();
const payload = (alerts = []) => ({updated_at:iso(-300000), source_updated_at:iso(-10000), stale:false, active:alerts.length, alerts});
const moduleUrl = new URL('../app/live-alerts.ts', import.meta.url);
async function load() {
  const src = readFileSync(moduleUrl, 'utf8');
  const js = ts.transpileModule(src, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}

test('matches firmware ordering, six states, city-only alerts and uncovered Crimea', async () => {
  const {snapshot, oblastIds} = await load();
  const expected = JSON.parse(readFileSync(new URL('../../server/data/regions.json', import.meta.url),'utf8'));
  assert.deepEqual(oblastIds,expected.slice(0,24).map(row=>Number(row.stateId)));
  const state = (id, level) => ({type:'state',id,level});
  const map = snapshot(payload([
    state(4,'red'),state(8,'yellow'),state(9,'red'),
    {type:'district',id:44,oblast_id:9,level:'yellow'},
    {type:'community',id:1284,oblast_id:22,level:'red'},
    state(31,'yellow'),state(564,'red'),state(926,'yellow'),state(1293,'red'),
  ]), now);
  assert.deepEqual(map.states,[1,2,3,0,0,0,4,0,5,0,0,0,5,0,0,0,0,0,4,0,0,0,0,0,null]);
  assert.equal(map.time,now-10000);
  assert.deepEqual(snapshot(payload(),now).states, [...Array(24).fill(0),null]);
});

test('only a complete, fresh response can clear alerts', async () => {
  const {snapshot} = await load();
  for (const change of [{stale:true},{stale:undefined},{source_updated_at:iso(-90001)},
    {source_updated_at:iso(31000)},{source_updated_at:null},{active:1},{updated_at:'2026-02-31T00:00:00Z'},
    {alerts:{}},payload([{type:'district',id:2,level:'red'}]),payload([{type:'state',id:999,level:'red'}]),
    payload([{type:'district',id:3,oblast_id:22,level:'orange'}]),payload([{type:'other',id:22,level:'red'}])]) {
    assert.equal(snapshot({...payload(),...change}, now),null);
  }
});
