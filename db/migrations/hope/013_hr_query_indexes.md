# HR query indexes

Migration `013_hr_query_indexes.sql` adds indexes for the repository's common
HR access paths:

| Index | Query path |
|---|---|
| `employee_status_name_lookup_idx` | Filter employees by status and list them by last/first name |
| `department_status_name_lookup_idx` | Filter departments by status and order by name |
| `job_status_description_lookup_idx` | Filter jobs by status and order by description |
| `jobhistory_empno_effdate_idx` | Read a complete employee history newest-first and support employee FK checks |
| `sales_empno_status_salesdate_idx` | Find active sales for an employee, newest-first; its leading employee key also supports the sales/employee FK |

The employee, department, job, and job-history single-column indexes replaced
by the first four composites are redundant for their original leading-column
lookups. The existing job-history job/department FK indexes remain; the
employee sales FK index is replaced by a composite with the same leading key.
The active current-assignment and active effective-date
indexes from the earlier HR migrations are also retained.

Run `npm run db:hope:migrate` to apply the indexes. To inspect plans on a
disposable HOPE database with realistic row counts, run
`psql -v ON_ERROR_STOP=1 -d infoman_hope_test -f tests/s3-dba-06-hr-query-indexes.sql`.
The script prints `EXPLAIN (ANALYZE, BUFFERS)` plans, checks the expected
indexes, and rolls back its synthetic records. Use a disposable database
because `ANALYZE` refreshes planner statistics even though the fixture rows
are rolled back.
