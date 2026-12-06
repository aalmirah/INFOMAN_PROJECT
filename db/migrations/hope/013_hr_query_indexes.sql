CREATE INDEX employee_status_name_lookup_idx
  ON public.employee (status, lastname, firstname, empno);
DROP INDEX public.employee_status_idx;

CREATE INDEX department_status_name_lookup_idx
  ON public.department (status, deptname, deptcode);
DROP INDEX public.department_status_idx;

CREATE INDEX job_status_description_lookup_idx
  ON public.job (status, jobdesc, jobcode);
DROP INDEX public.job_status_idx;

CREATE INDEX jobhistory_empno_effdate_idx
  ON public.jobhistory (empno, effdate DESC);
DROP INDEX public.jobhistory_empno_idx;

CREATE INDEX sales_empno_status_salesdate_idx
  ON public.sales (empno, status, salesdate DESC);
DROP INDEX public.sales_empno_idx;

COMMENT ON INDEX public.employee_status_name_lookup_idx IS
  'Supports employee status filters with stable name ordering; replaces employee_status_idx.';
COMMENT ON INDEX public.department_status_name_lookup_idx IS
  'Supports department status filters with name ordering; replaces department_status_idx.';
COMMENT ON INDEX public.job_status_description_lookup_idx IS
  'Supports job status filters with description ordering; replaces job_status_idx.';
COMMENT ON INDEX public.jobhistory_empno_effdate_idx IS
  'Supports full employee job-history timelines and employee foreign-key checks; replaces jobhistory_empno_idx.';
COMMENT ON INDEX public.sales_empno_status_salesdate_idx IS
  'Supports employee foreign-key checks and active-sales lookups newest-first.';
