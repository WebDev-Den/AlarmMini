import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

const code = readFileSync(new URL('../app/installer.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(code, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const installer = await import(`data:text/javascript;base64,${Buffer.from(js.replace('"esptool-js"', JSON.stringify(import.meta.resolve('esptool-js')))).toString('base64')}`);

// Exercise the installed esptool-js with a Web Serial double, not a mocked chip name.
// Identical bridge descriptors, different READ_REG responses. No firmware required.
function romPort(magic, bootChunks = [Uint8Array.of(10)]) {
  let input;
  const commands = [];
  const signals = [];
  return {
    commands, signals, readable: null, writable: null,
    getInfo: () => ({usbVendorId: 0x1a86, usbProductId: 0x7523}),
    async open({baudRate}) {
      assert.equal(baudRate, 115200);
      this.readable = new ReadableStream({
        start(controller) { input = controller; for (const chunk of bootChunks) input.enqueue(chunk); },
        cancel: () => { this.readable = null; },
      });
      this.writable = new WritableStream({write(packet) {
        const op = packet[2];
        commands.push(op);
        const value = op === 0x08 ? 1 : magic;
        const response = Uint8Array.of(0xc0, 1, op, 2, 0, value, value >>> 8, value >>> 16, value >>> 24, 0, 0, 0xc0);
        for (let i = 0; i < (op === 0x08 ? 8 : 1); ++i) input.enqueue(response);
      }});
    },
    async setSignals(state) { signals.push(state); },
    async close() { this.readable = this.writable = null; },
  };
}

for (const [magic, board] of [[0x6921506f, 'esp32c3'], [0xfff0c101, 'esp8266'], [0x09, 'unsupported'], [0xdeadbeef, 'unsupported']]) {
  test(`read-only identification: ${magic.toString(16)} → ${board}`, async () => {
    const port = romPort(magic);
    assert.equal(await installer.detectBoard(port), board);
    assert.deepEqual(port.commands, [0x08, 0x0a], 'only SYNC and READ_REG');
    assert.equal(port.signals.filter(x => x.requestToSend !== undefined).at(-1).requestToSend, false);
    assert.equal(port.writable, null);
    assert.equal(port.readable, null);
  });
}

test('a fragmented boot banner cannot bury the first ROM sync reply', async () => {
  const chunks = Array.from(new TextEncoder().encode('ESP-ROM: boot:0x5\r\nwaiting for download\r\n'), b => Uint8Array.of(b));
  const port = romPort(0x6921506f, chunks);
  assert.equal(await installer.detectBoard(port), 'esp32c3');
  assert.deepEqual(port.commands, [8, 10]);
});

test('probe does not trace bytes or disturb the application reader', async t => {
  const port = romPort(0xfff0c101);
  const log = t.mock.method(console, 'log', () => {});
  await installer.detectBoard(port);
  assert.equal(log.mock.callCount(), 0);
  await port.open({baudRate:115200});
  await assert.rejects(installer.detectBoard(port));
  assert.ok(port.readable);
});

test('failed sync permits manual fallback, never an assumed family', async () => {
  const port = romPort(0x6921506f);
  port.setSignals = async () => { throw new Error('no control lines'); };
  assert.equal(await installer.detectBoard(port), 'unknown');
  assert.equal(port.readable, null);
  assert.equal(port.writable, null);
});

test('no ambiguous or unsupported manifest can reach the flasher, even with erase consent', async () => {
  let calls = 0;
  for (const families of [[], ['ESP32'], ['ESP32-C3','ESP8266']]) {
    const builds = families.map(chipFamily => ({chipFamily, parts: [{path:'test',offset:0}]}));
    await assert.rejects(installer.writeFirmware({}, {builds}, '', true, () => {}, async emit => {
      calls++;
      emit({state:'finished'});
    }));
  }
  assert.equal(calls, 0);
});

const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
function pageCode(from, until) {
  const source = page.slice(page.indexOf(from), page.indexOf(until, page.indexOf(from)));
  return ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
}

async function review({fresh, detected, manual = null, missing = '', extra = ''}) {
  const calls = [];
  const port = {setSignals() {}};
  const context = vm.createContext({
    manualBoardId:manual, detection:null, newDeviceMode:fresh, portRef:{current:port}, rememberedPortRef:{current:port},
    readerRef:{current:{}}, pendingRef:{current:null}, useMemo:calc=>calc(), window:{location:{origin:'https://example.test'}},
    releases:[{tag_name:'v2.1.8', assets:['esp32c3-firmware','esp32c3-littlefs','esp32c3-bootloader','esp32c3-boot_app0','esp32c3-partitions','esp8266-firmware','esp8266-littlefs']
      .filter(name=>name!==missing).concat(extra).map(name=>({name:`${name}.bin`,browser_download_url:`https://example.test/${name}.bin`}))}],
    setFlashOutcome(){}, setFlashStatus(){}, setStatus(){}, setPortState(){}, setFreshInstallConfirmed(){}, setProbing(){},
    setDetection:value=>{context.detection=value;}, setStep:step=>calls.push(step), isPortOpen:()=>true,
    ensureConnected:async request=>{calls.push(request?'open':'reopen'); context.portRef.current=port;},
    disconnectPort:async()=>{calls.push('release'); context.portRef.current=null;},
    detectBoard:async target=>{assert.equal(target,port); calls.push('probe'); return detected;},
    withBoardWait:async (_,action)=>action(), isSafeBackupConfig:()=>true, persistBackupConfig:()=>calls.push('backup'),
    applyConfigToUi(){}, updateInfoFromPayload(){}, sendAndWaitInternal:async command=>{calls.push(command);return {config:{},hostname:'same'};},
    useAirPreset:false, supportsMultiState:()=>true, locale:'ua', jsonLang:()=>null,
  });
  vm.runInContext(pageCode('  async function onConnectClick(', '  async function reconnectAfterFlash('), context);
  await context.onConnectClick();
  assert.equal(calls.at(-1),3);
  const result = vm.runInContext(pageCode('const BOARD_TARGETS:', 'const EMPTY_INFO:') + pageCode('function normalizeAssetName(', 'function formatBytes(') +
    pageCode('  const selectedRelease =', '  function appendLog(') + '\nmanifest', context);
  return {calls, build:result?.builds[0]};
}

test('update preserves initial backup before ROM reset and reviews corrected family and offsets', async () => {
  const {calls,build} = await review({fresh:false, detected:'esp8266', manual:'esp32c3'});
  assert.deepEqual(calls.slice(0,7), ['open','get:info','get:config','backup','release','probe','reopen']);
  assert.equal(build.chipFamily,'ESP8266');
  assert.deepEqual(Array.from(build.parts,p=>p.offset),[0,2097152]);
  assert.ok(build.parts.every(p=>p.path.includes('esp8266')));
});

test('blank board goes straight to detection, not UART config or automatic writing', async () => {
  const {calls,build} = await review({fresh:true, detected:'esp32c3'});
  assert.deepEqual(calls,['open','release','probe','reopen',3]);
  assert.equal(build.chipFamily,'ESP32-C3');
  assert.deepEqual(Array.from(build.parts,p=>p.offset),[0,32768,57344,65536,2686976]);
});

test('no default target, no manual override of unsupported chips, no cross-family asset fallback', async () => {
  assert.equal((await review({fresh:true, detected:'unknown'})).build,undefined);
  assert.equal((await review({fresh:true, detected:'unsupported',manual:'esp8266'})).build,undefined);
  assert.equal((await review({fresh:true, detected:'esp8266',missing:'esp8266-littlefs'})).build,undefined);
  assert.equal((await review({fresh:true, detected:'esp32c3',missing:'esp32c3-firmware',extra:'esp8266-firmware-1c310'})).build,undefined);
  assert.equal((await review({fresh:true, detected:'unknown',manual:'esp8266'})).build.chipFamily,'ESP8266');
});

test('installed ESP Web Tools rejects a swapped chip before download, erase and write', async () => {
  const source = readFileSync(new URL(import.meta.resolve('esp-web-tools/dist/flash.js')), 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const events = [], operations = [];
  const hardware = {
    Transport: class { async setRTS() {} async disconnect() { operations.push('closed'); } },
    ESPLoader: class {
      async main() { this.chip = {CHIP_NAME:'ESP8266'}; }
      async flashId() {}
      async after() {}
      async eraseFlash() { operations.push('erase'); }
      async writeFlash() { operations.push('write'); }
    },
  };
  const vendor = {};
  vm.runInNewContext(compiled, {exports:vendor, window:{}, fetch:()=>operations.push('fetch'),
    require:name=>name==='esptool-js' ? hardware : {sleep:async()=>{}}});
  const {build} = await review({fresh:true,detected:'esp32c3'});
  await assert.rejects(installer.writeFirmware({}, {builds:[build]}, '', true, event=>events.push(event.state), vendor.flash),/не збігається/);
  assert.deepEqual(events,['initializing','initializing','error']);
  assert.deepEqual(operations,['closed']);
});
