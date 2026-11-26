import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('customer discovers a product, reserves it, and pays in the sandbox', async ({page}) => {
  await page.goto('/');
  await expect(page.getByRole('heading',{level:1})).toContainText('Good finds.');
  await page.getByRole('button',{name:'Account',exact:true}).click();
  await page.getByRole('button',{name:'Create a customer account'}).click();
  await page.getByLabel('Email').fill(randomUUID()+'@example.test');
  await page.getByLabel('Password').fill('MarketDemo2026!');
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await page.getByRole('button',{name:'Tech',exact:true}).click();
  await page.getByRole('button',{name:/Halo Wireless Headphones/}).click();
  await page.getByRole('button',{name:'Add to bag'}).click();
  await page.getByLabel('Shipping address').fill('29 Demo Avenue, Test City');
  await page.getByRole('button',{name:'Reserve and continue'}).click();
  await expect(page.getByRole('heading',{name:'Your orders'})).toBeVisible();
  await page.getByRole('button',{name:/Pay .* in sandbox/}).click();
  await expect(page.getByText('paid',{exact:true})).toBeVisible();
});
