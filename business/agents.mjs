// The six agents: what each one does, what it may touch, and the exact shape of its work.
// One definition is used by the orchestrator, the checks, the HQ screen and the hourly session.
//
// executor 'edge'   = rules that run inside the Worker on its schedule, no AI needed
// executor 'claude' = research and writing, picked up from the queue by the hourly Claude session

export const CRITERIA = {
  demand: ['Market demand', 14],
  urgency: ['Customer urgency', 12],
  willingness: ['Willingness to pay', 16],
  competition: ['Room among competitors', 8],
  acquisition: ['Ease of finding customers', 12],
  feasibility: ['Delivery feasibility', 10],
  automation: ['Automation potential', 8],
  margin: ['Gross margin', 7],
  recurring: ['Recurring revenue', 8],
  speed: ['Time to first revenue', 5]
};

const str = (minLength = 1, maxLength = 2000) => ({ type: 'string', minLength, maxLength });
const url = { type: 'string', format: 'url', maxLength: 600 };
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const list = (items, minItems = 0, maxItems = 50) => ({ type: 'array', items, minItems, maxItems });
const obj = (properties, optional = []) => ({ type: 'object', properties, required: Object.keys(properties).filter((k) => !optional.includes(k)) });
const scoreKeys = Object.keys(CRITERIA);

const evidence = obj({ claim: str(15, 500), url, kind: { type: 'string', enum: ['demand', 'price', 'competitor', 'pain', 'market'] } });
const tier = obj({ price_inr: int(1000, 1000000), setup_inr: int(0, 1000000), summary: str(10, 300), deliverables: list(str(5, 200), 2, 12) });

export const KINDS = {
  discover_opportunities: {
    agent: 'market-scout', executor: 'claude', title: 'Find and score 10 new business opportunities',
    writes: ['opportunities'],
    output: obj({
      opportunities: list(obj({
        name: str(5, 120),
        model: { type: 'string', enum: ['b2b_service', 'ai_automation', 'productised_service', 'digital_product', 'other'] },
        summary: str(30, 600), buyer: str(5, 200), geography: str(2, 80),
        scores: obj(Object.fromEntries(scoreKeys.map((k) => [k, int(1, 5)]))),
        reasons: obj(Object.fromEntries(scoreKeys.map((k) => [k, str(10, 400)]))),
        evidence: list(evidence, 2, 10),
        competitors: list(obj({ name: str(2, 120), url, price: str(1, 200) }, ['price']), 1, 10),
        price_low_inr: int(0, 10000000), price_high_inr: int(0, 10000000), monthly_cost_inr: int(0, 10000000)
      }), 10, 25)
    })
  },
  select_opportunity: { agent: 'market-scout', executor: 'edge', title: 'Check the evidence and pick the best opportunity', writes: ['opportunities', 'cycles', 'todos'] },
  create_offer: {
    agent: 'offer-architect', executor: 'claude', title: 'Write the monthly offer with three price tiers',
    writes: ['offers', 'services', 'cycles', 'approvals'], approval: 'offer',
    output: obj({
      name: str(3, 80), one_liner: str(20, 200), ideal_customer: str(30, 800), buyers: list(str(3, 120), 1, 6), problem: str(30, 800),
      value_proposition: str(20, 500), measure: str(10, 300), exclusions: list(str(5, 200), 2, 12), onboarding: list(str(5, 200), 3, 15),
      slas: list(str(5, 200), 2, 10), tiers: obj({ starter: tier, standard: tier, premium: tier }),
      pricing_evidence: list(evidence, 2, 10), pricing_reason: str(40, 1200),
      landing: obj({ headline: str(10, 120), subhead: str(20, 300), sections: list(obj({ title: str(3, 100), body: str(20, 800) }), 3, 8), call_to_action: str(3, 60) }),
      faqs: list(obj({ q: str(8, 200), a: str(15, 800) }), 5, 15), case_study_template: str(100, 3000),
      sales_deck: list(obj({ title: str(3, 100), points: list(str(5, 250), 1, 6) }), 5, 15),
      proposal_template: str(200, 6000), onboarding_document: str(200, 6000),
      objections: list(obj({ objection: str(5, 200), answer: str(15, 600) }), 3, 12)
    })
  },
  research_prospects: {
    agent: 'prospect-researcher', executor: 'claude', title: 'Find 15 real businesses with sourced evidence',
    writes: ['companies', 'contacts', 'deals'],
    output: obj({
      prospects: list(obj({
        name: str(2, 120), website: url, industry: str(2, 120), location: str(2, 120), size: str(1, 120),
        problem: str(20, 500), evidence: str(20, 700), source_url: url, decision_role: str(2, 120),
        contact: obj({ name: str(2, 120), source_url: url }), channel: obj({ type: { type: 'string', enum: ['email', 'contact_form', 'linkedin', 'phone'] }, value: str(5, 400), source_url: url }),
        linkedin: url, fit: int(1, 5), ability_to_pay: int(1, 5), reachability: int(1, 5), service: str(3, 200), opening: str(20, 500), follow_up_on: { type: 'string', format: 'date' }
      }, ['size', 'contact', 'channel', 'linkedin']), 15, 15)
    })
  },
  qualify_prospects: { agent: 'prospect-researcher', executor: 'edge', title: 'Check websites and rank the batch', writes: ['companies', 'deals', 'todos'] },
  draft_outreach: {
    agent: 'outreach-writer', executor: 'claude', title: 'Write personal first messages and follow-ups',
    writes: ['messages', 'deals', 'approvals'], approval: 'message',
    output: obj({
      drafts: list(obj({
        deal_id: str(3, 80), subject: str(5, 90), email: str(60, 700), linkedin: str(60, 700), follow_up_4_days: str(30, 700), follow_up_10_days: str(30, 700),
        value_prop: str(20, 400), angle: str(3, 80)
      }), 1, 20)
    })
  },
  classify_reply: { agent: 'outreach-writer', executor: 'edge', title: 'Read a reply and move the deal', writes: ['interactions', 'deals', 'consents', 'messages', 'proposals', 'approvals', 'todos'] },
  draft_proposal: { agent: 'offer-architect', executor: 'edge', title: 'Prepare a proposal from the approved offer', writes: ['proposals', 'deals', 'approvals'], approval: 'proposal' },
  onboard_customer: { agent: 'client-success', executor: 'edge', title: 'Open the client workspace and delivery plan', writes: ['customers', 'subscriptions', 'documents', 'intake', 'invoices', 'deliverables'] },
  plan_month: { agent: 'client-success', executor: 'edge', title: 'Plan the month for every active client', writes: ['deliverables'] },
  deliver_work: {
    agent: 'client-success', executor: 'claude', title: 'Produce a client deliverable with evidence', writes: ['deliverables'],
    output: obj({ content: str(50, 60000), evidence: str(10, 2000), checks: list(obj({ check: str(5, 200), passed: { type: 'boolean' } }), 2, 15) })
  },
  client_report: { agent: 'client-success', executor: 'edge', title: 'Write client reports and check renewals', writes: ['documents', 'todos'] },
  issue_invoices: { agent: 'finance-admin', executor: 'edge', title: 'Prepare invoices and flag late payments', writes: ['invoices', 'todos'] },
  finance_report: { agent: 'finance-admin', executor: 'edge', title: 'Reconcile money and save the daily numbers', writes: ['reports'] },
  growth_review: { agent: 'market-scout', executor: 'edge', title: 'Compare results and propose improvements', writes: ['insights'] },
  morning_review: { agent: 'orchestrator', executor: 'edge', title: 'Prepare the morning review', writes: ['reports'] },
  friday_review: { agent: 'orchestrator', executor: 'edge', title: 'Prepare the Friday review', writes: ['reports'] },
  monday_plan: { agent: 'orchestrator', executor: 'edge', title: 'Prepare the Monday plan', writes: ['reports'] },
  replenish: { agent: 'orchestrator', executor: 'edge', title: 'Top up the pipeline when it runs low', writes: [] },
  integrity_check: { agent: 'orchestrator', executor: 'edge', title: 'Check approvals, sends and money agree', writes: ['reports', 'todos'] },
  backup: { agent: 'orchestrator', executor: 'edge', title: 'Back up the database', writes: [] }
};

export const AGENTS = {
  orchestrator: { name: 'Chief of Staff', role: 'Runs the queue: starts work when its inputs are ready, retries failures, escalates what is stuck, prepares your reviews.', instructions: 'Never decide for the owner. Never run the same job twice. Escalate anything stuck for more than a day.', needsApproval: [] },
  'market-scout': { name: 'Market Scout', role: 'Finds business opportunities, scores them on evidence and watches what is working.', instructions: 'Research at least 10 opportunities that can be run remotely, India first. Every claim carries a link you opened yourself. Read the history first and never repeat a researched opportunity. Score 1 to 5 where 5 is always the better case for us, and explain each score. A price claim needs a page that shows the price. Leave out licensed or risky categories.', needsApproval: [] },
  'offer-architect': { name: 'Offer Architect', role: 'Turns the chosen opportunity into one clear monthly service, prices it and prepares proposals.', instructions: 'One bounded offer, three tiers. Base every price on Indian market prices you can link to. Promise only what the company can deliver and measure. No made-up results, clients or testimonials: the case study is a blank template.', needsApproval: ['offer', 'proposal', 'price_change'] },
  'prospect-researcher': { name: 'Prospect Researcher', role: 'Finds real businesses that show the problem, with a source for each.', instructions: 'Exactly 15 real businesses per batch. Open each website. The problem must be visible on a public page and the source link must show it. Name a person only when a public page names them in that role. Give a contact channel only when it is published for business contact. Skip companies already in the records and anyone who opted out.', needsApproval: [] },
  'outreach-writer': { name: 'Outreach Writer', role: 'Writes short personal messages and follow-ups, and sorts replies.', instructions: 'Under 70 words each. Start from the specific thing found on their site. Plain, human, one question. No flattery, no urgency, no claims about results, no clients we do not have. Say who is writing and make it easy to say no. Never send anything.', needsApproval: ['message'] },
  'client-success': { name: 'Client Success', role: 'Onboards clients and delivers the monthly work with proof.', instructions: 'Deliver only what the plan lists. Attach evidence for each piece: a link, a file name or a measured before and after. Mark a check as failed when it failed. Never say delivered without proof.', needsApproval: ['public_content'] },
  'finance-admin': { name: 'Finance & Admin', role: 'Tracks invoices, payments, costs and profit in rupees.', instructions: 'Count only confirmed payments as money earned. Keep forecast, contracted, invoiced and collected apart. Never enter a number without its source.', needsApproval: ['financial'] }
};

export const SCHEDULES = [
  // cadence: daily HH:MM or weekly DAY HH:MM, India time
  ['finance_report', 'daily 05:30'], ['integrity_check', 'daily 05:40'], ['backup', 'daily 05:50'], ['issue_invoices', 'daily 06:00'], ['replenish', 'daily 06:10'],
  ['client_report', 'daily 06:15'], ['plan_month', 'daily 06:20'], ['morning_review', 'daily 06:30'],
  ['growth_review', 'weekly fri 15:30'], ['friday_review', 'weekly fri 16:00'], ['monday_plan', 'weekly mon 06:40']
];

// The company workflow in order, for the screen. Each stage maps to the task kinds that do it.
export const WORKFLOW = [
  ['Opportunity discovery', ['discover_opportunities']], ['Opportunity selection', ['select_opportunity']], ['Offer creation', ['create_offer']], ['Offer and price approval', ['approve_offer']],
  ['Prospect discovery', ['research_prospects']], ['Prospect qualification', ['qualify_prospects']], ['Outreach drafting', ['draft_outreach']], ['Message approval', ['approve_messages']],
  ['Sending', ['send_messages']], ['Reply sorting', ['classify_reply']], ['Proposal', ['draft_proposal']], ['Client onboarding', ['onboard_customer']],
  ['Service delivery', ['plan_month', 'deliver_work', 'client_report']], ['Payment tracking', ['issue_invoices']], ['Financial reporting', ['finance_report']], ['Improvement', ['growth_review']]
];
