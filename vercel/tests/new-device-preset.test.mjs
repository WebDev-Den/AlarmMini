import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import timeZones from '../../firmware/work_data/timezone-utils.js';

const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const preset = JSON.parse(readFileSync(new URL('../public/profiles/ukrainealarm-air-6-states.json', import.meta.url), 'utf8'));
const factory = JSON.parse(readFileSync(new URL('../../firmware/work_data/config.example.json', import.meta.url), 'utf8'));
const compile = source => ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const helpers = compile(page.slice(page.indexOf('function buildConfigValidationErrors'), page.indexOf('export default function Page')));
const flow = compile(page.slice(page.indexOf('  async function runFlashFlow('), page.indexOf('  async function runRecoveryWizard(')));
const fallback = await import(`data:text/javascript;base64,${Buffer.from(compile(readFileSync(new URL('../app/fallback-settings.ts', import.meta.url), 'utf8'))).toString('base64')}`);
const clone = value => JSON.parse(JSON.stringify(value));

function fixture(options = {}) {
  const calls = [];
  const backup = {...clone(preset), w:{s:'Existing WiFi',p:'existing-only'}, m:{h:'existing.example',p:1883,t:'custom/states',u:'existing-user',s:'existing-only'}};
  if (options.customColor) backup.sc['4'] = options.customColor;
  let deviceConfig = clone(backup);
  const context = vm.createContext({
    ...fallback, ...timeZones, installTimeZone: options.timeZone ?? timeZones.defaultZone, structuredClone, airPreset:clone(preset), useAirPreset:options.enabled ?? true,
    selectedRelease:{tag_name:options.version ?? 'v2.1.2'}, selectedBoardId:options.board ?? 'esp32c3', serialSupported:true, canFlash:true, english:false,
    boardAssetList:[], withVerifiedFirmware:async (manifest,assets,origin,write)=>write(manifest),
    manifest:{builds:[]}, freshInstallConfirmed:true, rememberedPortRef:{current:{}}, readerRef:{current:{}}, info:{hostname:'alarm-test'},
    installFallbackUrl:options.reserveUrl ?? '', installFallbackToken:'',
    backupHostnameRef:{current:''}, window:{location:{href:'https://installer.example/'}},
    setFlashBusy(){}, setIsFlashingFlow(){}, setFlashProgress(){}, resetPipeline(){}, setPipelineStep(){},
    setFlashStatus:message=>calls.push(['status',message]), setFlashOutcome:outcome=>calls.push(['outcome',outcome]),
    ensureConnected:async()=>{}, disconnectPort:async()=>calls.push(['disconnect']),
    reconnectAfterFlash:async()=>calls.push(['reconnect']), waitDeviceInfoAfterReconnect:async()=>{},
    cmdGetInfo:async()=>{}, persistBackupConfig(){}, isSafeBackupConfig:()=>true,
    applyConfigToUi:cfg=>calls.push(['ui',clone(cfg)]),
    verifyFallbackEndpoint:async url=>{calls.push(['probe',url]);return url;},
    saveFallbackUrl:async(url,token)=>{calls.push(['reserve',url]);deviceConfig.fu=url;deviceConfig.ft=token;},
    saveTimeZone:async id=>{calls.push(['timezone',id]);deviceConfig.tz=id;},
    restoreBackupConfigWithRetry:async cfg=>{calls.push(['restore',clone(cfg)]);deviceConfig=clone(cfg);},
    writeFirmware:async()=>{calls.push(['flash']);if(options.flashError)throw new Error('flash failed');deviceConfig={};},
    sendConfigChunked:async(cfg,label)=>{
      calls.push(['preset',clone(cfg),label]);
      if(options.writeError)throw new Error('USB write failed');
      deviceConfig=clone(cfg);
      if (!deviceConfig.fu) delete deviceConfig.fu;
      if (!deviceConfig.ft) delete deviceConfig.ft;
      if(options.missingState)delete deviceConfig.sc['5'];
      if(options.leakedNetwork)deviceConfig.m.h='stale.example';
      if(options.leakedFallback)deviceConfig.fu='https://stale.example/status';
    },
    sendAndWait:async command=>command==='get:info'
      ? {event:'device_info',hostname:'alarm-test',fw:'2.1.2'}
      : {event:'config',config:clone(deviceConfig)},
  });
  vm.runInContext(helpers+flow,context);
  return {calls,backup,run:restore=>context.runFlashFlow(restore),context};
}

test('failed image verification never disconnects the reader or starts a flash', async () => {
  for (const restore of [true,false]) {
    const {context,run,calls} = fixture();
    context.withVerifiedFirmware = async () => { throw Error('integrity failure'); };
    await assert.rejects(run(restore), /integrity failure/);
    assert.equal(calls.some(([event])=>['flash','disconnect','preset','restore'].includes(event)),false);
  }
});

test('losing the reviewed USB session during preflight invalidates erase consent', async () => {
  const {context,run,calls} = fixture({reserveUrl:'https://custom.example/status'});
  context.verifyFallbackEndpoint = async () => { context.readerRef.current = null; };
  await assert.rejects(run(false),/USB/);
  assert.equal(calls.some(([event])=>event==='flash'),false);
});

test('a different device answering the final backup request cannot be updated', async () => {
  const {context,run,calls} = fixture();
  context.info.hostname = 'original-map';
  await assert.rejects(run(true),/Запис не розпочато/);
  assert.equal(calls.some(([event])=>event==='flash'),false);
});

test('installer and firmware share the supplied defaults including service credentials', () => {
  const {context}=fixture();
  assert.equal(context.buildConfigValidationErrors(preset).length,0);
  assert.ok(JSON.stringify(preset) === JSON.stringify(factory));
  assert.deepEqual(preset.c.d.a,[255,0,0,128]);
  assert.deepEqual(preset.sc['2'],[255,160,0,52,255,0,0,3]);
  assert.deepEqual(Object.keys(preset).sort(),['cv','c','sc','n','z','k','o','l','m','w','t','g','fu','ft'].sort());
  assert.deepEqual(preset.w,{s:'',p:''});
  assert.ok(preset.m.h && preset.m.u && preset.m.s);
  assert.equal(preset.m.t,'ukraine/alarm/map/full_v2');
  const fallbackUrl = new URL(preset.fu);
  assert.equal(fallbackUrl.origin + fallbackUrl.pathname, 'https://alarm.web-devops.uno/public/status');
  assert.ok(fallbackUrl.searchParams.get('token')); assert.equal(preset.ft, '');
  assert.deepEqual(preset.t,['','','']);
  assert.deepEqual(preset.n.s,[22,0]);assert.deepEqual(preset.n.x,[7,0]);
  assert.equal(preset.l.length,27);assert.equal(new Set(preset.l).size,25);
});

test('partial red is pure red by default but updating keeps custom colors and stored HTTPS settings', async () => {
  const profile = JSON.parse(readFileSync(new URL('../../firmware/profiles/ukrainealarm-air-6-states.json', import.meta.url), 'utf8'));
  for (const item of [profile, factory, preset]) {
    assert.deepEqual(item.sc['4'].slice(0,3),[255,0,0]);
    assert.deepEqual(item.sc['4'].slice(4,7),[255,0,0]);
  }
  const customColor = [255,80,80,160,255,80,80,16];
  const {run,calls,backup}=fixture({board:'esp8266',version:'v2.1.10',customColor});
  await run(true);
  assert.deepEqual(calls.find(c=>c[0]==='restore')[1],backup);
  assert.deepEqual(backup.sc['4'],customColor);
  assert.equal(calls.some(c=>c[0]==='probe'),false);
});

test('ESP8266 v2.1.10 stops an explicit HTTPS override before probing or writing, not older releases or ESP32-C3', async () => {
  const reserveUrl = 'https://example.org/alerts';
  for (const restore of [true,false]) {
    const {run,calls}=fixture({board:'esp8266',version:'v2.1.10',reserveUrl});
    await assert.rejects(run(restore), /ESP8266.*HTTPS/);
    assert.equal(calls.some(c=>['probe','flash','disconnect'].includes(c[0])),false);
  }
  for (const [board,version] of [['esp8266','v2.1.9'],['esp32c3','v2.1.10']]) {
    const {run,calls}=fixture({board,version,reserveUrl}); await run(false);
    assert.equal(calls.some(c=>c[0]==='reserve'),true);
  }
});

test('first installation writes preset after flashing and checks actual firmware readback', async () => {
  const {run,calls}=fixture();await run(false);
  assert.deepEqual(calls.filter(c=>['flash','reconnect','preset','outcome'].includes(c[0])&&c[1]!=='idle').map(c=>c[0]),['flash','reconnect','preset','outcome']);
  assert.deepEqual(calls.find(c=>c[0]==='preset')[1],preset);
  assert.deepEqual(calls.at(-2),['outcome','success']);
});

test('diagnostic logs redact URL query tokens', () => {
  const context = vm.createContext({});
  vm.runInContext(compile(page.slice(page.indexOf('function sanitizeLogLine'), page.indexOf('function createPipelineInitialState'))), context);
  assert.equal(context.sanitizeLogLine('GET https://example.com/status?token=secret%2Bvalue&format=json'), 'GET https://example.com/status?token=***&format=json');
  assert.equal(context.compactJsonLog({event:'wifi_scan', networks:[{ssid:'Private'}]}), '[wifi_scan]');
  assert.equal(context.compactJsonLog({url:'https://example.com/status?x=1&token=secret',token:'legacy-secret'}), '{"url":"https://example.com/status?x=1&token=***","token":"***"}');
});

test('new firmware writes and verifies the selected timezone with the first-install profile', async () => {
  const { run, calls } = fixture({ version: 'v2.1.5', timeZone: 'America/Los_Angeles' });
  await run(false);
  assert.equal(calls.find(c => c[0] === 'preset')[1].tz, 'America/Los_Angeles');
});

test('a non-default timezone cannot silently be lost when flashing older firmware', async () => {
  const { run, calls } = fixture({ version: 'v2.1.4', timeZone: 'Asia/Kathmandu' });
  await assert.rejects(run(false), /2.1.5/);
  assert.equal(calls.length, 0);
});

test('installation without a profile still saves the selected timezone', async () => {
  const { run, calls } = fixture({ version: 'v2.1.5', enabled: false, timeZone: 'Asia/Kathmandu' });
  await run(false);
  assert.deepEqual(calls.find(c => c[0] === 'timezone'), ['timezone', 'Asia/Kathmandu']);
  assert.equal(calls.some(c => c[0] === 'preset'), false);
});

test('update preserves existing credentials and configuration even with preset checkbox selected', async () => {
  const {run,calls,backup}=fixture();await run(true);
  assert.equal(calls.some(c=>c[0]==='preset'),false);
  assert.deepEqual(calls.find(c=>c[0]==='restore')[1],backup);
});

test('older release stops before erase; disabling preset keeps the original first-install flow', async () => {
  const old=fixture({version:'v2.0.9'});
  await assert.rejects(old.run(false),/2.1.0/);assert.equal(old.calls.length,0);
  const disabled=fixture({version:'v2.0.9',enabled:false});await disabled.run(false);
  assert.equal(disabled.calls.some(c=>c[0]==='preset'),false);
  assert.ok(disabled.calls.some(c=>c[0]==='outcome'&&c[1]==='success'));
});

for (const option of ['flashError','writeError','missingState','leakedNetwork','leakedFallback']) {
  test(`${option} never reports a successful installation`,async()=>{
    const {run,calls}=fixture({[option]:true});await assert.rejects(run(false));
    assert.equal(calls.some(c=>c[0]==='outcome'&&c[1]==='success'),false);
    if(option==='flashError')assert.equal(calls.some(c=>c[0]==='preset'),false);
  });
}

test('an explicitly supplied reserve URL is verified then saved after the default preset',async()=>{
  const {run,calls}=fixture({reserveUrl:'https://custom.example/status'});await run(false);
  const actions=calls.map(c=>c[0]);
  assert.ok(actions.indexOf('probe')<actions.indexOf('flash'));
  assert.ok(actions.indexOf('preset')<actions.indexOf('reserve'));
  assert.ok(actions.indexOf('reserve')<actions.lastIndexOf('outcome'));
});
