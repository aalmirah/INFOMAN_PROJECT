# S4-DBA-04: Audit log query reference

## Scope and access

The application audit table is append-only and records row changes from
database triggers. Its fields, as defined in the repository's audit schema,
are:

| Column | Meaning |
|---|---|
| `audit_id` | Monotonic identity and stable tie-breaker |
| `table_name` | Changed relation |
| `action` | `ADD`, `EDIT`, `DELETE`, or `RESTORE` |
| `record_key` | Primary-key value(s), joined with `|` for composite keys |
| `old_values`, `new_values` | JSONB snapshots; `old_values` is NULL for ADD |
| `action_by` | Actor name recorded by the audit trigger |
| `action_at` | Timestamp with time zone |

Audit values can contain sensitive data. Read the log only through a
server-authorized administrative path; do not grant direct browser or
`authenticated` access. The query below is a reference query, not a new
view, endpoint, or grant.

## Parameterized filters

Pass optional filters as `$1` through `$6`: table, action, record key,
actor-name substring, inclusive start timestamp, and exclusive end timestamp.
`$7` is a validated page size and `$8` is a non-negative offset.

```sql
SELECT audit_id,
       table_name,
       action,
       record_key,
       old_values,
       new_values,
       action_by,
       action_at
FROM public.audit_log
WHERE ($1::text IS NULL OR table_name = $1::text)
  AND ($2::text IS NULL OR action = $2::text)
  AND ($3::text IS NULL OR record_key = $3::text)
  AND ($4::text IS NULL OR action_by ILIKE '%' || $4::text || '%')
  AND ($5::timestamptz IS NULL OR action_at >= $5::timestamptz)
  AND ($6::timestamptz IS NULL OR action_at < $6::timestamptz)
ORDER BY action_at DESC, audit_id DESC
LIMIT $7::integer
OFFSET $8::integer;
```

Validate the action against the four supported values, reject reversed time
ranges, and cap the page size in server code. Use exact `record_key` matching
for primary-key lookups; a substring search is a different, potentially
expensive operation. Do not concatenate filter values into SQL text.

## Performance and handling

The query orders newest-first and uses `audit_id` to make equal timestamps
deterministic. A bounded time range is preferable for large histories. An
optional-filter query may not use a selective plan for every combination;
measure representative filters with `EXPLAIN (ANALYZE, BUFFERS)` before
proposing an index. Avoid assuming that a leading-wildcard `ILIKE` on
`action_by` can use a B-tree index.

Return only the fields needed by the viewer. Keep JSON snapshots protected
throughout logging, API responses, downloads, and exports. Audit rows should
not be updated or physically deleted to implement retention; any retention
policy requires an explicit reviewed database procedure.

## Verification checklist

- An authorized administrative request can filter by table, action, key,
  actor, and time range, alone or in combination.
- An unauthorized role cannot read `audit_log` directly or via an unguarded
  endpoint.
- Pagination is bounded and deterministic; a request cannot select an
  unbounded result.
- Audit entries are append-only and the viewer does not expose unnecessary
  old/new JSON values.

The repository does not currently provide a dedicated S4 audit-query
verification script; verify against a disposable or approved development
database and confirm access control separately.
