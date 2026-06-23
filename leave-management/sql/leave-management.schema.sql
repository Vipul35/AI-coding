-- Leave Management System — production DDL (PostgreSQL)
-- Balances are ledger-derived; employee_leave_accounts is a concurrency-safe summary cache.

CREATE TABLE IF NOT EXISTS organizations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            VARCHAR(255) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS employees (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID NOT NULL REFERENCES organizations(id),
    employee_code   VARCHAR(64) NOT NULL,
    manager_id      UUID REFERENCES employees(id),
    joining_date    DATE NOT NULL,
    country_code    CHAR(2) NOT NULL, -- ISO 3166-1 alpha-2; drives geo leave policy resolution
    status          VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, employee_code),
    CHECK (country_code ~ '^[A-Z]{2}$')
);

CREATE INDEX IF NOT EXISTS idx_employees_org_country
    ON employees (org_id, country_code);

CREATE TABLE IF NOT EXISTS leave_types (  "PAID" | "UNPAID" | "SICK" | "OTHER", "ACCUR"
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID NOT NULL REFERENCES organizations(id),
    code            VARCHAR(64) NOT NULL,
    name            VARCHAR(128) NOT NULL,
    is_paid         BOOLEAN NOT NULL DEFAULT TRUE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, code)
);

-- Policy header scoped by geography; versions capture rule changes over time (req #9).
-- One active policy per org + leave type + country (e.g. US vacation vs IN vacation).
CREATE TABLE IF NOT EXISTS leave_policies (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID NOT NULL REFERENCES organizations(id),
    leave_type_id   UUID NOT NULL REFERENCES leave_types(id),
    country_code    CHAR(2) NOT NULL,
    cycle_type      VARCHAR(32) NOT NULL, -- CALENDAR_YEAR | JOINING_DATE_ANNIVERSARY
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, leave_type_id, country_code),
    CHECK (country_code ~ '^[A-Z]{2}$')
);

CREATE INDEX IF NOT EXISTS idx_leave_policies_org_country
    ON leave_policies (org_id, country_code);

CREATE TABLE IF NOT EXISTS leave_policy_versions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_id           UUID NOT NULL REFERENCES leave_policies(id),
    version_number      INT NOT NULL,
    effective_from      DATE NOT NULL,
    effective_to        DATE, -- NULL = open-ended
    annual_entitlement  NUMERIC(10, 2) NOT NULL,
    accrual_rules       JSONB NOT NULL DEFAULT '{}',   -- monthly periodic rules
    carry_forward_rules JSONB NOT NULL DEFAULT '{}',
    expiry_rules        JSONB NOT NULL DEFAULT '{}',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (policy_id, version_number)
);

-- One account per employee + leave type + cycle window.
CREATE TABLE IF NOT EXISTS employee_leave_accounts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID NOT NULL REFERENCES organizations(id),
    employee_id         UUID NOT NULL REFERENCES employees(id),
    leave_type_id       UUID NOT NULL REFERENCES leave_types(id),
    policy_version_id   UUID NOT NULL REFERENCES leave_policy_versions(id),
    cycle_start         DATE NOT NULL,
    cycle_end           DATE NOT NULL,
    accrued             NUMERIC(10, 2) NOT NULL DEFAULT 0,
    carried_forward     NUMERIC(10, 2) NOT NULL DEFAULT 0,
    used                NUMERIC(10, 2) NOT NULL DEFAULT 0,
    reserved            NUMERIC(10, 2) NOT NULL DEFAULT 0,
    expired             NUMERIC(10, 2) NOT NULL DEFAULT 0,
    available           NUMERIC(10, 2) NOT NULL DEFAULT 0, -- denormalized cache
    version             BIGINT NOT NULL DEFAULT 0,         -- optimistic lock
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (employee_id, leave_type_id, cycle_start)
);

-- Immutable ledger — source of truth for audit & reconstruction (req #11).
CREATE TABLE IF NOT EXISTS leave_balance_ledger (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id          UUID NOT NULL REFERENCES employee_leave_accounts(id),
    org_id              UUID NOT NULL,
    employee_id         UUID NOT NULL,
    leave_type_id       UUID NOT NULL,
    entry_type          VARCHAR(32) NOT NULL,
    -- ACCRUAL | CARRY_FORWARD | EXPIRE | DEBIT | RESERVE | RELEASE | POLICY_ADJUSTMENT
    quantity            NUMERIC(10, 2) NOT NULL,
    balance_after       JSONB NOT NULL, -- snapshot of all balance fields post-entry
    reference_type      VARCHAR(32),    -- LEAVE_REQUEST | POLICY_VERSION | SYSTEM_JOB
    reference_id        UUID,
    policy_version_id   UUID,
    idempotency_key     VARCHAR(128),
    metadata            JSONB NOT NULL DEFAULT '{}',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by          UUID,
    UNIQUE (org_id, idempotency_key) WHERE idempotency_key IS NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leave_balance_ledger_account_created
    ON leave_balance_ledger (account_id, created_at);

CREATE TABLE IF NOT EXISTS leave_requests (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID NOT NULL REFERENCES organizations(id),
    employee_id         UUID NOT NULL REFERENCES employees(id),
    leave_type_id       UUID NOT NULL REFERENCES leave_types(id),
    account_id          UUID NOT NULL REFERENCES employee_leave_accounts(id),
    status              VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    -- PENDING | APPROVED | REJECTED | CANCELLED
    start_date          DATE NOT NULL,
    end_date            DATE NOT NULL,
    total_days          NUMERIC(10, 2) NOT NULL,
    reason              TEXT,
    approver_id         UUID REFERENCES employees(id),
    idempotency_key     VARCHAR(128),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, idempotency_key) WHERE idempotency_key IS NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_employee ON leave_requests (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_manager ON leave_requests (org_id, status, approver_id);

CREATE TABLE IF NOT EXISTS leave_request_audit (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id          UUID NOT NULL REFERENCES leave_requests(id),
    action              VARCHAR(32) NOT NULL,
    actor_id            UUID NOT NULL,
    comment             TEXT,
    metadata            JSONB NOT NULL DEFAULT '{}',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_records (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID NOT NULL,
    idempotency_key     VARCHAR(128) NOT NULL,
    resource_type       VARCHAR(64) NOT NULL,
    resource_id         UUID,
    response_body       JSONB,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL,
    UNIQUE (org_id, idempotency_key)
);
