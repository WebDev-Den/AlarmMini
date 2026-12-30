import { test, expect } from '@playwright/test';

const release = { id: 1, name: 'v2.0.5', tag_name: 'v2.0.5', published_at: '2026-06-01T12:00:00Z', assets: ['esp32c3-firmware', 'esp32c3-littlefs', 'esp32c3-bootloader', 'esp32c3-partitions', 'esp32c3-boot-app0', 'esp8266-firmware', 'esp8266-littlefs'].map((name, id) => ({ id, name: `${name}.bin`, size: 1024, browser_download_url: `https://github.com/WebDev-Den/AlarmMini/releases/download/v2.0.5/${name}.bin` })) };

test.beforeEach(async ({ page }) => {
  await page.route('**/api/releases', route => route.fulfill({ json: [release] }));
});

test('safe default, explicit erase consent, and advanced settings stay out of the primary flow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/releases', route => route.fulfill({ json: [{...release,tag_name:'v2.1.8'}] }));
  await page.addInitScript(() => {
    const port = { readable: new ReadableStream(), writable: new WritableStream() };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port } });
  });
  await page.goto('/');
  await expect(page.locator('input[name=install-mode]').first()).toBeChecked();
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await expect(page.getByText('Редактор конфігурації', { exact: true })).not.toBeVisible();
  await page.getByRole('radio', { name: /Перше встановлення/ }).check();
  await page.locator('.next').click();
  await page.locator('[aria-labelledby=usb-title] .primary').click();
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await expect(page.locator('.flash-card')).toContainText('вручну');
  await page.getByRole('radio', {name:/ESP32-C3/}).check();
  await expect(page.getByRole('checkbox', { name: /Розумію/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Встановити AlarmMini' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /Розумію/ }).check();
  await expect(page.locator('.flash-primary')).toBeEnabled();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('checkbox', {name:/I understand/})).toBeChecked();
  await page.getByRole('button', { name: 'Українська' }).click();
  await page.getByRole('radio', {name:/ESP8266/}).check();
  await expect(page.getByRole('checkbox', {name:/Розумію/})).not.toBeChecked();
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await page.getByRole('checkbox', {name:/Розумію/}).check();
  await page.getByRole('button', {name: 'Назад'}).click();
  await page.getByRole('button', {name: 'Назад'}).click();
  await page.getByRole('radio', { name: /Оновити карту/ }).check();
  await page.getByRole('radio', { name: /Перше встановлення/ }).check();
  await page.locator('.next').click();
  await page.locator('[aria-labelledby=usb-title] .primary').click();
  await expect(page.getByRole('checkbox', { name: /Розумію/ })).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('unsupported browser explains how to continue and disables USB actions', async ({ page }) => {
  await page.addInitScript(() => { delete (Navigator.prototype as any).serial; });
  await page.goto('/');
  await expect(page.getByText('Для прошивання відкрий сайт на комп’ютері в Chrome або Edge.', { exact: true })).toBeVisible();
  await page.locator('.next').click();
  await expect(page.getByRole('button', { name: 'Підключити через USB' })).toBeDisabled();
  await expect(page.locator('.flash-primary')).toBeDisabled();
});

test('new-device defaults include six states and preconfigured service credentials', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/releases', route => route.fulfill({ json: [{...release,tag_name:'v2.1.2',name:'v2.1.2'}] }));
  await page.goto('/');
  await expect(page.locator('.new-device-preset')).not.toBeVisible();
  await page.getByRole('radio', {name:/Перше встановлення/}).check();
  await page.locator('.setup-options summary').click();
  const preset = page.getByRole('checkbox', {name:/Початкові налаштування AlarmMini/});
  await expect(preset).toBeChecked();
  await expect(page.getByRole('list', {name:'Кольори шести станів'}).getByRole('listitem')).toHaveCount(6);
  await expect(page.getByText('5 · Частково оранжевий', {exact:true})).toBeVisible();
  await expect(page.getByRole('link', {name:'Завантажити шаблон JSON'})).toHaveAttribute('download','');
  const response = await page.request.get('/profiles/ukrainealarm-air-6-states.json');
  expect(response.ok()).toBe(true);
  const config = await response.json();
  expect(Boolean(config.m.h && config.m.u && config.m.s)).toBe(true);
  expect(config.w).toEqual({s:'',p:''});
  expect(Boolean(new URL(config.fu).searchParams.get('token'))).toBe(true);
  expect(config.ft).toBe('');
  expect(Object.keys(config.sc)).toEqual(['2','3','4','5']);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/installer-preset-mobile.png',fullPage:true});
  await page.getByRole('radio', {name:/Оновити карту/}).check();
  await expect(page.locator('.new-device-preset')).not.toBeVisible();
  expect(errors).toEqual([]);
});

test('old firmware gives an actionable preset incompatibility before any USB write', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.release-summary')).toContainText('v2.0.5');
  await page.getByRole('radio', {name:/Перше встановлення/}).check();
  await expect(page.locator('.new-device-preset [role=alert]')).toContainText('2.1.0');
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await page.getByRole('checkbox',{name:/Початкові налаштування AlarmMini/}).uncheck();
  await expect(page.locator('.new-device-preset [role=alert]')).not.toBeVisible();
});

test('canceling the port chooser keeps update mode and permits retry', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => { throw new DOMException('No port selected', 'NotFoundError'); } } }));
  await page.goto('/');
  await page.locator('.next').click();
  await page.getByRole('button', {name: 'Підключити через USB'}).click();
  await expect(page.getByText(/Порт не вибрано/)).toBeVisible();
  await expect(page.locator('input[name=install-mode]').first()).toBeChecked();
  await expect(page.getByRole('button', { name: 'Підключити через USB' })).toBeEnabled();
});

test('release fetch failure has a working retry', async ({ page }) => {
  await page.route('**/api/releases', route => route.fulfill({ status: 502, json: { error: 'offline' } }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Спробувати ще раз' })).toBeVisible();
  await page.route('**/api/releases', route => route.fulfill({ json: [release] }));
  await page.getByRole('button', { name: 'Спробувати ще раз' }).click();
  await expect(page.locator('.release-summary')).toContainText('v2.0.5');
});

test('mobile layout remains inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 844 });
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.release-summary')).toContainText('v2.0.5');
  await page.locator('.reserve-settings summary').click();
  await page.locator('#install-fallback-url').fill('https://example.com/alerts.json');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/installer-mobile.png', fullPage: true });
});

test('USB Wi-Fi picker lists nearby networks without writing or reusing another password', async ({ page }) => {
  await page.addInitScript(() => {
    let rx: ReadableStreamDefaultController;
    const writes: string[] = (window as any).wifiWrites = [];
    const send = (data: object) => rx.enqueue(new TextEncoder().encode(JSON.stringify(data) + '\n'));
    const port: any = {
      async open() {
        this.readable = new ReadableStream({start(c) { rx = c; }});
        this.writable = new WritableStream({write(chunk) {
          const line = new TextDecoder().decode(chunk).trim();
          if (line === 'get:info') return send({event:'device_info', fw:'test', hostname:'demo', wifiScan:true});
          if (line === 'get:config') return send({event:'config', config:{w:{s:'Original',p:'demo-only'}}});
          if (line.startsWith('set:wifi ')) {
            writes.push(line);
            return send({status:'ACK',cmd:'set:wifi'});
          }
          const {cmd,id} = JSON.parse(line);
          if (cmd !== 'wifi_scan') return;
          if (id === 2) return send({status:'NACK',cmd,reason:'scan_rate_limited'});
          if (id === 3) return send({event:cmd,id,networks:[]});
          if (id === 4) return send({status:'NACK',cmd,reason:'unknown_cmd'});
          send({status:'ACK',cmd});
          send({event:cmd,id:id+1,networks:[]});
          (window as any).finishScan = () => send({event:cmd,id,networks:[
            {ssid:'Guest',rssi:-80,open:true}, {ssid:'',rssi:-30,open:true},
            {ssid:'Дім <2.4>',rssi:-45,open:false}, {ssid:'Guest',rssi:-65,open:true},
          ]});
        }});
      },
    };
    Object.defineProperty(navigator, 'serial', { value: {requestPort:async () => port} });
  });
  await page.goto('/');
  await page.locator('.next').click();
  await page.locator('[aria-labelledby=usb-title] .primary').click();
  await expect(page.locator('#flash-title')).toBeVisible();
  await page.locator('.advanced-settings > summary').click();
  const panel = page.locator('#network-panel');
  const scan = panel.getByRole('button',{name:'Знайти мережі'});
  await expect(scan).toBeEnabled({timeout:3000});
  await scan.click();
  await expect(panel.getByRole('button',{name:/Пошук/})).toBeDisabled();
  await expect(panel.getByRole('button',{name:/Зберегти Wi/})).toBeDisabled();
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await page.evaluate(() => (window as any).finishScan());
  const items = panel.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Дім <2.4>');
  await expect(items.last()).toContainText('Відкрита');
  const ssid = panel.getByRole('textbox',{name:/SSID/});
  await expect(ssid).toHaveValue('Original');
  await expect(panel.locator('input[type=password]')).toHaveValue('demo-only');
  await panel.screenshot({path:'test-results/usb-wifi.png'});
  await page.setViewportSize({width:360,height:800});
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await items.first().getByRole('button').click();
  await expect(ssid).toHaveValue('Дім <2.4>');
  await expect(panel.locator('input[type=password]')).toHaveValue('');
  expect(await page.evaluate(() => (window as any).wifiWrites)).toEqual([]);
  await scan.click();
  await expect(panel.getByRole('status')).toContainText('15 секунд');
  await scan.click();
  await expect(panel.getByRole('status')).toContainText('Мереж не знайдено');
  await scan.click();
  await expect(scan).toBeDisabled();
  await expect(panel.getByRole('status')).toContainText('вручну');
  await ssid.fill('Hidden');
  await panel.getByRole('button',{name:/Зберегти Wi/}).click();
  await expect.poll(() => page.evaluate(() => (window as any).wifiWrites)).toEqual(['set:wifi {"ssid":"Hidden","password":""}']);
});

test('missing board assets block flashing for that release', async ({ page }) => {
  await page.route('**/api/releases', route => route.fulfill({ json: [{ ...release, assets: release.assets.filter(asset => !asset.name.includes('esp8266')) }] }));
  await page.goto('/');
  await page.locator('.board-help summary').click();
  await page.getByRole('radio', { name: /ESP8266 Wemos/ }).check();
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await expect(page.locator('.next')).toBeDisabled();
  await expect(page.locator('.release-summary')).toContainText('ESP8266');
  await page.route('**/api/releases', route => route.fulfill({ json: [release] }));
  await page.getByRole('button', { name: 'Спробувати ще раз' }).click();
  await expect(page.locator('.next')).toBeEnabled();
});

test('a fresh backup failure never falls back to an older browser backup or starts writing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const config = {
      c: { d: { a: [255,0,0,255], c: [0,80,0,80] }, n: { a: [25,0,0,24], c: [0,0,0,0] } },
      n: { e: true, s: [22,0], x: [8,0], b: 150, p: [false,false] },
      z: { e: false, v: [80,30], r: [20] }, k: { e: true, i: [75,30] },
      o: { a: 60, p: 60, d: 2400, s: 100, c: 60 }, l: Array(27).fill(0),
      m: { h: '', p: 1883, t: '', u: '', s: '' }, w: { s: 'Test WiFi', p: 'sample-only' }, t: ['', '', ''], g: 0,
    };
    let controller: ReadableStreamDefaultController;
    const port: any = {
      readable: null, writable: null,
      async open() {
        this.readable = new ReadableStream({ start(c) { controller = c; } });
        this.writable = new WritableStream({ write(chunk) {
          const command = new TextDecoder().decode(chunk).trim();
          const data = command === 'get:info' ? { event: 'device_info', hostname: 'alarm-test', fw: '2.0.5', ip: '192.168.4.1' }
            : (window as any).failConfig ? { status: 'NACK', reason: 'unavailable' } : { event: 'config', config };
          controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + '\n'));
        } });
      },
      async close() { this.readable = null; this.writable = null; },
    };
    Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port } });
  });
  let assetRequests = 0;
  await page.route('**/api/release-asset?**', route => { assetRequests++; return route.abort(); });
  await page.goto('/');
  await page.locator('.reserve-settings summary').click();
  await page.locator('#install-fallback-url').fill('https://example.com/alerts.json');
  await page.locator('.next').click();
  await page.getByRole('button', {name: 'Підключити через USB'}).click();
  await expect(page.locator('#install-fallback-url')).toHaveValue('https://example.com/alerts.json');
  await expect(page.locator('#flash-title')).toBeVisible();
  await page.locator('.advanced-settings > summary').click();
  await expect(page.locator('#network-panel .wifi-message')).toContainText('не підтримує пошук');
  await expect(page.locator('input[name=advanced-wifi-ssid]')).toBeEditable();
  await page.locator('.advanced-settings > summary').click();
  await page.getByRole('button', {name: 'Назад'}).click();
  await page.getByRole('button', {name: 'Назад'}).click();
  await page.locator('#install-fallback-url').fill('');
  await page.locator('.next').click();
  await page.locator('[aria-labelledby=usb-title] .primary').click();
  await expect(page.getByText('Плату підключено, налаштування прочитано. Можна оновлювати.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Завантажити резервну копію налаштувань' })).toBeVisible();
  await page.getByRole('radio', {name:/ESP32-C3/}).check();
  await page.evaluate(() => { (window as any).failConfig = true; });
  await page.getByRole('button', { name: 'Оновити й зберегти налаштування' }).click();
  await expect(page.locator('.flash-card [role=alert]')).toContainText('Запис не розпочато');
  await expect(page.locator('input[name=install-mode]').first()).toBeChecked();
  expect(assetRequests).toBe(0);
  expect(errors).toEqual([]);
});
test('one step at a time, with keyboard navigation and no diagnostics in the way', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.release-summary')).toContainText(release.tag_name);
  await expect(page.locator('[aria-current=step]')).toContainText('Карта');
  expect(await page.locator('body').innerText()).not.toMatch(/MQTT|JSON|CP210x|CH340|API/);
  await expect(page.locator('#usb-title')).toBeHidden();
  await page.locator('.board-help summary').press('Enter');
  await page.getByRole('radio', {name: /ESP8266 Wemos/}).check();
  await page.getByRole('button', {name: 'Далі: підключення'}).press('Enter');
  await expect(page.locator('#usb-title')).toBeFocused();
  await expect(page.locator('[aria-current=step]')).toContainText('USB');
  await expect(page.locator('#choose-title')).toBeHidden();
  await expect(page.locator('.flash-primary')).toBeHidden();
  await page.getByRole('button', {name: 'Назад'}).click();
  await expect(page.locator('#choose-title')).toBeFocused();
  await expect(page.getByRole('radio', {name: /ESP8266 Wemos/})).toBeChecked();
});

test('a disconnected board cannot be erased using previous consent', async ({ page }) => {
  await page.route('**/api/releases', route => route.fulfill({ json: [{...release,tag_name:'v2.1.8'}] }));
  await page.addInitScript(() => {
    const port = {
      readable: new ReadableStream({ start(controller) {
        (window as any).unplug = () => controller.close();
      } }),
      writable: new WritableStream(),
    };
    Object.defineProperty(navigator, 'serial', {value:{requestPort:async () => port}});
  });
  await page.setViewportSize({width:320,height:740});
  await page.goto('/');
  await page.getByRole('radio', {name:/Перше встановлення/}).check();
  await page.locator('.next').click();
  await page.getByRole('button',{name:'Підключити через USB'}).click();
  await page.getByRole('radio', {name:/ESP32-C3/}).check();
  const consent = page.getByRole('checkbox',{name:/Розумію/});
  await consent.check();
  await expect(page.locator('.flash-primary')).toBeEnabled();
  await page.evaluate(() => (window as any).unplug());
  await expect(page.locator('.flash-primary')).toBeDisabled();
  await expect(consent).not.toBeChecked();
  await expect(page.locator('.flash-card [role=alert]')).toContainText('USB');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('board identification explains the connectors without showing service details', async ({ page }) => {
  await page.goto('/');
  await page.locator('.board-help summary').click({timeout:2500});
  await expect(page.locator('.board-help')).toContainText('USB-C');
  await expect(page.locator('.board-help')).toContainText('micro-USB');
  await page.getByRole('button', {name:'English'}).click();
  await expect(page.locator('.board-help')).toContainText('model');
  await expect(page.locator('.board-help')).not.toContainText('MQTT');
});
