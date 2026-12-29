import { test, expect } from '@playwright/test';

test('product page keeps ordering private and installation one click away', async ({page}) => {
  await page.goto('/');
  await page.getByRole('link', {name:'Про карту',exact:true}).click({timeout:3000});
  await expect(page).toHaveURL(/\/product$/);
  await expect(page.getByRole('heading',{level:1})).toContainText('AlarmMini');
  await expect(page.locator('main')).toContainText('27');
  await expect(page.locator('main')).toContainText('офіційні');
  for (const width of [320,390,768,1024,1366]) {
    await page.setViewportSize({width,height:850});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.getByRole('link',{name:'Як замовити'}).click();
  await expect(page.locator('#order')).toBeInViewport();
  await expect(page.locator('#order')).toContainText('гарантії');
  await expect(page.locator('#order input')).toHaveCount(0);
  await page.getByRole('button',{name:'English'}).click();
  await expect(page.locator('main')).not.toContainText(/[А-Яа-яЄєЇїІі]/);
  await expect(page.locator('a[href$="Quick_Start_UA_EN.pdf"]')).toBeVisible();
  await page.getByRole('link',{name:'Open installer'}).first().click();
  await expect(page.locator('.wizard')).toBeVisible();
});
