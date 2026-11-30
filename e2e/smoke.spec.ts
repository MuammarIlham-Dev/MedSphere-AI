import { test, expect } from '@playwright/test';

test.describe('MedSphere AI public routes and PWA smoke suite', () => {
  test('renders landing page without console or page errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Create Health ID', exact: true }).first()).toBeVisible();
    await expect(page.getByText('Emergency pathways')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('navigates between login, password recovery, and registration pages', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign in' }).click();

    await page.goto('/reset');
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();

    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
  });

  test('redirects unauthenticated protected routes (/app/blood) to /login', async ({ page }) => {
    await page.goto('/app/blood');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  });

  test('serves offline fallback page without inline scripts, PWA manifest, and all icons cleanly', async ({ page, request }) => {
    const offlineHtmlRes = await request.get('/offline.html');
    expect(offlineHtmlRes.status()).toBe(200);
    const offlineHtml = await offlineHtmlRes.text();
    expect(offlineHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);

    const offlineJsRes = await request.get('/offline.js');
    expect(offlineJsRes.status()).toBe(200);

    await page.addInitScript(() => {
      window.localStorage.setItem(
        'medsphere_offline_medical_id_v1',
        JSON.stringify({
          digital_health_id: 'MSH-99887766',
          full_name: 'Nadia Rahman',
          blood_group: 'O+',
          allergies: ['Penicillin'],
          chronic_conditions: ['Asthma'],
          emergency_contacts: [{ name: 'Karim Rahman', phone: '+8801711000000', relation: 'Spouse' }],
          updated_at: '2026-11-29T00:00:00Z',
        }),
      );
    });

    await page.goto('/offline.html');
    await expect(page.getByRole('heading', { name: 'You are currently offline' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Retry connection' })).toHaveAttribute('href', '/app');
    await expect(page.getByText('MSH-99887766')).toBeVisible();
    await expect(page.getByText('Nadia Rahman')).toBeVisible();
    await expect(page.getByRole('link', { name: 'SMS SOS' })).toBeVisible();

    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as { icons?: Array<{ src: string }> };
    expect((manifest.icons ?? []).length).toBeGreaterThanOrEqual(3);

    for (const iconPath of ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/medsphere-logo.svg']) {
      const iconRes = await request.get(iconPath);
      expect(iconRes.status()).toBe(200);
    }
  });

  test('keeps live app working on reload after service worker activation and serves offline fallback only when offline', async ({ page, context }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'medsphere_offline_medical_id_v1',
        JSON.stringify({
          digital_health_id: 'MSH-99887766',
          full_name: 'Nadia Rahman',
          blood_group: 'O+',
          allergies: ['Penicillin'],
          chronic_conditions: ['Asthma'],
          emergency_contacts: [{ name: 'Karim Rahman', phone: '+8801711000000', relation: 'Spouse' }],
          updated_at: '2026-11-29T00:00:00Z',
        }),
      );
    });

    await page.goto('/');
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    // Reloading while online must serve the live app, never /offline.html
    await page.reload();
    await expect(page.getByRole('link', { name: 'Create Health ID', exact: true }).first()).toBeVisible();
    await expect(page.getByText('You are currently offline')).toHaveCount(0);

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.getByText('You are currently offline')).toHaveCount(0);

    // Going offline should trigger the SW navigation catch handler to serve /offline.html
    await context.setOffline(true);
    try {
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: 'You are currently offline' })).toBeVisible();
      await expect(page.getByText('MSH-99887766')).toBeVisible();
      await expect(page.getByText('Nadia Rahman')).toBeVisible();
      await expect(page.getByRole('link', { name: 'SMS SOS' })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});
