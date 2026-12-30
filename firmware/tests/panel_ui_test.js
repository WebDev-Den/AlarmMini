// Run with node firmware/tests/panel_ui_test.js [optional screenshot directory].
// No server, network, real credentials or device required. Reuse installer test tooling.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('../../vercel/node_modules/playwright');
const read = name => fs.readFileSync(path.resolve(__dirname, '../work_data', name), 'utf8');
const out = process.argv[2];
const errors = [];
async function shot(page, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (out) await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true });
}
async function fixture(browser, routes) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(4000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const handler = url.origin === 'http://panel.test' && routes[url.pathname];
    if (!handler) { errors.push(url.pathname); return route.abort(); }
    const result = handler(route.request());
    return result ? route.fulfill(result) : route.abort();
  });
  await page.goto('http://panel.test/');
  return page;
}
function portal(manual) {
  const src = read('../src/startup.h');
  const embedded = execFileSync('python', [path.resolve(__dirname, '../scripts/prepare_i18n.py')], { encoding:'utf8' });
  const script = src.match(/R"portaljs\((<script>[\s\S]*?<\/script>)\)portaljs"/)[1];
  const fragment = src.split('static void _sendProvisionPage')[1].split('#endif')[0].split('#else')[manual ? 0 : 1];
  let html = '';
  for (const m of fragment.matchAll(/(?:server.sendContent\(|page \+= )(?:F\(((?:"(?:[^"\\]|\\.)*"\s*)+)\)|R"rawliteral\(([\s\S]*?)\)rawliteral"|(_htmlEscape\([^;]+|savedSsid))\)?;/g)) {
    html += m[1] ? JSON.parse(m[1].replace(/"\s+"/g, '')) : m[2] ?? (m[3] === 'savedSsid' ? (manual ? 'Previous' : '') : 'AlarmMap-Setup-DEMO');
  }
  return html + embedded + script + '</main></body></html>';
}
async function setup(browser, manual) {
  const state = { ok:true, apSsid:'AlarmMap-Setup-DEMO', apIp:'192.168.4.1', connecting:false };
  const posts = [];
  const page = await fixture(browser, {
    '/': () => ({ body:portal(manual), contentType:'text/html; charset=utf-8' }),
    '/api/provision/status': () => ({ json:state }),
    '/api/provision/networks': () => ({ json:{ok:true, networks:[{ssid:' Home ',rssi:-45,auth:'WPA2'}, {ssid:'Studio',rssi:-69,auth:'WPA2'}]} }),
    '/api/provision/wifi': req => { posts.push(req.postDataJSON()); state.connecting = true; return {status:202, json:{ok:true,saved:false,connecting:true}}; },
  });
  assert.equal(await page.locator('#f').count(), 1);
  assert.equal(await page.locator('ol li').count(), 3, 'guided Wi-Fi setup');
  if (manual) {
    assert.equal(await page.inputValue('#ssid'), 'Previous');
    assert.match(await page.innerText('main'), /Зміна Wi-Fi/);
    await page.fill('#ssid',' Home ');
  } else await page.locator('.net').first().click();
  await shot(page, manual ? 'recovery-8266' : 'setup-c3');
  await page.fill('#password','sample-only');
  await page.click('[data-locale=en]');
  await page.click('#f button');
  await page.waitForSelector('#s.busy');
  assert.deepEqual(posts,[{ssid:' Home ', password:'sample-only'}]);
  assert.equal(await page.locator('li[aria-current=step]').innerText(),'Check');
  Object.assign(state,{connecting:false,error:'connect_timeout_or_bad_password'});
  await page.waitForSelector('#s.err');
  assert.match(await page.innerText('#s'), /SSID/);
  assert.equal(await page.getAttribute('ol li:first-child','aria-current'),'step');
  await page.click('#f button');
  Object.assign(state,{connecting:false,error:'',wifiConnected:true,saved:true,ip:'192.168.1.42'});
  await page.waitForSelector('#s.ok');
  assert.equal(await page.locator('li[aria-current=step]').innerText(),'Open panel');
  assert.ok(await page.isHidden('#f'));
  assert.match(await page.innerText('#s'),/192\.168\.1\.42/);
  await page.setViewportSize({width:320,height:640});
  await shot(page,'connected-'+(manual?'8266':'c3'));

  // The station can disconnect before the setup AP closes.
  Object.assign(state,{wifiConnected:false,ip:'0.0.0.0'});
  await page.waitForSelector('#s.busy');
  assert.ok(await page.isVisible('#f'), 'disconnect must restore the Wi-Fi form');
  assert.equal(await page.getAttribute('ol li:first-child','aria-current'),'step');
  assert.equal(await page.inputValue('#ssid'),' Home ');
  if (manual) await page.fill('#ssid','Studio');
  else {
    assert.ok(await page.isVisible('#scan'));
    assert.ok(await page.isVisible('#manual'));
    await page.click('.net[data-ssid="Studio"]');
  }
  const retry = page.waitForResponse('**/api/provision/wifi');
  await page.click('#f button');
  await retry;
  assert.deepEqual(posts[2],{ssid:'Studio',password:'sample-only'});
  assert.equal(await page.locator('li[aria-current=step]').innerText(),'Check');
  Object.assign(state,{connecting:false,wifiConnected:true,ip:'192.168.1.43'});
  await page.waitForSelector('#s.ok');
  assert.match(await page.innerText('#s'),/192\.168\.1\.43/);
  assert.ok(await page.isHidden('#f'));
  await page.close();
  console.log('PASS portal', manual ? 'ESP8266 recovery' : 'ESP32-C3 first setup');
}
async function dashboard(browser) {
  const info = { hostname:'alarmmini-demo', ip:'192.168.1.42', apSsid:'AlarmMap-Setup-DEMO', firmwareVersion:'2.1.8', maxLeds:27,
    regions:[...read('index.html').matchAll(/"UA-\d+": "([^"]+)"/g)].map(m => m[1]) };
  const health = { wifiConnected:true, internetConnected:true, mqttConnected:true, alertsSource:'mqtt', alertsFresh:true };
  const alerts = Array(25).fill(0);
  for (const index of [2,3,10,18]) alerts[index] = 1;
  alerts[6] = 4;
  const files = ['style.css','map.svg','favicon.svg','main.js','i18n.js','i18n-core.js','timezone-utils.js','timezones.js','locales/ua.json','locales/en.json'];
  const routes = {
    '/': () => ({ contentType:'text/html; charset=utf-8', body:read('index.html') }),
    ...Object.fromEntries(files.map(name => ['/'+name, () => ({path:path.resolve(__dirname,'../work_data',name)})])),
    '/api/session': () => ({json:{authenticated:true}}), '/api/info': () => ({json:info}),
    '/api/config': () => ({json:JSON.parse(read('config.example.json'))}),
    '/health': () => ({json:health}), '/api/alerts': () => ({json:alerts}),
    '/api/calibrate/led': () => ({json:{ok:true}}), '/api/calibrate/done': () => ({json:{ok:true}}),
  };
  const page = await fixture(browser,routes);
  await page.waitForSelector('#mapPreviewWrap svg');
  const poll = () => page.evaluate(() => updateAlertsOnWeb());
  await poll();
  assert.equal(await page.locator('#healthInternet').count(),1,'independent internet indicator');
  assert.equal(await page.locator('#mapPreviewWrap .map-region-alert').count(),5);
  const crimea = page.locator('#mapPreviewWrap #UA-43');
  assert.match(await crimea.getAttribute('class'),/map-region-clear/);
  await page.focus('[data-tab=overview]');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.tab),'wifi');
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.tab),'overview');
  assert.equal(await page.locator('#regionReadings li').count(),25);
  await page.locator('#mapPreviewWrap #UA-63').dispatchEvent('click');
  assert.match(await page.innerText('#readingDetail'),/Харківська область: Тривога/);
  health.alertsFresh = false;
  await poll();
  assert.match(await page.innerText('#readingDetail'),/Немає даних/);
  health.alertsFresh = true;
  await poll();
  await page.locator('#mapPreviewWrap #UA-63').dispatchEvent('click');
  await shot(page,'phone');
  await page.setViewportSize({width:1440,height:900});
  await shot(page,'desktop');
  // Compare the device's offline QR matrices, not just the presence of a canvas.
  const qr = require('../../vercel/node_modules/qrcode');
  for (const [version, length] of [[5,44],[5,84],[8,85],[8,152],[12,153],[12,287],[16,288],[16,450]]) {
    const text = 'a'.repeat(length);
    const expected = qr.create([{mode:'byte',data:text}], {version, errorCorrectionLevel:'M',maskPattern:0});
    const actual = await page.evaluate(text => typeof labelQr === 'function' ? labelQr(text).flat() : [], text);
    assert.equal(actual.length,expected.modules.data.length, 'offline label v'+version);
    assert.deepEqual(actual.map(Number), Array.from(expected.modules.data));
  }
  await page.click('[data-tab=label]');
  await shot(page,'labels');
  await page.click('[data-tab=overview]');
  await page.click('#wifiHelp');
  assert.match(await page.innerText('#tab-wifi'), /192.168.4.1/);
  assert.match(await page.innerText('#tab-wifi'), /AlarmMap-Setup-DEMO/);
  await shot(page,'wifi');
  await page.click('[data-tab=overview]');
  health.alertsSource = 'tryvoha'; alerts[24] = 1;
  await poll();
  assert.match(await crimea.getAttribute('class'),/unknown/,'no fresh reading for Crimea via Tryvoha');
  assert.match(await page.innerText('#healthMqtt'), /Tryvoha/);
  health.alertsSource = 'saved'; health.alertsFresh = false; health.internetConnected = false;
  await poll();
  assert.match(await page.innerText('#healthData'), /Застарілі/);
  assert.equal(await page.locator('#mapPreviewWrap .map-region-alert').count(),0);
  await page.click('.sidebar [data-locale=en]');
  await shot(page,'stale');
  assert.match(await page.innerText('#healthData'), /Stale/);
  health.alertsSource = 'http'; health.alertsFresh = true;
  await poll();
  assert.match(await crimea.getAttribute('class'),/map-region-alert/);
  // A new MQTT heartbeat may arrive immediately after the map request. Its
  // health must not turn an older, uninitialized map into a fresh all-clear.
  routes['/api/alerts'] = request => new URL(request.url()).searchParams.get('view') === 'map'
    ? {json:{...health, alertsFresh:false, alertsSource:'saved', states:Array(25).fill(0)}}
    : {json:Array(25).fill(0)};
  await poll();
  assert.match(await crimea.getAttribute('class'),/unknown/);
  assert.match(await page.innerText('#healthData'), /Stale/);
  routes['/api/alerts'] = () => ({json:{...health, alertsSource:'mqtt', states:alerts}});
  await poll();
  assert.match(await crimea.getAttribute('class'),/map-region-alert/);
  assert.match(await page.innerText('#healthMqtt'), /MQTT/);
  routes['/api/alerts'] = () => ({status:503,json:[]});
  await poll();
  assert.equal(await page.locator('#mapPreviewWrap .map-region-alert').count(),0);
  assert.match(await page.innerText('#healthData'), /unavailable/i);
  await page.setViewportSize({width:320,height:740});
  for (const tab of ['overview','wifi','colors','night','mqtt','system','label','calibration']) {
    await page.click(`[data-tab=${tab}]`);
    assert.equal(await page.getAttribute(`[data-tab=${tab}]`,'aria-current'),'page');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),tab);
    assert.doesNotMatch(await page.innerText('#tab-'+tab),/[А-Яа-яІіЇїЄє]/);
  }
  await page.click('#calStartBtn');
  await shot(page,'calibration');
  await page.click('#calCancelBtn');
  await page.click('[data-tab=mqtt]');
  assert.ok(await page.isVisible('#sourceTryvoha'));
  info.httpsFallback = false;
  routes['/api/config'] = () => ({json:{...JSON.parse(read('config.example.json')),fu:'https://reserve.test/map'}});
  await page.reload();
  await page.waitForSelector('#mapPreviewWrap svg', {state:'attached'});
  await page.click('[data-tab=mqtt]');
  assert.equal(await page.isVisible('#sourceTryvoha'), false);
  assert.doesNotMatch(await page.innerText('#tab-mqtt'), /Tryvoha/);
  assert.match(await page.innerText('#fallbackUrlHelp'), /HTTPS/);
  assert.match(await page.getAttribute('#fallbackUrl','placeholder'), /^http:\/\//);
  assert.equal(await page.inputValue('#fallbackUrl'), 'https://reserve.test/map');
  assert.doesNotMatch(await page.innerText('#tab-mqtt'), /[А-Яа-яІіЇїЄє]/);
  await page.evaluate(() => validateFallbackUrl());
  await page.fill('#fallbackUrl','https://other.test/map');
  await assert.rejects(page.evaluate(() => validateFallbackUrl()), /ESP8266:/);
  await page.fill('#fallbackUrl','http://reserve.test/map');
  await page.evaluate(() => validateFallbackUrl());
  await page.click('.sidebar [data-locale=ua]');
  assert.match(await page.innerText('#fallbackUrlHelp'), /не використовує HTTPS/);
  assert.match(await page.getAttribute('#fallbackUrl','placeholder'), /^http:\/\//);
  await page.close();
  console.log('PASS dashboard, status, source changes, failed polls, Wi-Fi guide, mobile tabs');
}
(async () => {
  if (out) fs.mkdirSync(out,{recursive:true});
  const browser = await chromium.launch({channel:'msedge'});
  try {
    console.log('Edge',browser.version());
    await dashboard(browser);
    for (const manual of [false,true]) await setup(browser,manual);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e => { console.error(e, errors); process.exitCode=1; });
