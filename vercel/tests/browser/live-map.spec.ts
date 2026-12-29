import { expect, test } from '@playwright/test';

const url = 'https://tryvoha.online/api/v1/alerts';
const now = new Date('2026-04-10T13:35:00Z');
const alerts = [{ type: 'state', id: 4, level: 'red' }];
const valid = { updated_at: now, source_updated_at: now, active: 1, alerts, stale: false };

test('the same lit lamp changes cells with current readings, not on stale or missing data', async ({page}) => {
  await page.clock.install({time:now});
  let response = valid;
  let requests = 0;
  await page.route(url, route => {
    requests++;
    expect(route.request().headers().authorization).toBeUndefined();
    return route.fulfill({json:response,headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.goto('/');
  const map = page.locator('.product-shot canvas');
  await expect(map).toBeVisible();
  await expect(page.locator('.light-status')).toContainText('Дані');
  const colors = () => map.evaluate(el => {
    const ctx = (el as HTMLCanvasElement).getContext('2d')!;
    return [[290,261],[81,142],[549,424],[455,495]].map(([x,y]) => Array.from(ctx.getImageData(Math.round(x*1.4),Math.round(y*1.4),1,1).data));
  });
  await expect.poll(async () => (await colors())[2][3]).toBe(255);
  const [red, green, crimea, stand] = await colors();
  expect(red[0]).toBeGreaterThan(red[1]);
  expect(green[1]).toBeGreaterThan(green[0]);
  expect(crimea[0]).toBeGreaterThan(crimea[1] * 2);
  expect(crimea[0]).toBeGreaterThan(crimea[2] * 2);
  await page.locator('.light-details summary').click();
  await expect(page.locator('.light-details li')).toHaveCount(25);
  await expect(page.locator('.light-details li').last()).toContainText('АР Крим · Червоний за замовчуванням');
  response = {...valid,alerts:[{...alerts[0],id:8}] , source_updated_at:new Date(+now+30000)};
  await page.clock.fastForward(31000);
  await expect.poll(async () => (await colors())[0][0]).toBeLessThan(red[0]);
  expect((await colors())[3]).toEqual(stand);
  response = {...valid, stale:true, alerts:[],active:0};
  await page.clock.fastForward(32000);
  await expect(page.locator('.light-status')).toContainText('немає');
  expect((await colors())[1][2]).toBeGreaterThanOrEqual((await colors())[1][0]);
  expect((await colors())[2]).toEqual(crimea);
  await page.getByRole('button',{name:'English'}).click();
  await expect(page.locator('.light-details li').last()).toContainText('Red by default');
  await expect(page.locator('.light-details')).not.toContainText(/[А-Яа-яІіЇїЄє]/);
  expect(requests).toBeGreaterThanOrEqual(3);
});

test('Crimea stays red on initial network failure without reporting an alert', async ({page}) => {
  await page.route(url, route => route.abort('internetdisconnected'));
  await page.goto('/');
  await expect(page.locator('.light-status')).toContainText('Актуальних даних немає');
  const map = page.locator('.product-shot canvas');
  await expect.poll(() => map.evaluate((el: HTMLCanvasElement) => {
    const [r, g, b] = el.getContext('2d')!.getImageData(Math.round(549*1.4), Math.round(424*1.4), 1, 1).data;
    return r > 2 * Math.max(g, b);
  })).toBe(true);
  const box = (await map.boundingBox())!;
  await map.hover({position: {x: box.width * 549/850, y: box.height * 424/570}});
  await expect(page.locator('.cell-caption')).toHaveText('АР Крим · Червоний за замовчуванням');
  await page.locator('.light-details summary').click();
  await expect(page.locator('.light-details li').filter({hasText:'Немає даних'})).toHaveCount(24);
  await expect(page.locator('.light-details li').last().locator('i')).toHaveCSS('background-color', 'rgb(255, 22, 14)');
});

test('the lamp expires even when the next fetch hangs, without blocking the wizard', async ({page}) => {
  await page.clock.install({time:now});
  await page.route(url, route => route.fulfill({json:{...valid, source_updated_at: new Date(+now-78000)},headers:{'Access-Control-Allow-Origin':'*'}}));
  await page.goto('/');
  await expect(page.locator('.light-status')).toContainText('Дані');
  await page.clock.fastForward(13000);
  await expect(page.locator('.light-status')).toContainText('немає');
  await expect(page.locator('.next')).toBeVisible();
});
