# One-person service revenue engine

This is a parallel, service-business lane inside Venture HQ. It follows the seven-step operating sequence from the owner's reference screenshots while reusing the existing company agents, evidence rules, approvals, zero-spend limit and reporting system. It does not replace the product-venture pipeline.

## Outcome

Build one focused, AI-assisted service offer and work towards 15 paying clients. Fifteen is a target, not a forecast or guarantee. Revenue, replies, clients and costs are reported only when supported by records.

## Seven-stage workflow

1. **Niche** - Research ten service-business options. Score buyer urgency, ability to pay, repeat need, proof of demand, delivery repeatability, search reach and delivery risk. Select one niche only when the evidence supports it. Record rejected options and sources.
2. **Offer** - Turn the selected niche into one measurable monthly offer. State the buyer, problem, deliverables, cadence, exclusions, proof, price and capacity. Use Starter, Standard and Premium only when each tier has a real scope and defensible price. Never promise outcomes that have not been demonstrated.
3. **Bot team** - Assign six bounded roles: Market Scout, Offer Architect, Prospect Researcher, Outreach Writer, Client Success and Finance & Admin. Each role has explicit inputs, outputs, cadence and approval boundaries in `BOTS.md`.
4. **Routine** - Agents prepare work overnight and during the hourly company cycle. The owner gets a 30-minute review routine: approve priorities, review evidence, approve any outbound communication, and inspect money and risks. No action requiring owner identity or login is automated.
5. **Outreach** - Research 15 real businesses at a time from public sources. Every prospect must have a verifiable company name, website, source URL, specific observed need, relevant contact role (not invented person), and a tailored first-message draft under 70 words. Rank by evidence-backed fit and ease of serving. Messages remain drafts until the owner approves the channel and exact copy.
6. **System** - Keep a single source of truth in `state.json`. Use `node scripts/agency.js validate` to check it and `node scripts/agency.js report` for the funnel, conversion and money summary. Track lead source, contact date, reply, offer, price, start date, recurring payment and tool costs.
7. **Clients and money** - Work the funnel towards 15 paying clients. A client counts only after a confirmed payment record. Record monthly recurring revenue separately from one-off revenue. Review the weakest funnel conversion each week and change one thing at a time.

## Prospect states

`researched -> draft_ready -> approved -> contacted -> replied -> qualified -> proposal_sent -> won`, with `lost` available from any active stage. The owner approval is required before `contacted`. A prospect can be marked `won` only with a start date, monthly amount and a payment evidence URL. Do not count verbal interest as a client or revenue.

## Commands

- `npm run agency:check` - validate state and print a current funnel report.
- `node scripts/agency.js validate` - validate schema, evidence and approval boundaries.
- `node scripts/agency.js report` - print counts, reply/conversion rates, confirmed MRR and costs.
- `node scripts/agency.js add-prospect '<JSON object>'` - add a researched prospect with source evidence.
- `node scripts/agency.js update-prospect <id> '<JSON patch>'` - update a prospect. The validator rejects contacted records without an approval reference and won records without payment evidence.

The JSON store is intentionally append/update based and single-writer. The agency coordinator owns it; parallel agents return structured findings and never edit the store concurrently.

## Non-negotiable boundaries

- Zero paid spend unless a separate owner-approved money request exists.
- No fabricated businesses, people, contact details, pain points, search volumes, prices, replies, clients or payments.
- No unsolicited messages, social posts or calls. Prepare drafts and prospect research only until the owner approves the exact action and channel.
- Never scrape private/personal data or infer a named contact. A role such as "Head of Operations" is acceptable when supported by a public company page.
- Never promise revenue or a minimum client count. Fifteen clients is a goal to work towards.
- Do not expose customer data in public logs or commits. Store only business contact information needed for an approved workflow.
- If no evidence or permission exists, mark the item blocked and continue with work that is allowed.
