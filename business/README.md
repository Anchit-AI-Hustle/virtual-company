# The business system

One Cloudflare Worker, one private D1 database, six agents and one queue.

| File | What it does |
|---|---|
| `schema.mjs` | Tables, numbered migrations, and the rules the database enforces itself |
| `agents.mjs` | The six agents, every kind of task with its required result, schedules, the 16 stage workflow |
| `engine.mjs` | One pass of the orchestrator: apply finished work, retry, escalate, start what is ready |
| `edge.mjs` | Tasks the scheduler does alone: ranking, proposals, invoices, reports, growth review, backup |
| `apply.mjs`, `rules.mjs` | Checks agent work, then turns it into records |
| `actions.mjs`, `crm.mjs`, `finance.mjs`, `api.mjs` | What the owner can do and see, behind sign-in |

## Who runs what

- Cloudflare calls the Worker every 5 minutes. That needs no Claude session, browser or computer.
- Research and writing wait in the queue for a Claude session (`RUNBOOK-daily.md` 3A). A session that
  is cut off loses its claim after 3 hours and the task goes back in the queue.
- `/api/biz/status` says when the scheduler last ran. The GitHub watchdog reads it every 15 minutes.

## Rules the database refuses to break

Approvals only from a signed-in owner. No message, offer or proposal moves on unless the approved text
is identical. No send after an opt-out, and at most 20 sends a day. Won needs an accepted proposal and
a confirmed payment. Delivered needs a passed check and evidence. The log cannot be edited.

Nothing is sent by the system: an approved message opens in the owner's own Gmail or LinkedIn, and
he marks it sent. Payments are recorded by hand with the bank or UPI reference. No email, LinkedIn
or payment service is connected.

## Changing the tables

Add a new list to `MIGRATIONS` in `schema.mjs`; never edit an old one. It is applied once, whole, on the
next request. Before a change that drops anything, download a backup from Access on `/business` and ask
the owner.

## Recovery

- Last 7 days: D1 Time Travel, `wrangler d1 time-travel restore virtual-company-business --timestamp <time>`.
- Older: a daily copy is kept for 30 days in the Worker's KV under `backup/<date>.json`.
  `node scripts/business-work.mjs restore backup.json` prints the SQL for a new, empty database.

## Tests

`npm run check` runs the rules on a real SQLite database. `node scripts/business-check.mjs` clicks through
every screen at 390, 820 and 1440 px and then a full client journey.
