import { expect, test } from '@playwright/test';

const base = process.env.LANDING_QA_URL || 'http://127.0.0.1:4173';
for (const width of [390, 1440]) {
  for (const [path, title] of [['/', 'Smart3AI | Portfolio SaaS Multitenant con SSO'],
    ['/isosmart.html', 'IsoSmart | Producto de Smart3AI']]) {
    test(`${path} renders at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route('https://fonts.*/**', route => route.abort());
      await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveTitle(title);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('link[href^="/static/landing.css"]')).toHaveCount(1);
    });
  }
}
