import { test, type Page } from '@playwright/test';

/** How one press of a send button went, told apart even after the message on the page has gone. Times are from the press, in milliseconds. */
export type Outcome = 'saved' | 'saved, but slowly' | 'refused' | 'no answer: the connection was lost' | 'no answer in time' | 'never sent';
type Seen = { kind: 'sent' | 'answer' | 'lost' | 'message' | 'arrived'; at: number; status?: number; code?: string; text?: string };
export const SLOW = 5000;

/** From what was seen, in order. Only the first request counts: a second one never hides how the first went. */
export function outcomeOf(seen: Seen[]): Outcome {
  const sent = seen.find(s => s.kind === 'sent'); if (!sent) return 'never sent';
  const end = seen.find(s => s.kind === 'answer' || s.kind === 'lost'); if (!end) return 'no answer in time';
  if (end.kind === 'lost') return 'no answer: the connection was lost';
  if ((end.status ?? 500) >= 400) return 'refused';
  return end.at - sent.at > SLOW ? 'saved, but slowly' : 'saved';
}

/**
 * Watches one save of a page: path is the part of the address it is sent to. Start before the press. What it keeps has no names, answers or
 * addresses in it: only when things happened, the answer's status and code, and the app's own messages.
 */
export async function watchSend(page: Page, path: string) {
  const seen: Seen[] = []; const t0 = Date.now(); const at = () => Date.now() - t0;
  const ours = (r: { method(): string; url(): string }) => r.method() === 'POST' && new URL(r.url()).pathname.endsWith(path);
  page.on('request', r => { if (ours(r)) seen.push({ kind: 'sent', at: at() }); });
  page.on('requestfailed', r => { if (ours(r)) seen.push({ kind: 'lost', at: at(), text: r.failure()?.errorText.slice(0, 60) }); });
  // Written down the moment it comes; the reason in it is filled in once read.
  const reading: Promise<void>[] = [];
  page.on('response', r => { if (!ours(r.request())) return; const it: Seen = { kind: 'answer', at: at(), status: r.status() }; seen.push(it); if (r.status() >= 400) reading.push(r.json().then(b => { it.code = String(b?.code ?? '').slice(0, 12) || undefined; }, () => {})); });
  await page.exposeFunction('__said', (text: string) => { seen.push({ kind: 'message', at: at(), text: text.replace(/\S+@\S+/g, '(address)').slice(0, 160) }); });
  await page.evaluate(() => { const told = new WeakSet(); const look = () => document.querySelectorAll('.toast, .rep-failed:not([hidden])').forEach(t => { if (!told.has(t)) { told.add(t); (window as any).__said((t as HTMLElement).innerText); } }); new MutationObserver(look).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] }); look(); });
  return {
    seen, at,
    outcome: () => outcomeOf(seen),
    /** What is stored, asked separately, and when the page moved on: then the whole story as one line, kept with the report. */
    async tell(stored: boolean | null, shownAt: number | null): Promise<string> {
      await Promise.race([Promise.all(reading), new Promise(r => setTimeout(r, 2000))]);
      const line = [`Outcome: ${outcomeOf(seen)}.`, `Stored: ${stored === null ? 'could not be asked' : stored ? 'yes' : 'no'}.`, `Shown to the person: ${shownAt === null ? 'no' : `after ${shownAt} ms`}.`,
        ...[...seen].sort((a, b) => a.at - b.at).map(s => `${s.at} ms ${s.kind}${s.status ? ` ${s.status}` : ''}${s.code ? ` ${s.code}` : ''}${s.text ? ` "${s.text}"` : ''}`)].join(' | ');
      await test.info().attach('how the send went', { body: line, contentType: 'text/plain' }); return line;
    },
  };
}
