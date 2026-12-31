import { expect, type Page } from '@playwright/test';

/** The staging-only email and password sign-in (the live site signs in with Google or a magic link). */
export class SignInPage {
  constructor(private readonly page: Page) {}

  /** A test account that has not agreed yet (or not to this version) does so once, as a person would. */
  private async agree(): Promise<void> {
    const gate = this.page.locator('.gate');
    await this.page.locator('.gate, .who-name').first().waitFor();
    if (!await gate.isVisible()) return;
    const fill = async (label: string, value: string) => { const box = gate.getByLabel(label); if (await box.count() && !await box.inputValue()) await box.fill(value); };
    await fill('First name', 'Test');
    await fill('Last name', 'Account');
    await fill('Date of birth', '1990-01-01');
    await fill('Mobile', '0400 000 000');
    await gate.getByRole('button', { name: /^Agree and/ }).click();
  }

  async signIn(email: string, password: string): Promise<void> {
    if (!password) throw new Error(`No password for ${email}: set TEST_*_PASSWORD (GitHub Actions secrets in CI)`);
    await this.page.goto('/signin');                                        // (/ is the public landing page when signed out)
    await this.page.locator('#login-email, .who').first().waitFor();
    await expect(this.page.locator('#pw-email'), 'the test sign-in is on this site (PASSWORD_LOGIN=1 on the staging build)').toBeVisible();
    await this.page.locator('#pw-email').fill(email);
    // Not fill(): Playwright writes what is typed into the report's step names, and a public repo's reports can be downloaded.
    await this.page.locator('#pw-password').evaluate((el: HTMLInputElement, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, password);
    await this.page.locator('#pw-submit').click();
    await this.agree();
    await expect(this.page.locator('.who-name')).toBeVisible();
  }
}
