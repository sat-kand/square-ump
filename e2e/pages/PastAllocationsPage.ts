import { AppShell } from './AppShell';

/** Past allocations: the rounds already played. */
export class PastAllocationsPage extends AppShell {
  readonly rows = this.page.locator('.past-row');

  async open(): Promise<void> {
    await this.goTo('allocate/past');
    await this.rows.first().waitFor({ timeout: 30_000 });
  }

  async rowTexts(): Promise<string[]> {
    return (await this.rows.allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
  }
}
