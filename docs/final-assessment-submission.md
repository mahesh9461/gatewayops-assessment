# GatewayOps Final Assessment Submission

## Executive summary

Issues 2–10 were corrected and verified to the extent described below. Problem 1 was **not reproduced and was not changed**. The pre-existing database was not reset, seeded, or modified; all SQL checks were read-only. The response contract for `/api/v1/logs` remains `{ logs, meta }`.

## Verification environment and results

- Confirmed the original Compose containers belong to this checkout by their Compose project and working-directory labels. Ran integration checks against separate assessment containers and stopped only those containers afterward.
- The original database remained unchanged at 10,000 `api_logs` records. Read-only SQL returned 200 Payment Service 5xx records and 10,000 records on 2026-12-18 UTC.
- Final API regression suite: **6 passed, 0 failed**. It covers authorization, uncached/range-specific summaries, RPM, both login-failure event types in the query, combined filters, and same-day date bounds.
- API TypeScript build and web Next.js production build both succeeded. The API/web Docker images were rebuilt successfully. `docker compose build` first failed because the configured `docker-credential-desktop` helper was unavailable; direct `docker build` commands succeeded using an isolated empty Docker config and the active Docker Desktop socket.
- Browser verification against the final images passed: combined service/5xx filters showed 10 of 200 matching rows; the dashboard Total Requests KPI changed from 10,000 to 0 for an empty date range.
- Five local API timings after the filter changes: unfiltered **1.94–2.96 ms**; Payment Service 5xx **2.16–2.89 ms**. These measurements are for the available seeded 10,000-row dataset, not the reported production-scale dataset.
- A secret scan of changed additions found only dummy regression-test credentials. Existing development placeholders remain in `docker-compose.yml`; no credentials were added.

## Problem 1 — Inaccurate Dashboard Totals (High)

**Root cause and impact:** The reported 15–20% inflation could not be reproduced, so its root cause remains unknown. The seeded database returned 10,000 from `COUNT(*)`, and the dashboard summary API returned 10,000 for the matching range. The stated impact would be misleading operational decisions if this mismatch occurs in another dataset or range.

**Fix and diff:** No code change. The summary query already counts `api_logs`; changing it without reproducing the mismatch would be speculative. Relevant code: [metrics.repository.ts](../apps/api/src/repositories/metrics.repository.ts).

**Tests and results:** Compared the read-only SQL count (`10,000`) with the summary API total (`10,000`) and the dashboard card (`10,000`). No mismatch observed.

**Prevention:** Add a fixture-backed metric/SQL parity test using identical time bounds, timezone, and filters. When investigating future reports, capture the exact displayed range and query against the same database snapshot.

**Limitation:** Problem 1 is **not claimed fixed**.

## Problem 2 — Incomplete API Log Pagination (Medium)

**Root cause and impact:** The offset used `page * limit`, skipping the first ten rows on page 1 and shifting later pages. Ordering only by timestamp also left tied timestamps nondeterministic. Users could miss or see inconsistent logs.

**Fix and diff:** Offset now starts at `(page - 1) * limit`; timestamp ordering has an ID tie-breaker, and page/limit are clamped to at least one.

```diff
- const offset = page * limit;
+ const offset = (page - 1) * limit;
+ .orderBy('api_logs.created_at', 'desc')
+ .orderBy('api_logs.id', 'desc')
```

Relevant code: [logs.repository.ts](../apps/api/src/repositories/logs.repository.ts), [logs.service.ts](../apps/api/src/services/logs.service.ts).

**Tests and results:** Verified pages 1, 2, 500, 501, 999, and 1000 against the seeded data; each returned the expected ten rows, neighboring pages did not overlap, and page 1000 was reachable. Metadata consistently reported 10,000 records and 1,000 pages.

**Prevention:** Keep page-boundary and tie-order tests, including the first and last pages, in the API regression suite.

## Problem 3 — Dashboard Metrics Don't Refresh (High)

**Root cause and impact:** Summary data was cached under one global Redis key for an hour. The cache key ignored the selected date range, and newly inserted data did not invalidate it, so refreshes could return stale or mismatched cards.

**Fix and diff:** Removed summary caching so each request reads fresh repository results.

```diff
- const cached = await redis.get('metrics:summary');
- if (cached) return JSON.parse(cached);
- await redis.setEx(cacheKey, 3600, JSON.stringify(summary));
+ return await metricsRepo.getSummary(from, to);
```

Relevant code: [metrics.service.ts](../apps/api/src/services/metrics.service.ts).

**Tests and results:** Regression test verifies each call reaches the repository with its own range and fresh result. Dashboard/API range checks passed. No database rows were inserted to test cache invalidation; cache removal means that write scenario no longer depends on invalidation.

**Prevention:** If caching is reintroduced, include all query parameters in cache keys and add expiry/invalidation tests for writes.

## Problem 4 — Combined Filters Return Wrong Results (Medium)

**Root cause and impact:** The status predicate used `orWhere`, so a service condition could be bypassed and unrelated services included. Status class 5xx also needed an explicit 500–599 range.

**Fix and diff:** Service and status predicates are now chained as AND conditions; status class 5 maps to 500–599.

```diff
- query = query.orWhere('status_code', statusCode);
+ query = query.whereBetween('api_logs.status_code', [500, 599]);
```

Relevant code: [logs.repository.ts](../apps/api/src/repositories/logs.repository.ts).

**Tests and results:** SQL and API both returned 200 Payment Service 5xx rows. The browser displayed ten Payment Service rows in the 200-result filtered set.

**Prevention:** Add query-level AND assertions and a seeded integration test for each service/status combination.

## Problem 5 — Rate Limit Calculations Are Wrong (High)

**Root cause and impact:** The previous formula floored the elapsed time to whole minutes, then floored the request rate. Partial-minute windows therefore lost precision. The reported example of 1,000 requests over 90 seconds producing about 555 does **not** match the old source formula: it would calculate 1,000 after flooring the 90-second duration to one minute. That specific symptom was not reproduced.

**Fix and diff:** Normalize by exact elapsed seconds and round the displayed result to two decimal places.

```diff
- const totalMinutes = Math.floor(windowSeconds / 60);
- const rpm = totalMinutes > 0 ? Math.floor(totalRequests / totalMinutes) : 0;
+ const rpm = windowSeconds > 0
+   ? calculateRequestsPerMinute(totalRequests, windowSeconds)
+   : 0;
```

Relevant code: [rateLimits.repository.ts](../apps/api/src/repositories/rateLimits.repository.ts).

**Tests and results:** Unit checks passed for 1,000/90s = 666.67 RPM, 1,000/60s = 1,000 RPM, and 500/30s = 1,000 RPM.

**Prevention:** Test known counts over whole- and partial-minute windows, as well as zero/invalid durations.

## Problem 6 — Failed Login Count Is Too Low (High)

**Root cause and impact:** The query counted only `login_failure`, excluding the supported `failed_login` event type. This could understate authentication failures and weaken security reporting.

**Fix and diff:** Both event names are defined in one constant and included in auth stats and the summary metrics.

```diff
- .where('event_type', 'login_failure')
+ .whereIn('event_type', LOGIN_FAILURE_EVENT_TYPES)
```

Relevant code: [authEvents.ts](../apps/api/src/constants/authEvents.ts), [auth.repository.ts](../apps/api/src/repositories/auth.repository.ts), [metrics.repository.ts](../apps/api/src/repositories/metrics.repository.ts).

**Tests and results:** Regression test confirmed the generated query binds both event names and date bounds. The live database contained 250 `login_failure` records and **no `failed_login` records**, so the additional live-data count could not be verified.

**Prevention:** Use a shared event-type enum/constant at ingestion and reporting boundaries; retain tests that cover every supported legacy event name.

## Problem 7 — API Logs Endpoint Is Slow at Scale (High)

**Root cause and impact:** The logs query fetched service names once per returned row (N+1 queries), adding database round trips. Filters/counts also needed to share one query definition for consistent results.

**Fix and diff:** Joined `services` in the main query, reused its predicates for the count, and removed per-row lookups.

```diff
+ .leftJoin('services', 'api_logs.service_id', 'services.id')
+ .select('api_logs.*', 'services.name as service_name')
...
- for (const log of logs) await db('services').where('id', log.service_id).first();
```

Relevant code: [logs.repository.ts](../apps/api/src/repositories/logs.repository.ts).

**Tests and results:** After filter corrections, five live requests measured 1.94–2.96 ms unfiltered and 2.16–2.89 ms with Payment Service 5xx filters, all below 500 ms. The reported 8–15 seconds was not reproduced on the available 10,000-row dataset.

**Prevention:** Benchmark a representative production-size fixture with the actual filters; add query-count checks and inspect `EXPLAIN ANALYZE` before selecting indexes.

**Limitation:** Production-scale latency and index behavior remain unverified; no schema/index change was justified by this dataset.

## Problem 8 — Non-Admin Users Can Access Admin Endpoint (Critical)

**Root cause and impact:** The route registered the controller before `roleGuard`. Since the controller sent the response, the authorization handler could run too late, exposing detailed metrics to non-admin users.

**Fix and diff:** Route order is now authentication, admin-role check, then controller.

```diff
- router.get('/admin/detailed', controllerHandler, roleGuard('admin'));
+ router.get('/admin/detailed', authMiddleware, roleGuard('admin'), controllerHandler);
```

Relevant code: [metrics.routes.ts](../apps/api/src/routes/metrics.routes.ts).

**Tests and results:** Route regression test returned **401** unauthenticated, **403** for a viewer, and **200** for an admin; the controller was not called for unauthorized requests.

**Prevention:** Test protected routes for unauthenticated, non-admin, and admin roles, and apply route-level authorization consistently.

## Problem 9 — Dashboard Cards and Charts Show Different Values (Medium)

**Root cause and impact:** The summary-card query did not consistently use the selected date range and used a cache key shared by every range, while chart queries were range-specific. Cards and charts could show different periods.

**Fix and diff:** The dashboard uses the shared summary hook with the selected range; the query key includes both bounds. The date picker converts local input values to ISO timestamps for API requests.

```diff
- queryKey: ['metrics', 'summary']
+ queryKey: ['metrics', 'summary', from, to]
```

Relevant code: [page.tsx](../apps/web/src/app/page.tsx), [useDashboardMetrics.ts](../apps/web/src/hooks/useDashboardMetrics.ts), [DateRangePicker.tsx](../apps/web/src/components/ui/DateRangePicker.tsx).

**Tests and results:** Browser test showed Total Requests change from 10,000 for the seeded range to 0 for a no-data range; the summary endpoint returned data for the requested range.

**Prevention:** Keep all range-driven widgets on the same range state and query-key convention; add UI tests asserting cards and charts update together.

## Problem 10 — Single-Day Date Filter Returns No Results (Medium)

**Root cause and impact:** A date-only start and end were both treated as midnight instants. A same-day range therefore covered only the start instant rather than that full calendar day.

**Fix and diff:** Date-only bounds are normalized to UTC midnight; the end is advanced one day and treated as exclusive. Timestamp bounds retain their existing inclusive upper-bound behavior.

```diff
+ if (toIsDateOnly) end.setUTCDate(end.getUTCDate() + 1);
+ query = query.where('api_logs.created_at', '>=', dateRange.from);
+ query = dateRange.toExclusive
+   ? query.where('api_logs.created_at', '<', dateRange.to)
+   : query.where('api_logs.created_at', '<=', dateRange.to);
```

Relevant code: [logs.repository.ts](../apps/api/src/repositories/logs.repository.ts), [LogFilters.tsx](../apps/web/src/components/logs/LogFilters.tsx).

**Tests and results:** Unit test confirmed the UTC `[2024-06-01 00:00, 2024-06-02 00:00)` bounds. Live API and SQL both returned 10,000 records for 2026-12-18; the browser same-day filter also returned the expected matching records.

**Prevention:** Maintain explicit tests for date-only, timestamp, timezone, and invalid/reversed ranges.

## Remaining risks and limitations

- **Problem 1 remains unresolved** pending a reproducible mismatch and an example range/database snapshot.
- **Scale testing:** The 8–15 second logs latency was not reproduced beyond the available 10,000-row dataset.
- **Failed-login data:** The live dataset has no `failed_login` rows; only query generation for that event type was verified.
- **Other API authorization:** Inspection shows the new auth guard is specific to `/metrics/admin/detailed`; other route groups do not mount authentication middleware. Their intended exposure should be reviewed separately.
- **Separate Docker health-check issue:** The existing API health check invokes `curl`, but the API image does not install it. The original API container therefore remains marked unhealthy even though the health endpoint responded successfully. This was not changed as part of these ten fixes.
- **Dependency audit warnings:** Image builds reported unresolved npm audit counts (API: one moderate and one high; web: one high and one critical). The findings were not individually triaged in this task.
- **Secrets/configuration:** No new real credentials were added. The regression test uses dummy values. Development placeholder credentials in the existing Compose file remain unsuitable for production.

The original API/web/Postgres/Redis Compose services were left running; only the two disposable assessment containers were stopped. The database remained at 10,000 log rows.
