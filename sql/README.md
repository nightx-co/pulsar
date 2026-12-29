# Pulsar SQL (`sql/README.md`)

This directory contains the PostgreSQL persistence, scheduling and coordination layer for **Pulsar** (`@nightx.co/pulsar`).

> **Status & Scope:** `sql/migration.sql` is currently a **Supabase oriented template** and the **canonical source** for the latest SQL definitions. It is **not** a versioned migration framework (there is no `schema_migrations` table or automated up/down tracking), and re-running it is destructive to runtime state.

---

## Layout & How Files Relate

* `sql/migration.sql` **(Main / Canonical):** The full transactional SQL template containing the latest schema, grants, triggers and functions.
* **Module level files (**`functions/`**,** `pgnet-invocation/`**,** `triggers/`**,** `utility/`**):** Extracted, single concern SQL snippets that mirror specific parts executed inside `migration.sql`. They are useful for targeted inspection or partial application not as drop in replacements for a full environment setup unless their prerequisites already exist.

---

## Provider & Infrastructure Differences

Because the current template assumes Supabase style conventions, you should expect to adapt parts of the SQL when targeting other PostgreSQL providers (for example, Neon, RDS or self hosted clusters):

* **Privileges & Roles:** Grants and `ALTER USER` statements reference Supabase roles (`postgres`, `service_role`, `authenticated`, `anon`). On other providers, those roles may not exist or `GRANT ALL` to `anon` may be undesirable (especially if an `anon`-equivalent key is exposed). Replace the role names and tighten privileges to match your trust boundary.
* **Version Checks at the Top:** Extension/version guards at the top of `migration.sql` can behave differently across managed platforms (including string comparison pitfalls on multi digit version segments, missing preinstalled extensions or restricted `pg_cron` / `pg_net` availability). Verify extension installation and version logic before applying.
* **Future Multi Provider Support:** Keeping a single Supabase shaped `migration.sql` is intentional for now. Future updates may split or add provider specific migrations alongside the core modules.

---

## Applying & Re-Running Safely

1. **Back up first:** Take a snapshot or dump before applying, especially if runtime tables hold active states.
2. **Check prerequisites:** Confirm `pg_cron`, `pg_net`, and `pgmq` (or your intended queue layer) match your provider's setup.
3. **Prefer surgical updates in production:** Treat `migration.sql` as authoritative for fresh environments or reference diffs. On live databases with state, avoid blindly re-running `DROP TABLE` / `CASCADE` statements, apply targeted function/trigger updates and additive changes instead.
4. **Verify after applying:** Inspect `pulsar.meta`, `cron.job`, active triggers (via `utility/view_triggers.sql`), and queue metrics.

---

## Contributing & Feedback

If you spot a missing edge case or a provider specific privilege snag, a safer idempotency pattern or a faster query/index plan :

* Keep `sql/migration.sql` and any extracted module files aligned when updating shared logic.
* Document why a trade off exists (latency vs. durability, security boundary or provider constraint) alongside the change.
* Include verification steps or test coverage (e.g., against a real Postgres + extension stack) when proposing function or lock changes.