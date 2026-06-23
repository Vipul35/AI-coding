# Leave Management System — Design

## Architecture overview

```
┌─────────────┐     REST API      ┌──────────────────────┐
│   Client    │ ────────────────► │ LeaveManagement      │
│ (Employee/  │                   │ Controller           │
│  Manager)   │ ◄──────────────── │                      │
└─────────────┘                   └──────────┬───────────┘
                                               │
                                    ┌──────────▼───────────┐
                                    │ LeaveManagementService │
                                    │  (transactions)      │
                                    └──────────┬───────────┘
                                               │
                         ┌─────────────────────┼─────────────────────┐
                         ▼                     ▼                     ▼
              employee_leave_accounts   leave_balance_ledger   leave_requests
              (summary + row lock)      (append-only audit)    (workflow)
```

### Core principles

| Requirement | Design choice |
|---|---|
| Correct balances | Ledger + denormalized cache updated in same DB transaction |
| Auditable | Every mutation writes `leave_balance_ledger` + `leave_request_audit` |
| Reconstructable | `GET .../balances/reconstruct?asOf=` replays ledger to any timestamp |
| Reservation | `RESERVE` on apply; `RELEASE` on reject/cancel; `DEBIT` on approve |
| Policy changes | `leave_policy_versions` with `effective_from`; `POLICY_ADJUSTMENT` ledger entries |
| Concurrency | `SELECT ... FOR UPDATE` on account row + optimistic `version` + idempotency keys |
| Scale (1M+ txns) | Partition `leave_balance_ledger` by `org_id` + `(account_id, created_at)` index |

### Balance formula

```
available = accrued + carried_forward - used - reserved - expired
```

Pending leave does **not** reduce `available` until approved; it increases `reserved`.

---

## REST API reference

Base path: `/api/v1/organizations/:orgId`

Common headers:
- `Authorization: Bearer <token>`
- `Idempotency-Key: <uuid>` (required on POST mutations)

Common error shape:
```json
{ "statusCode": 409, "error": "INSUFFICIENT_BALANCE", "message": "..." }
```

---

### 1. List leave balances

| | |
|---|---|
| **Method** | `GET` |
| **Endpoint** | `/employees/:employeeId/leave-balances` |
| **Query params** | `cycleStart` (date, optional), `leaveTypeId` (uuid, optional) |
| **Tables** | `employee_leave_accounts`, `leave_types`, `leave_policy_versions` |
| **Idempotency** | N/A (read) |

**Errors:** `404 EMPLOYEE_NOT_FOUND`, `403 FORBIDDEN`

---

### 2. Leave balance history (ledger)

| | |
|---|---|
| **Method** | `GET` |
| **Endpoint** | `/employees/:employeeId/leave-balances/:leaveTypeId/history` |
| **Query params** | `from`, `to` (ISO dates), `page`, `pageSize` |
| **Tables** | `leave_balance_ledger`, `employee_leave_accounts` |
| **Idempotency** | N/A |

**Errors:** `404 ACCOUNT_NOT_FOUND`

---

### 3. Reconstruct balance at point in time

| | |
|---|---|
| **Method** | `GET` |
| **Endpoint** | `/employees/:employeeId/leave-balances/:leaveTypeId/reconstruct` |
| **Query params** | `asOf` (ISO-8601, required), `cycleStart` (optional) |
| **Tables** | `leave_balance_ledger` |
| **Idempotency** | N/A |

**Errors:** `400 INVALID_AS_OF`, `404 ACCOUNT_NOT_FOUND`

---

### 4. Apply for leave

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/employees/:employeeId/leave-requests` |
| **Body** | `{ leaveTypeId, startDate, endDate, reason? }` |
| **Tables** | `leave_requests`, `employee_leave_accounts`, `leave_balance_ledger`, `leave_request_audit`, `idempotency_records` |
| **Idempotency** | **Yes** — `Idempotency-Key` header; duplicate returns cached `201` response |

**Flow:** validate dates → lock account → check `available >= totalDays` → insert `PENDING` request → ledger `RESERVE` → increment `reserved`

**Errors:** `400 INVALID_DATE_RANGE`, `409 INSUFFICIENT_BALANCE`, `409 DUPLICATE_REQUEST`, `422 OVERLAPPING_LEAVE`

---

### 5. List my leave requests

| | |
|---|---|
| **Method** | `GET` |
| **Endpoint** | `/employees/:employeeId/leave-requests` |
| **Query params** | `status`, `from`, `to`, `page`, `pageSize` |
| **Tables** | `leave_requests` |
| **Idempotency** | N/A |

---

### 6. Get leave request detail

| | |
|---|---|
| **Method** | `GET` |
| **Endpoint** | `/leave-requests/:requestId` |
| **Tables** | `leave_requests`, `leave_request_audit` |
| **Idempotency** | N/A |

**Errors:** `404 REQUEST_NOT_FOUND`

---

### 7. Cancel leave request (employee)

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/leave-requests/:requestId/cancel` |
| **Body** | `{ reason? }` |
| **Tables** | `leave_requests`, `employee_leave_accounts`, `leave_balance_ledger`, `leave_request_audit`, `idempotency_records` |
| **Idempotency** | **Yes** |

**Flow:** only `PENDING` → status `CANCELLED` → ledger `RELEASE` → decrement `reserved`

**Errors:** `409 INVALID_STATE_TRANSITION`, `403 FORBIDDEN`, `404 REQUEST_NOT_FOUND`

---

### 8. Pending approvals (manager)

| | |
|---|---|
| **Method** | `GET` |
| **Endpoint** | `/managers/:managerId/leave-requests/pending` |
| **Query params** | `page`, `pageSize`, `employeeId` (optional filter) |
| **Tables** | `leave_requests`, `employees` |
| **Idempotency** | N/A |

---

### 9. Approve leave request

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/leave-requests/:requestId/approve` |
| **Body** | `{ comment? }` |
| **Tables** | `leave_requests`, `employee_leave_accounts`, `leave_balance_ledger`, `leave_request_audit`, `idempotency_records` |
| **Idempotency** | **Yes** |

**Flow:** lock request + account → `PENDING` → `APPROVED` → ledger `RELEASE` + `DEBIT` → `reserved -= days`, `used += days`

**Errors:** `409 INVALID_STATE_TRANSITION`, `403 NOT_APPROVER`, `404 REQUEST_NOT_FOUND`

---

### 10. Reject leave request

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/leave-requests/:requestId/reject` |
| **Body** | `{ comment? }` |
| **Tables** | same as approve |
| **Idempotency** | **Yes** |

**Flow:** `PENDING` → `REJECTED` → ledger `RELEASE` only

---

### 11. Create leave type (admin)

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/leave-types` |
| **Body** | `{ code, name, isPaid? }` |
| **Tables** | `leave_types` |
| **Idempotency** | Optional |

**Errors:** `409 LEAVE_TYPE_EXISTS`

---

### 12. Create / version leave policy (admin)

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/leave-policies` |
| **Body** | `{ leaveTypeId, cycleType, annualEntitlement, accrualRules, carryForwardRules, expiryRules, effectiveFrom }` |
| **Tables** | `leave_policies`, `leave_policy_versions`, `leave_balance_ledger` (adjustment if mid-cycle) |
| **Idempotency** | Optional |

**Policy change example (25 → 20 days):** new version `effective_from`; future accruals use 20; existing balance unchanged; optional `POLICY_ADJUSTMENT` if cap applies.

---

### 13. Run accrual job (system)

| | |
|---|---|
| **Method** | `POST` |
| **Endpoint** | `/internal/leave-accrual/run` |
| **Query params** | `asOf` (date) |
| **Tables** | `employee_leave_accounts`, `leave_balance_ledger`, `leave_policy_versions` |
| **Idempotency** | `Idempotency-Key` per org+month |

---

## Concurrency strategy

1. **Pessimistic:** `SELECT * FROM employee_leave_accounts WHERE id = $1 FOR UPDATE`
2. **Optimistic:** compare `version` on update; retry on conflict
3. **Idempotency:** `idempotency_records` unique `(org_id, idempotency_key)` with 24h TTL
4. **State machine:** request status transitions enforced in service layer

## Scaling notes

- Partition `leave_balance_ledger` by `org_id` (hash) or time range
- Read replicas for history/reconstruct endpoints
- Balance list reads from `employee_leave_accounts` cache; ledger for audit only
- Async accrual/expiry via job queue per org shard
