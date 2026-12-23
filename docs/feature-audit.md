# Feature audit, 14 features

Written 23 Dec 2026. "Before" is the repository and live site on 22 Dec 2026, before the business system.
"Now" describes the code on main. The last column is a separate question: does it work on the live site?

A feature is called FULLY IMPLEMENTED AND VERIFIED only when it works in production. None is yet, because
the live site still runs the copy from 11 Dec (see Deployment).

| Feature | Before | Now, on main | Evidence on main | Works in production |
|---|---|---|---|---|
| Opportunity discovery | PARTIALLY IMPLEMENTED: ten researched niches in one JSON file, seven score axes, no history or schedule | Ten or more sourced opportunities a cycle, ten weighted scores, link checks, history, comparison screen | Tests "fewer than 10", "scoring is reproducible", "dead links", "review 22" | No |
| Offer creation | PARTIALLY IMPLEMENTED: one draft offer with one price | Three tiers, price sources, page copy, questions, templates, owner approval of the exact version | "three rising tiers", "cannot go live without the owner", "rejected offer" | No |
| Six agents | PARTIALLY IMPLEMENTED: role descriptions run by a scheduled session, no required results or metrics | Every job has a required result, memory, limits, retries, log and metrics | "all six agents and every job", "cannot hand in work for another agent" | No |
| Orchestration | IMPLEMENTED BUT NOT INTEGRATED: a file-based check, no queue | Persistent queue, dependencies, parallel claims, retry, escalation, 16 stage view | "later stages start by themselves", "two workers never get the same task" | No |
| Daily routine | PARTIALLY IMPLEMENTED: a morning report file | Morning review, approvals, Friday review and Monday plan on /business | "dates: India time schedules", browser check | No |
| Prospect research | PARTIALLY IMPLEMENTED: 15 businesses in a public file, no contacts or duplicate check | Batches of exactly 15, evidence for each, duplicates refused, ranking, filters, export | "a batch is exactly 15", "a website stays down" | No |
| Outreach | NOT IMPLEMENTED | Five messages per business under 70 words, 4 day follow-up, exact-text approval, opt-out, 20 a day | "messages over the limit", "nothing leaves without approval", "an opt-out stops everything" | No. Sending is by the owner's own hand in Gmail or LinkedIn |
| CRM | NOT IMPLEMENTED | All 14 record types, list and board, customer page, merge, import, export, history, roles | "create, read, update, delete", "duplicates are found and merged", "import reports bad rows" | No |
| Client success | NOT IMPLEMENTED | Workspace, onboarding, plan, monthly work, quality check, delivery evidence, renewals | "from reply to paid client to proven delivery", "the next month is planned", "review 11" | No |
| Finance | PARTIALLY IMPLEMENTED: a cost ledger | Forecast, contracted, invoiced and collected kept apart, MRR, churn, costs, profit | "money: forecast, contracted", "review 12", "review 16", "review 17" | No. Payments are typed in with a bank reference |
| Growth engine | NOT IMPLEMENTED | Waits for enough data, then files ideas that go back to the right agent once accepted | "growth waits for enough data", "accepting a price idea" | No |
| Security | PARTIALLY IMPLEMENTED: one passcode for answers | One-use sign-in link, roles, cross-site checks, rate limits, approvals enforced in the database | "no session, wrong link", "the agent door", "cannot go live without the owner, even from raw SQL" | No |
| Persistence | IMPLEMENTED BUT NOT WORKING: answers were saved where the agents did not look | Private database, daily backup, tested restore | "state survives a restart", "a backup can be restored" | No |
| Deployment | IMPLEMENTED BUT NOT WORKING: every Cloudflare build since 11 Dec failed | Code builds and runs in Cloudflare's own runtime locally | `wrangler deploy --dry-run`, `wrangler dev` | No |

## Why nothing went live from 11 to 23 Dec

Cloudflare's production branch was still `cf-api-handlers`, the branch used on 11 Dec. Every push to main was
treated as a preview, and the preview commands write an old stub over `wrangler.jsonc` and stop with "missing a
`previews` block". The production commands (`node scripts/build-hq.js`, then `wrangler deploy`) are already right.

The owner approved the fix on 23 Dec: the production branch is now `main` and preview builds are off, which also
saves the free build minutes. Never put a deploy command in the preview settings: every test branch would
then go live. (The first version of this page blamed the commands. That was corrected after reading the settings.)

## Known limits

- Someone with direct SQL access to the database could get around the approval rules. See `business/README.md`.
- Email, LinkedIn and payment services are not connected, and the screens say so.
- Research and writing need Claude sessions. When the plan's usage limit is reached they wait in the queue;
  schedules, invoices, reminders, reports and backups carry on.
- `hq/api/` holds the old Vercel handlers. Nothing on the live site uses them; two tests still do.
