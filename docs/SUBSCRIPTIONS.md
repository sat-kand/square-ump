# Subscriptions and invoices, by hand

Built in migration 0086 (SUB-2). **Every association is free until a price has been agreed with it here, and nothing in this file has been used yet.** There is no payment service: you write the invoice in your own accounting program and write down here what matters to the app. All of it in the SQL editor, by the owner. Each price, invoice and change on production needs the owner's own word.

Amounts are in cents, as the association pays them. Whether GST is in them is for your accountant; the app only repeats the number.

**What is to be done today:** `select * from platform_subscriptions();` Look once a day while invoices are open. Nothing is emailed by itself.

## 1. The steps

| When | What you do | In the SQL editor |
|---|---|---|
| A pilot or trial | Say until when it is free | `select platform_trial('<id>', 'pilot', '2027-06-30', 'agreed by phone 3 Jan');` Nothing happens by itself on that day |
| At least 30 days before the first charge | Tell them the price in writing (A) | – |
| A Full Admin agrees in writing | Write it down: told on, agreed on, who (a role), price, `month` or `year`, first day | `select platform_agree('<id>', '2027-01-10', '2027-01-20', 'Full Admin, email of 20 Jan', 2000, 'month', '2027-03-01');` |
| Each period | Write and send the invoice (B), then write it down: number, issued, from, to, amount, due | `select platform_invoice('<id>', 'SU-001', '2027-03-01', '2027-03-01', '2027-03-31', 2000, '2027-03-15');` |
| 7 days before, and on the day | Remind them (C). Its Full Admins also see *Invoice … is due on …* in the app from 7 days before | – |
| The day after | Nothing to do: it is read-only from midnight, on its own clock. Tell them (D) | – |
| The money is there | Write it down. It is open again at once | `select platform_paid('<id>', 'SU-001', '2027-03-20');` |
| A payment bounced, or was the wrong one | Open the invoice again | `select platform_not_paid('<id>', 'SU-001', 'Bank returned it');` |
| The invoice was wrong | Cancel it and write another. An invoice is never changed or deleted | `select platform_void_invoice('<id>', 'SU-001', 'Wrong amount');` |
| Another price | Tell them again 30 days before, have it agreed again | `platform_agree(…)` with the new dates |
| They stop | Last day of what is paid, and why | `select platform_end_subscription('<id>', '2027-06-30', 'They wrote on 2 June');` Then decide: free, suspended or closed ([LEAVING.md](LEAVING.md)). Nothing happens by itself after a trial, a pilot or a cancellation: `platform_subscriptions()` lists them until you decide (the owner, 2 January 2027) |
| Money goes back. **There is no refund policy yet: it is settled, with a lawyer's look, before the first invoice** | Agree it with them; pay it back yourself; write it in the note of that invoice | `update invoices set note = 'Refunded $10 on 3 April' where association_id = '<id>' and number = 'SU-001';` |
| They say the invoice is wrong | While you look: cancel it, or write a later due day on a new one. Don't leave them read-only over a question | as above |
| Once a month | Compare with your accounts: every invoice there is here, and every payment | `select association_id, number, period_from, period_to, amount_cents, due_on, paid_on, void_on, note from invoices order by issued_on;` |

**The database refuses:** an invoice without an agreed price, notice shorter than 30 days, a charge for the time before the agreed first day or after the last, the same invoice number twice.

## 2. While an invoice is unpaid

Read-only from the day after the due day, with no days of grace, and never deleted for it (the owner, 26 December 2026). It starts at midnight on the association's own clock, also on a day the clock changes, and ends the moment the payment is written down. A suspension or a closing is not lifted by paying. Only Full Admins are told that an invoice is the reason.

| | While unpaid |
|---|---|
| Signing in, own profile and details | works: a person's account is not the association's |
| Seeing fixtures, appointments, availability, members, meetings, reports | works, as far as each could before |
| Statistics, past match reports | work |
| Public page | stays, without *Join* |
| Allocating, publishing, taking back a round | refused |
| Giving or changing availability | refused |
| **Pulling out of a published game** | works, with *I can't do this* or by answering *Not available* for that day (the owner, 2 January 2027). It takes them off the board, flags the game, shows on Allocate and sends the association its email if that is switched on. Only that day changes in their answers. Nobody can be put in their place until it is paid |
| The same in a **suspended** or closed association | refused, and the app asks them to contact the association |
| Joining, leaving, approving, changing members, admins or settings | refused |
| Sending or changing a match report, calling or answering a meeting, checking in | refused |
| Bringing in files, asking PlayHQ | refused |
| A Full Admin downloading the members list and reports | works: it only reads |
| A copy of everything, a person's deletion, closing | work: Oxley Tech does them ([LEAVING.md](LEAVING.md)) |
| Emails about earlier pull-outs | still go |
| Nightly jobs (automatic renewals, lapsed members) | go on, as in a suspended association |

## 3. Words to send

Change what is between ‹ ›. Send them from support@squareump.com.au to a Full Admin.

**A. The price, 30 days before**
> Hello ‹name›, Square Ump has been free for ‹association› so far. From ‹date, at least 30 days from now› it is $‹amount› a ‹month/year› for the whole association; umpires pay nothing. Nothing is charged for the time before. If you agree, please reply "agreed" with your role. If you would rather not go on, tell us before that day: you can take a copy of your records with you.

**B. With an invoice**
> Hello ‹name›, here is invoice ‹number› for ‹period›: $‹amount›, due on ‹date›. Please put the number on the payment.

**C. Seven days before, and on the day**
> Hello ‹name›, a reminder that invoice ‹number› ($‹amount›) is due on ‹date›. Without it Square Ump becomes read-only for ‹association› the day after: everyone can still see everything, but nothing can be changed. Umpires can still pull out of a game, and you would have to find another one yourself. If something is wrong with the invoice, tell us before then.

**D. The day after**
> Hello ‹name›, invoice ‹number› was due yesterday and we have not seen the payment, so ‹association› is read-only since today. Nothing is deleted. As soon as the payment is here it opens again at once. Umpires can still tell you in the app that they can't make a game; you will see it under Allocate, but you can't put anybody else on it there until then.

**E. Paid**
> Thank you, invoice ‹number› is paid and ‹association› is open.

**F. They stop**
> Hello ‹name›, we have noted that ‹association› stops on ‹date›. You can have a copy of your records, and each umpire keeps their account and their statistics. Would you like us to close the association, and who else of your committee can confirm it?
