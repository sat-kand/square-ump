import { expect, type Page } from '@playwright/test';

/** The staging-only email and password sign-in (the live site signs in with Google or a magic link). */
export class SignInPage {
  constructor(private readonly page: Page) {}

  async signIn(email: string, password: string): Promise<void> {
    if (!password) throw new Error(`No password for ${email}: set TEST_*_PASSWORD (GitHub Actions secrets in CI)`);
    await this.page.goto('/signin');                                        // (/ is the public landing page when signed out)
    await this.page.locator('#login-email, .who').first().waitFor();
    await expect(this.page.locator('#pw-email'), 'the test sign-in is on this site (PASSWORD_LOGIN=1 on the staging build)').toBeVisible();
    await this.page.locator('#pw-email').fill(email);
    // Not fill(): Playwright writes what is typed into the report's step names, and a public repo's reports can be downloaded.
    await this.page.locator('#pw-password').evaluate((el: HTMLInputElement, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, password);
    await this.page.locator('#pw-submit').click();
    await expect(this.page.locator('.who-name')).toBeVisible();
  }
}
