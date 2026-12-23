# Feature audit, 14 features

Written 23 Dec 2026. "Before" is the repository and live site on 22 Dec 2026, before the business system.
"Now" describes the code on main. The last column is a separate question: does it work on the live site?

A feature is called FULLY IMPLEMENTED AND VERIFIED only when it has done its job on the live site. "Live, not
used yet" means the code is running in production and passes its tests, but nothing real has gone through it,
because no message has been sent and there is no customer.

| Feature | Before | Now, on main | Evidence on main | Works in production |
|---|---|---|---|---|
| Opportunity discovery | PARTIALLY IMPLEMENTED: ten researched niches in one JSON file, seven score axes, no history or schedule | Ten or more sourced opportunities a cycle, ten weighted scores, link checks, history, comparison screen | Tests "fewer than 10", "scoring is reproducible", "dead links", "review 22" | Yes. Live cycle of 23 Dec: 10 opportunities scored, one picked by the scheduler |
| Offer creation | PARTIALLY IMPLEMENTED: one draft offer with one price | Three tiers, price sources, page copy, questions, templates, owner approval of the exact version | "three rising tiers", "cannot go live without the owner", "rejected offer" | Yes. Three plans and page copy written, waiting for the owner to approve the exact version |
| Six agents | PARTIALLY IMPLEMENTED: role descriptions run by a scheduled session, no required results or metrics | Every job has a required result, memory, limits, retries, log and metrics | "all six agents and every job", "cannot hand in work for another agent" | Partly. Market Scout, Offer Architect, Prospect Researcher and Outreach Writer have done live work. Client Success and Finance have had nothing to do yet |
| Orchestration | IMPLEMENTED BUT NOT INTEGRATED: a file-based check, no queue | Persistent queue, dependencies, parallel claims, retry, escalation, 16 stage view | "later stages start by themselves", "two workers never get the same task" | Yes. Research to drafts ran in order on the live queue, each step opened by the scheduler |
| Daily routine | PARTIALLY IMPLEMENTED: a morning report file | Morning review, approvals, Friday review and Monday plan on /business | "dates: India time schedules", browser check | Partly. Live, with real approvals waiting. The first Friday review and Monday plan have not come round yet |
| Prospect research | PARTIALLY IMPLEMENTED: 15 businesses in a public file, no contacts or duplicate check | Batches of exactly 15, evidence for each, duplicates refused, ranking, filters, export | "a batch is exactly 15", "a website stays down" | Yes. 15 real businesses, all 15 websites answered the live check, 14 qualified |
| Outreach | NOT IMPLEMENTED | Five messages per business under 70 words, 4 day follow-up, exact-text approval, opt-out, 20 a day | "messages over the limit", "nothing leaves without approval", "an opt-out stops everything" | Partly. 70 drafts for 14 businesses wait for approval, none sent. Sending is by the owner's own hand in Gmail or LinkedIn |
| CRM | NOT IMPLEMENTED | All 14 record types, list and board, customer page, merge, import, export, history, roles | "create, read, update, delete", "duplicates are found and merged", "import reports bad rows" | Partly. Holds the live companies and deals. Editing, merging and import are tested, not yet used on live records |
| Client success | NOT IMPLEMENTED | Workspace, onboarding, plan, monthly work, quality check, delivery evidence, renewals | "from reply to paid client to proven delivery", "the next month is planned", "review 11" | Live, not used yet |
| Finance | PARTIALLY IMPLEMENTED: a cost ledger | Forecast, contracted, invoiced and collected kept apart, MRR, churn, costs, profit | "money: forecast, contracted", "review 12", "review 16", "review 17" | Live, not used yet: nothing collected. Payments are typed in with a bank reference |
| Growth engine | NOT IMPLEMENTED | Waits for enough data, then files ideas that go back to the right agent once accepted | "growth waits for enough data", "accepting a price idea" | Live, not used yet: it needs sent messages and replies to learn from |
| Security | PARTIALLY IMPLEMENTED: one passcode for answers | One-use sign-in link, roles, cross-site checks, rate limits, approvals enforced in the database | "no session, wrong link", "the agent door", "cannot go live without the owner, even from raw SQL" | Yes. The owner signed in with the one-use link; signed-out visitors see only the sign-in screen |
| Persistence | IMPLEMENTED BUT NOT WORKING: answers were saved where the agents did not look | Private database, daily backup, tested restore | "state survives a restart", "a backup can be restored" | Yes. The live database has kept its state through several releases |
| Deployment | IMPLEMENTED BUT NOT WORKING: every Cloudflare build since 11 Dec failed | Code builds and runs in Cloudflare's own runtime locally | `wrangler deploy --dry-run`, `wrangler dev` | Yes. Cloudflare builds main, and the live sites check opens it at 390, 820 and 1440 px |

## Why nothing went live from 11 to 23 Dec

Cloudflare's production branch was still `cf-api-handlers`, the branch used on 11 Dec. Every push to main was
treated as a preview, and the preview commands write an old stub over `wrangler.jsonc` and stop with "missing a
`previews` block". The production commands (`node scripts/build-hq.js`, then `wrangler deploy`) are already right.

The owner approved the fix on 23 Dec: the production branch is now `main` and preview builds are off, which also
saves the free build minutes. Never put a deploy command in the preview settings: every test branch would
then go live. (The first version of this page blamed the commands. That was corrected after reading the settings.)

## The clock

The account's five free cron timers were already used by other projects, so HQ's timer was refused and nothing ran
until 23 Dec, 5:39 PM India time. HQ now keeps its own clock (`business/clock.mjs`): every five minutes, and 30
seconds after a step that produced work. It needs no session, browser or computer to be open.

## Known limits

- Someone with direct SQL access to the database could get around the approval rules. See `business/README.md`.
- Email, LinkedIn and payment services are not connected, and the screens say so.
- Research and writing need Claude sessions. When the plan's usage limit is reached they wait in the queue;
  schedules, invoices, reminders, reports and backups carry on.
- `hq/api/` holds the old Vercel handlers. Nothing on the live site uses them; two tests still do.
