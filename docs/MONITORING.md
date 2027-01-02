# Is Square Ump there? The five-minute check

`ops/uptime/worker.js`: a Cloudflare Worker that looks at Square Ump from outside every five minutes and tells Healthchecks.io when all is well. **Nothing is set up by the code:** the steps below are the owner's. The nightly backup keeps its own monitor (README, "Backups") and neither depends on the other.

## 1. What it looks at

| | Asked | Good only when |
|---|---|---|
| The app | the first page and `/version.json` on www | it is the app's page, and names a version |
| An association's address | its first page | the page carries that association's own address |
| The database | `association_site`, which any visitor may ask | it is that association |
| Signing in | the sign-in service's own health page | it names itself. No code is asked for and nobody signs in |

An error page that says "200 OK" is not good, nor is a redirect, nor no answer in 8 seconds. What failed is asked once more after 20 seconds. It writes nothing, signs nobody in, reads no personal details, and passes on only which part failed and how.

## 2. When somebody is told

It reports *well*, or stays silent. Healthchecks emails after 12 minutes of silence (period 5, grace 7), and again at the first *well*.

| What happens | Told |
|---|---|
| One request drops, or one look fails | no |
| A fault that stays | 7 to 12 minutes after it began |
| The check itself, or Cloudflare's clock, stops | 12 minutes after the last run |
| All is well again | at the next look, within 5 minutes |

What was wrong is in the check's log on Healthchecks (Events), one line for each part.

## 3. What it uses

For a month of 31 days: 8,928 runs, each 5 reads and 1 signal.

| | A day | Free allowance | |
|---|---|---|---|
| Worker runs | 288 | 100,000 requests a day for the account, shared with Pages Functions | 0.3% |
| Pages Functions (the two first pages) | 576 | the same 100,000 | 0.6% |
| Requests out of one run | 6, at most 15 when something fails | 50 | |
| Cron triggers | 1 | 5 for the account | look how many are in use |
| Database and sign-in reads | 576, about 1 MB | no limit on requests | |
| Healthchecks | 1 more check | 20 | the backup uses 1 |

Cost: none, while the account stays inside those allowances. On 2 January 2027 they were read from the services' own pages; look again before switching on.

## 4. Switching it on (the owner, about 10 minutes)

1. **Healthchecks:** Add Check, name `Square Ump availability`, schedule *Simple*, period **5 minutes**, grace **7 minutes**. Copy its address. Under Integrations the same email as the backup's check.
2. **Cloudflare:** Workers & Pages, Create, Worker, name `square-ump-uptime`. Edit code: replace everything with `ops/uptime/worker.js`, Deploy.
3. Its Settings, *Variables and Secrets*: text `APP`, `SITE`, `SITE_ID`, `API`, `API_KEY` as in `ops/uptime/wrangler.example.toml` (`API` and `API_KEY` are the two public values in `js/config.js`); and a **secret** `PING_URL` with the address from step 1. That address goes nowhere else: whoever has it can say "well".
4. Settings, *Domains & Routes*: turn **workers.dev** and **Preview URLs** off. It needs no address.
5. Settings, *Trigger Events*, Add, Cron Triggers: `*/5 * * * *`.
6. **Look:** within 15 minutes the check on Healthchecks is green with a line *all well* every 5 minutes.
7. **See it fail once:** change `SITE_ID` to a wrong word. Within about 12 minutes an email comes and the log says `database: not the association asked for`. Put it back: a second email within 5 minutes.

## 5. Switching it off, or back

Cloudflare: remove the Cron Trigger (or delete the Worker). Healthchecks: *Pause* first, or an email follows. The app is not touched by either. Before planned work, *Pause* the check; it starts again at the next signal.

Another association's address: change `SITE` and `SITE_ID`. A new public key: change `API_KEY` too, or the check reports the database.
