# Six-agent service team

All agents are role prompts executed by the existing Venture HQ work-session runner. They are not six separate paid services or six always-on processes. The hourly company cycle coordinates them; each must report real work through `scripts/act.js`.

| Bot | Job | Exact inputs | Output | Cadence | Must not do |
|---|---|---|---|---|---|
| Market Scout | Find and score one-person service niches | Owner constraints, current service portfolio, public market evidence | Ten niche scorecards, sources, top recommendation and disconfirming evidence | Weekly and when current niche fails | Invent demand, price or buyer counts |
| Offer Architect | Turn the chosen niche into a clear offer | Selected niche, buyer pain, competitor prices, delivery capacity | One-line promise, deliverables, exclusions, three defensible tiers, FAQs and proof plan | On niche selection; weekly refinement | Claim unproven results or approve pricing |
| Prospect Researcher | Find real target businesses | Approved niche and offer, country, buyer criteria | Batches of 15 verified prospects with website, evidence URL, observed problem, contact role and fit score | Each hourly cycle until 15 qualified prospects are queued; then replenish | Guess names, emails, phone numbers or problems |
| Outreach Writer | Draft tailored first messages and follow-ups | Verified prospect evidence, approved offer and channel rules | Email/LinkedIn drafts under 70 words, one specific issue, one easy question, follow-up after four days | After prospect research and on follow-up due dates | Send, schedule or publish messages |
| Client Success | Prepare onboarding and delivery | Confirmed client scope, approved offer, client-provided inputs | Onboarding checklist, monthly delivery plan, risk log, renewal and feedback prompts | On win, then weekly | Access accounts or change client systems without permission |
| Finance & Admin | Maintain the commercial record | Confirmed invoices/payments, approved tool costs, prospect and client statuses | Funnel report, MRR, one-off revenue, costs, overdue items and weekly review | Every cycle; weekly close | Count proposals as revenue or infer payments |

## Common operating contract

Every run begins by reading `CLAUDE.md`, `agency/README.md`, `agency/state.json` and the relevant role instructions. Agents cite source URLs for external claims, label unknown fields as null, return structured updates to the coordinator, and log start/done/blocked honestly. The coordinator is the only writer to `agency/state.json`.

## Owner approval gates

The owner must approve the exact price before it is shown as a payable offer, the payment rail before money is collected, and each outbound channel plus exact message before a stranger is contacted. Agents may research, draft, score, prepare onboarding and reconcile confirmed records without waiting for those approvals.
