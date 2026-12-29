import { test, expect, type Page } from '@playwright/test';

async function blankBoard(page: Page, magic: number) {
  const names = ['esp32c3-firmware','esp32c3-littlefs','esp32c3-bootloader','esp32c3-partitions','esp32c3-boot_app0','esp8266-firmware','esp8266-littlefs'];
  const assets = names.map((name,id) => ({id, name:`${name}.bin`,size:1024,browser_download_url:`https://example.test/${name}.bin`}));
  await page.route('**/api/releases',route=>route.fulfill({json:[{tag_name:'v2.1.8',assets}]}));
  await page.addInitScript(value => {
    const operations: number[] = (window as any).operations = [];
    let input: ReadableStreamDefaultController;
    const port: any = {
      getInfo: () => ({usbVendorId:0x1a86,usbProductId:0x7523}),
      async setSignals() {},
      async open() {
        this.readable = new ReadableStream({
          start(c) { input = c; input.enqueue(Uint8Array.of(10)); },
          cancel: () => { this.readable = null; },
        });
        this.writable = new WritableStream({write(packet) {
          const op = packet[2];
          operations.push(op);
          const v = op === 8 ? 1 : value;
          const response = Uint8Array.of(0xc0,1,op,2,0,v,v>>>8,v>>>16,v>>>24,0,0,0xc0);
          for (let i=0; i<(op===8 ? 8 : 1); ++i) input.enqueue(response);
        }});
      },
      async close() { this.readable = this.writable = null; },
    };
    Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>port}});
  }, magic);
  await page.goto('/');
  await expect(page.locator('input[name=board]:checked')).toHaveCount(0);
  await page.getByRole('radio',{name:/Перше встановлення/}).check();
}

for (const [magic, family] of [[0x6921506f, 'ESP32-C3'],[0xfff0c101, 'ESP8266'],[9, 'unsupported']] as const) {
  test(`USB probe reviews ${family} without erasing or writing`, async ({page}) => {
    await blankBoard(page,magic);
    if (family === 'ESP8266') {
      await page.locator('.board-help summary').click();
      await page.getByRole('radio',{name:/ESP32-C3/}).check();
    }
    await page.locator('.next').click();
    await page.locator('[aria-labelledby=usb-title] .primary').click();
    await expect(page.locator('#flash-title')).toBeVisible();
    await expect(page.locator('.flash-primary')).toBeDisabled();
    expect(await page.evaluate(() => (window as any).operations)).toEqual([8,10]);
    if (family === 'unsupported') {
      await expect(page.locator('.flash-card [role=alert]')).toContainText('не підтримується');
      await expect(page.locator('.erase-confirm')).not.toBeVisible();
      return;
    }
    await expect(page.locator('.review')).toContainText(family);
    await expect(page.locator('.flash-card')).toContainText(/автоматично/i);
    if (family === 'ESP8266') await expect(page.locator('.flash-card')).toContainText('замість ESP32-C3');
    await page.getByRole('button',{name:'English'}).click();
    await expect(page.locator('.flash-card')).toContainText('automatically');
    await expect(page.locator('.erase-confirm input')).not.toBeChecked();
    await page.locator('.erase-confirm input').check();
    await expect(page.locator('.flash-primary')).toBeEnabled();
    expect(await page.evaluate(() => (window as any).operations)).toEqual([8,10]);
  });
}
