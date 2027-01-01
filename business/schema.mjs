// The business database (Cloudflare D1, SQLite). The Worker applies missing migrations itself on
// its first scheduled run or request, so a deploy never needs a separate migration step.
// Rules: only add new entries, never edit a shipped one, never drop data. The triggers are the
// last line of defence: they hold even when a caller skips the API.

const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const base = `id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (${now}), updated_at TEXT NOT NULL DEFAULT (${now})`;

export const STAGES = ['New', 'Researched', 'Qualified', 'Outreach Drafted', 'Approved', 'Contacted', 'Replied', 'Interested', 'Proposal Sent', 'Negotiation', 'Won', 'Lost'];

const v1 = [
  // Access. Keys and session tokens are stored as SHA-256 only.
  `CREATE TABLE access_keys (${base}, label TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','operator','viewer','agent')), key_hash TEXT NOT NULL UNIQUE, single_use INTEGER NOT NULL DEFAULT 0, used_at TEXT, revoked_at TEXT)`,
  `CREATE TABLE sessions (id TEXT PRIMARY KEY, key_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','operator','viewer')), created_at TEXT NOT NULL DEFAULT (${now}), expires_at TEXT NOT NULL, revoked_at TEXT)`,
  `CREATE TABLE rate_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL DEFAULT 0, reset_at TEXT NOT NULL)`,
  `CREATE TABLE audit_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (${now}), actor TEXT NOT NULL, action TEXT NOT NULL, entity TEXT, entity_id TEXT, detail TEXT)`,
  `CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'the audit log cannot be changed'); END`,
  `CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'the audit log cannot be changed'); END`,

  // Orchestration.
  `CREATE TABLE cycles (${base}, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','stopped')), opportunity_id TEXT, offer_id TEXT)`,
  `CREATE TABLE tasks (${base}, idem_key TEXT NOT NULL UNIQUE, cycle_id TEXT, kind TEXT NOT NULL, agent TEXT NOT NULL, executor TEXT NOT NULL CHECK (executor IN ('edge','claude','owner')), title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','running','done','failed','cancelled')), input TEXT NOT NULL DEFAULT '{}', output TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 3, run_after TEXT, lease_until TEXT, ready_at TEXT, started_at TEXT, finished_at TEXT, escalated_at TEXT)`,
  `CREATE INDEX tasks_status ON tasks (status, executor, run_after)`,
  `CREATE INDEX tasks_cycle ON tasks (cycle_id)`,
  `CREATE TABLE task_deps (task_id TEXT NOT NULL, depends_on TEXT NOT NULL, PRIMARY KEY (task_id, depends_on))`,
  `CREATE TABLE task_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, agent TEXT NOT NULL, kind TEXT NOT NULL, attempt INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('running','done','failed','expired')), started_at TEXT NOT NULL DEFAULT (${now}), finished_at TEXT, ms INTEGER, detail TEXT)`,
  `CREATE INDEX task_runs_task ON task_runs (task_id)`,
  // Run history writes itself, whoever moves the task.
  `CREATE TRIGGER tasks_run_start AFTER UPDATE OF status ON tasks WHEN NEW.status = 'running' AND OLD.status <> 'running' BEGIN INSERT INTO task_runs (task_id, agent, kind, attempt, status) VALUES (NEW.id, NEW.agent, NEW.kind, NEW.attempts, 'running'); END`,
  `CREATE TRIGGER tasks_run_end AFTER UPDATE OF status ON tasks WHEN OLD.status = 'running' AND NEW.status <> 'running' BEGIN UPDATE task_runs SET status = CASE WHEN NEW.status = 'done' OR NEW.error IS NULL THEN 'done' WHEN NEW.error LIKE 'Ran out of time%' THEN 'expired' ELSE 'failed' END, finished_at = ${now}, ms = CAST((julianday(${now}) - julianday(started_at)) * 86400000 AS INTEGER), detail = substr(coalesce(NEW.error, NEW.output, ''), 1, 1000) WHERE task_id = NEW.id AND status = 'running'; END`,
  `CREATE TABLE submissions (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, agent TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (${now}), status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','applied','rejected')), error TEXT)`,
  `CREATE TABLE schedules (id TEXT PRIMARY KEY, kind TEXT NOT NULL, agent TEXT NOT NULL, executor TEXT NOT NULL, title TEXT NOT NULL, cadence TEXT NOT NULL, next_at TEXT NOT NULL, last_at TEXT, enabled INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE agent_memory (agent TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (${now}), PRIMARY KEY (agent, key))`,
  `CREATE TABLE reports (id TEXT PRIMARY KEY, kind TEXT NOT NULL, period TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (${now}))`,

  // Approvals. The snapshot is the exact text approved, compared again at the moment of use.
  `CREATE TABLE approvals (${base}, kind TEXT NOT NULL CHECK (kind IN ('offer','message','proposal','public_content','financial','integration','price_change')), ref_table TEXT NOT NULL, ref_id TEXT NOT NULL, title TEXT NOT NULL, snapshot TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')), decided_at TEXT, decided_by TEXT, note TEXT, task_id TEXT)`,
  `CREATE INDEX approvals_ref ON approvals (ref_table, ref_id, status)`,
  `CREATE UNIQUE INDEX approvals_open ON approvals (ref_table, ref_id) WHERE status = 'pending'`,
  `CREATE TRIGGER approvals_insert BEFORE INSERT ON approvals WHEN NEW.status <> 'pending' BEGIN SELECT RAISE(ABORT, 'an approval starts as pending'); END`,
  `CREATE TRIGGER approvals_decide BEFORE UPDATE OF status ON approvals WHEN NEW.status IN ('approved','rejected') AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = NEW.decided_by AND s.role = 'owner' AND s.revoked_at IS NULL AND s.expires_at > ${now}) BEGIN SELECT RAISE(ABORT, 'only the signed-in owner can decide'); END`,
  `CREATE TRIGGER approvals_final BEFORE UPDATE ON approvals WHEN OLD.status <> 'pending' OR NEW.snapshot <> OLD.snapshot OR NEW.ref_id <> OLD.ref_id OR NEW.ref_table <> OLD.ref_table BEGIN SELECT RAISE(ABORT, 'a decided approval cannot be changed'); END`,

  // Market research and the offer.
  `CREATE TABLE opportunities (${base}, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, model TEXT NOT NULL, summary TEXT NOT NULL, buyer TEXT, geography TEXT NOT NULL DEFAULT 'India', scores TEXT NOT NULL, reasons TEXT NOT NULL DEFAULT '{}', evidence TEXT NOT NULL, competitors TEXT NOT NULL DEFAULT '[]', price_low_inr INTEGER, price_high_inr INTEGER, monthly_cost_inr INTEGER, total REAL, status TEXT NOT NULL DEFAULT 'scored' CHECK (status IN ('idea','scored','selected','rejected','retired')), cycle_id TEXT, evidence_checked_at TEXT, evidence_ok INTEGER)`,
  `CREATE TABLE offers (${base}, opportunity_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, one_liner TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected','retired')), UNIQUE (opportunity_id, version))`,
  `CREATE TRIGGER offers_insert BEFORE INSERT ON offers WHEN NEW.status = 'approved' BEGIN SELECT RAISE(ABORT, 'an offer needs the owner approval first'); END`,
  `CREATE TRIGGER offers_approve BEFORE UPDATE ON offers WHEN NEW.status = 'approved' AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.ref_table = 'offers' AND a.ref_id = NEW.id AND a.status = 'approved' AND a.snapshot = NEW.content) BEGIN SELECT RAISE(ABORT, 'an offer needs the owner approval of this exact version'); END`,

  // CRM.
  `CREATE TABLE companies (${base}, name TEXT NOT NULL, website TEXT, domain TEXT UNIQUE, industry TEXT, location TEXT, size TEXT, website_status TEXT, website_checked_at TEXT, notes TEXT)`,
  `CREATE TABLE contacts (${base}, company_id TEXT NOT NULL, name TEXT, role TEXT, email TEXT, phone TEXT, linkedin TEXT, source_url TEXT, notes TEXT)`,
  `CREATE INDEX contacts_company ON contacts (company_id)`,
  `CREATE TABLE deals (${base}, company_id TEXT NOT NULL, contact_id TEXT, title TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'New' CHECK (stage IN (${STAGES.map((s) => `'${s}'`).join(',')})), batch INTEGER, cycle_id TEXT, offer_id TEXT, problem TEXT, evidence TEXT, source_url TEXT, decision_role TEXT, channel TEXT, fit_score INTEGER, pay_score INTEGER, reach_score INTEGER, rank_score REAL, service TEXT, value_prop TEXT, monthly_value_inr INTEGER NOT NULL DEFAULT 0 CHECK (monthly_value_inr >= 0), acquisition_channel TEXT NOT NULL DEFAULT 'outreach', follow_up_on TEXT, lost_reason TEXT, won_at TEXT)`,
  `CREATE INDEX deals_stage ON deals (stage)`,
  `CREATE INDEX deals_company ON deals (company_id)`,
  `CREATE TABLE stage_history (id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id TEXT NOT NULL, from_stage TEXT, to_stage TEXT NOT NULL, at TEXT NOT NULL DEFAULT (${now}))`,
  `CREATE TRIGGER deals_first_stage AFTER INSERT ON deals BEGIN INSERT INTO stage_history (deal_id, from_stage, to_stage) VALUES (NEW.id, NULL, NEW.stage); END`,
  `CREATE TRIGGER deals_stage_change AFTER UPDATE OF stage ON deals WHEN NEW.stage <> OLD.stage BEGIN INSERT INTO stage_history (deal_id, from_stage, to_stage) VALUES (NEW.id, OLD.stage, NEW.stage); END`,
  `CREATE TABLE interactions (${base}, company_id TEXT NOT NULL, deal_id TEXT, contact_id TEXT, kind TEXT NOT NULL CHECK (kind IN ('note','email_sent','linkedin_sent','reply','call','meeting','system')), body TEXT NOT NULL, classification TEXT, confidence REAL, at TEXT NOT NULL DEFAULT (${now}))`,
  `CREATE INDEX interactions_company ON interactions (company_id, at)`,
  `CREATE TABLE todos (${base}, title TEXT NOT NULL, company_id TEXT, deal_id TEXT, due_on TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')), notes TEXT)`,
  `CREATE TABLE consents (${base}, company_id TEXT NOT NULL, address TEXT, channel TEXT NOT NULL DEFAULT 'all' CHECK (channel IN ('all','email','linkedin','whatsapp','phone')), status TEXT NOT NULL CHECK (status IN ('opted_in','opted_out')), basis TEXT NOT NULL, at TEXT NOT NULL DEFAULT (${now}))`,
  `CREATE INDEX consents_company ON consents (company_id)`,

  // Outreach. A message leaves only when the owner approved exactly this text, channel and address.
  `CREATE TABLE messages (${base}, deal_id TEXT NOT NULL, company_id TEXT NOT NULL, step INTEGER NOT NULL DEFAULT 1, channel TEXT NOT NULL CHECK (channel IN ('email','linkedin')), recipient TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, angle TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected','sent','cancelled')), due_on TEXT, sent_at TEXT, outcome TEXT CHECK (outcome IS NULL OR outcome IN ('replied','bounced','no_reply')), UNIQUE (deal_id, channel, step))`,
  `CREATE INDEX messages_status ON messages (status, due_on)`,
  `CREATE TRIGGER messages_insert BEFORE INSERT ON messages WHEN NEW.status NOT IN ('draft') BEGIN SELECT RAISE(ABORT, 'a message starts as a draft'); END`,
  `CREATE TRIGGER messages_gate BEFORE UPDATE ON messages WHEN NEW.status IN ('approved','sent') AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.ref_table = 'messages' AND a.ref_id = NEW.id AND a.status = 'approved' AND a.snapshot = NEW.channel || char(10) || NEW.recipient || char(10) || NEW.subject || char(10) || NEW.body) BEGIN SELECT RAISE(ABORT, 'the owner has not approved this exact message, address and channel'); END`,
  `CREATE TRIGGER messages_sent_from BEFORE UPDATE OF status ON messages WHEN NEW.status = 'sent' AND OLD.status NOT IN ('approved','sent') BEGIN SELECT RAISE(ABORT, 'only an approved message can be sent'); END`,
  `CREATE TRIGGER messages_frozen BEFORE UPDATE ON messages WHEN OLD.status = 'sent' AND (NEW.status <> 'sent' OR NEW.body <> OLD.body OR NEW.subject <> OLD.subject OR NEW.recipient <> OLD.recipient OR NEW.channel <> OLD.channel) BEGIN SELECT RAISE(ABORT, 'a sent message cannot be changed'); END`,
  `CREATE TRIGGER messages_opt_out BEFORE UPDATE OF status ON messages WHEN NEW.status = 'sent' AND OLD.status <> 'sent' AND (SELECT c.status FROM consents c WHERE c.company_id = NEW.company_id AND c.channel IN ('all', NEW.channel) ORDER BY c.at DESC, c.rowid DESC LIMIT 1) = 'opted_out' BEGIN SELECT RAISE(ABORT, 'this company asked not to be contacted'); END`,
  `CREATE TRIGGER messages_daily_cap BEFORE UPDATE OF status ON messages WHEN NEW.status = 'sent' AND OLD.status <> 'sent' AND (SELECT COUNT(*) FROM messages m WHERE m.status = 'sent' AND m.sent_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')) >= 20 BEGIN SELECT RAISE(ABORT, 'the daily limit of 20 messages is reached'); END`,

  // Selling and money. Amounts are whole rupees.
  `CREATE TABLE services (${base}, offer_id TEXT, name TEXT NOT NULL, tier TEXT, monthly_price_inr INTEGER NOT NULL CHECK (monthly_price_inr >= 0), setup_fee_inr INTEGER NOT NULL DEFAULT 0 CHECK (setup_fee_inr >= 0), deliverables TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')), UNIQUE (offer_id, tier))`,
  `CREATE TABLE proposals (${base}, deal_id TEXT NOT NULL, company_id TEXT NOT NULL, service_id TEXT, title TEXT NOT NULL, body TEXT NOT NULL, monthly_inr INTEGER NOT NULL CHECK (monthly_inr >= 0), setup_inr INTEGER NOT NULL DEFAULT 0 CHECK (setup_inr >= 0), term_months INTEGER NOT NULL DEFAULT 3 CHECK (term_months BETWEEN 1 AND 24), status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected','sent','accepted','declined')), sent_at TEXT, accepted_at TEXT, acceptance_evidence TEXT)`,
  `CREATE TRIGGER proposals_insert BEFORE INSERT ON proposals WHEN NEW.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'a proposal starts as a draft'); END`,
  `CREATE TRIGGER proposals_gate BEFORE UPDATE ON proposals WHEN NEW.status IN ('approved','sent','accepted') AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.ref_table = 'proposals' AND a.ref_id = NEW.id AND a.status = 'approved' AND a.snapshot = NEW.title || char(10) || NEW.monthly_inr || char(10) || NEW.setup_inr || char(10) || NEW.term_months || char(10) || NEW.body) BEGIN SELECT RAISE(ABORT, 'the owner has not approved this exact proposal'); END`,
  `CREATE TRIGGER proposals_accept BEFORE UPDATE OF status ON proposals WHEN NEW.status = 'accepted' AND (OLD.status NOT IN ('sent','accepted') OR length(coalesce(NEW.acceptance_evidence,'')) < 5) BEGIN SELECT RAISE(ABORT, 'acceptance needs a sent proposal and a note of how the client accepted'); END`,
  `CREATE TABLE customers (${base}, company_id TEXT NOT NULL UNIQUE, deal_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding','active','paused','churned')), started_on TEXT, churned_on TEXT, health TEXT, notes TEXT)`,
  `CREATE TABLE subscriptions (${base}, customer_id TEXT NOT NULL, service_id TEXT, proposal_id TEXT UNIQUE, monthly_inr INTEGER NOT NULL CHECK (monthly_inr >= 0), status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','cancelled')), started_on TEXT NOT NULL, renews_on TEXT NOT NULL, cancelled_on TEXT)`,
  `CREATE TABLE invoices (${base}, company_id TEXT NOT NULL, proposal_id TEXT, subscription_id TEXT, number TEXT NOT NULL UNIQUE, period TEXT NOT NULL, amount_inr INTEGER NOT NULL CHECK (amount_inr > 0), status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','void')), issued_on TEXT, due_on TEXT)`,
  `CREATE UNIQUE INDEX invoices_once ON invoices (coalesce(subscription_id, proposal_id, id), period) WHERE status <> 'void'`,
  `CREATE TABLE payments (${base}, invoice_id TEXT, company_id TEXT NOT NULL, amount_inr INTEGER NOT NULL CHECK (amount_inr <> 0), method TEXT, reference TEXT NOT NULL UNIQUE CHECK (length(reference) >= 4), received_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','reversed')))`,
  `CREATE TRIGGER payments_fixed BEFORE UPDATE ON payments WHEN NEW.amount_inr <> OLD.amount_inr OR NEW.company_id <> OLD.company_id BEGIN SELECT RAISE(ABORT, 'a payment cannot be edited, mark it reversed and record it again'); END`,
  `CREATE TRIGGER payments_kept BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT, 'a payment cannot be deleted, mark it reversed'); END`,
  `CREATE TABLE expenses (${base}, spent_on TEXT NOT NULL, category TEXT NOT NULL CHECK (category IN ('tools','delivery','acquisition','operations')), description TEXT NOT NULL, amount_inr INTEGER NOT NULL CHECK (amount_inr > 0), company_id TEXT)`,
  `CREATE TRIGGER deals_won BEFORE UPDATE OF stage ON deals WHEN NEW.stage = 'Won' AND OLD.stage <> 'Won' AND NOT (EXISTS (SELECT 1 FROM proposals p WHERE p.deal_id = NEW.id AND p.status = 'accepted') AND (SELECT coalesce(SUM(y.amount_inr),0) FROM payments y WHERE y.company_id = NEW.company_id AND y.status = 'confirmed') > 0) BEGIN SELECT RAISE(ABORT, 'Won needs an accepted proposal and a confirmed payment'); END`,
  `CREATE TRIGGER deals_won_insert BEFORE INSERT ON deals WHEN NEW.stage = 'Won' BEGIN SELECT RAISE(ABORT, 'Won needs an accepted proposal and a confirmed payment'); END`,

  // Delivery.
  `CREATE TABLE documents (${base}, kind TEXT NOT NULL, ref_table TEXT NOT NULL, ref_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX documents_ref ON documents (ref_table, ref_id)`,
  `CREATE TABLE intake (${base}, customer_id TEXT NOT NULL, question TEXT NOT NULL, answer TEXT, permission_note TEXT, UNIQUE (customer_id, question))`,
  `CREATE TABLE deliverables (${base}, customer_id TEXT NOT NULL, subscription_id TEXT, period TEXT NOT NULL, title TEXT NOT NULL, agent TEXT NOT NULL DEFAULT 'client-success', due_on TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_review','delivered','blocked')), content TEXT, evidence TEXT, qa_status TEXT CHECK (qa_status IS NULL OR qa_status IN ('passed','failed')), qa_notes TEXT, delivered_at TEXT, UNIQUE (customer_id, period, title))`,
  `CREATE TRIGGER deliverables_evidence BEFORE UPDATE ON deliverables WHEN NEW.status = 'delivered' AND (NEW.qa_status IS NOT 'passed' OR length(coalesce(NEW.evidence,'')) < 10) BEGIN SELECT RAISE(ABORT, 'delivered needs a passed quality check and evidence'); END`,
  `CREATE TRIGGER deliverables_insert BEFORE INSERT ON deliverables WHEN NEW.status = 'delivered' BEGIN SELECT RAISE(ABORT, 'delivered needs a passed quality check and evidence'); END`,

  // Growth.
  `CREATE TABLE insights (${base}, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, sample INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','dismissed')), week TEXT NOT NULL, UNIQUE (kind, title, week))`,

  // The pipeline names the owner asked for, as views on the one deals table.
  `CREATE VIEW leads AS SELECT d.*, c.name AS company, c.website, c.industry, c.location FROM deals d JOIN companies c ON c.id = d.company_id WHERE d.stage IN ('New','Researched')`,
  `CREATE VIEW prospects AS SELECT d.*, c.name AS company, c.website, c.industry, c.location FROM deals d JOIN companies c ON c.id = d.company_id WHERE d.stage NOT IN ('New','Researched','Won','Lost')`
];

const v2 = [
  `CREATE INDEX interactions_deal ON interactions (deal_id, kind)`,
  `CREATE INDEX messages_sent ON messages (sent_at)`,
  `ALTER TABLE todos ADD COLUMN assignee TEXT`,
  // Won needs money on this deal's own proposal, not on any invoice of the company.
  `DROP TRIGGER deals_won`,
  `CREATE TRIGGER deals_won BEFORE UPDATE OF stage ON deals WHEN NEW.stage = 'Won' AND OLD.stage <> 'Won' AND NOT EXISTS (SELECT 1 FROM payments y JOIN invoices i ON i.id = y.invoice_id JOIN proposals p ON p.id = i.proposal_id WHERE p.deal_id = NEW.id AND p.status = 'accepted' AND y.status = 'confirmed') BEGIN SELECT RAISE(ABORT, 'Won needs an accepted proposal and a confirmed payment for it'); END`,
  `CREATE TRIGGER proposals_opt_out BEFORE UPDATE OF status ON proposals WHEN NEW.status = 'sent' AND OLD.status <> 'sent' AND (SELECT c.status FROM consents c WHERE c.company_id = NEW.company_id AND c.channel IN ('all', 'email') ORDER BY c.at DESC, c.rowid DESC LIMIT 1) = 'opted_out' BEGIN SELECT RAISE(ABORT, 'this company asked not to be contacted'); END`
];

// Daily totals from the product sites. No personal data.
const v3 = [
  `CREATE TABLE IF NOT EXISTS site_counts (day TEXT NOT NULL, site TEXT NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, site, name, source))`
];

// A new phone or computer waiting for the owner to type its number on a signed-in device.
const v4 = [
  `CREATE TABLE pairings (code TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, device TEXT NOT NULL, expires_at TEXT NOT NULL)`
];

// Alerts (push.mjs). Neither table goes into a backup: one holds a private key, the other device addresses.
const v5 = [
  `CREATE TABLE push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public TEXT NOT NULL, private TEXT NOT NULL)`,
  `CREATE TABLE push_devices (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, session_id TEXT NOT NULL, seen TEXT NOT NULL, seen_issue INTEGER, last_at TEXT, problem TEXT, created_at TEXT NOT NULL DEFAULT (${now}))`
];

export const MIGRATIONS = [v1, v2, v3, v4, v5];

let ready = false;
export function forgetMigrated() { ready = false; }

export async function migrate(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)').run();
  const row = await db.prepare("SELECT v FROM meta WHERE k = 'schema'").first();
  let at = row ? Number(row.v) : 0;
  while (at < MIGRATIONS.length) {
    // One batch is one transaction: a migration lands whole or not at all. The plain INSERT of
    // its marker makes a second Worker racing on the same step fail instead of applying it twice.
    const stmts = MIGRATIONS[at].map((sql) => db.prepare(sql));
    stmts.unshift(db.prepare('INSERT INTO meta (k, v) VALUES (?, ?)').bind('migration_' + (at + 1), new Date().toISOString()));
    stmts.push(db.prepare("INSERT INTO meta (k, v) VALUES ('schema', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(String(at + 1)));
    await db.batch(stmts);
    at++;
  }
  ready = true;
}
