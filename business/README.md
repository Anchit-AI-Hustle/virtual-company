# The business system

One Cloudflare Worker, one private D1 database, six agents and one queue.

| File | What it does |
|---|---|
| `schema.mjs` | Tables, numbered migrations, and the rules the database enforces itself |
| `agents.mjs` | The six agents, every kind of task with its required result, schedules, the 16 stage workflow |
| `engine.mjs` | One pass of the orchestrator: apply finished work, retry, escalate, start what is ready |
| `clock.mjs` | The five-minute alarm that runs the engine |
| `edge.mjs` | Tasks the scheduler does alone: ranking, proposals, invoices, reports, growth review, backup |
| `apply.mjs`, `rules.mjs` | Checks agent work, then turns it into records |
| `actions.mjs`, `crm.mjs`, `finance.mjs`, `api.mjs` | What the owner can do and see, behind sign-in |

## Who runs what

- `clock.mjs` sets its own alarm every 5 minutes, or 30 seconds after a pass that finished some work. That needs no Claude session, browser or computer, and
  no cron timer: the account's five free ones are taken. A clock that goes quiet is restarted by anyone
  opening HQ and by the watchdog every 15 minutes.
- Research and writing wait in the queue for a Claude session (`RUNBOOK-daily.md` 3A). A session that
  is cut off loses its claim after 3 hours and the task goes back in the queue.
- `/api/biz/status` says when the scheduler last ran. The GitHub watchdog reads it every 15 minutes.

## Rules the database refuses to break

Approvals only from an owner's sign-in. No message, offer or proposal moves on unless the approved text
is identical. No send after an opt-out, and at most 20 sends a day. Won needs an accepted proposal and
a confirmed payment. Delivered needs a passed check and evidence. The log cannot be edited.

These rules stop every screen, agent task and mistake. They do not stop someone with direct SQL access
to the database, because that person could write a sign-in row or drop a rule. A Claude session that uses the
Cloudflare D1 tool has that access, so runbook 3A allows it only the claim and submit statements, and
the daily records check looks for anything approved, sent or won without its proof. A session that can reach
HQ should use `/api/biz/agent/claim` and `/submit` with an agent key instead: that door can do nothing else.

Nothing is sent by the system: an approved message opens in the owner's own Gmail or LinkedIn, and
he marks it sent. Payments are recorded by hand with the bank or UPI reference. No email, LinkedIn
or payment service is connected.

## Public pages and enquiries

An approved offer gets a page at `/plans/<offer id>` once the owner also approves its exact words. Its form, and
anything a product site leaves in KV as `leads/<product>/<time>-<random>` (product, name, email, message, consent,
page, at), becomes a lead with a reminder to answer. Nothing else is kept, so deleting the company in the CRM deletes the person. One that cannot be read is kept for 90 days under `leads-unreadable/`.

## If the owner loses every signed-in device

A device stays signed in while it is used at least once in 90 days. If none is left: make a new key, put its SHA-256
in `bootstrap.mjs`, push, and open the new link once.

## Changing the tables

Add a new list to `MIGRATIONS` in `schema.mjs`; never edit an old one. It is applied once, whole, on the
next request. Before a change that drops anything, download a backup from Access on `/business` and ask
the owner.

## Recovery

- Last 7 days: D1 Time Travel, `wrangler d1 time-travel restore virtual-company-business --timestamp <time>`.
- Older: a daily copy is kept for 30 days in the Worker's KV as `backup/<date>.<part>-of-4.json`, written a few
  tables at a time. `node scripts/business-work.mjs restore <all four files>` prints the SQL for a new, empty database.

## Tests

`npm run check` runs the rules on a real SQLite database. `node scripts/business-check.mjs` clicks through
every screen at 390, 820 and 1440 px and then a full client journey.
