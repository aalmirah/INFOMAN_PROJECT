CREATE INDEX IF NOT EXISTS jobhistory_active_current_assignment_idx
  ON public.jobhistory (empno, effdate DESC, jobcode ASC, deptcode ASC)
  WHERE status = 'Active';

CREATE VIEW public.employee_current_assignment_admin
  WITH (security_barrier = true) AS
SELECT
  e.empno,
  e.firstname,
  e.lastname,
  e.hiredate,
  e.sepdate,
  e.status AS employee_status,
  e.stamp AS employee_stamp,
  (e.status = 'Active' AND (e.sepdate IS NULL OR e.sepdate >= CURRENT_DATE))
    AS is_current_employee,
  LEAST(COALESCE(e.sepdate, CURRENT_DATE), CURRENT_DATE)
    AS assignment_as_of_date,
  assignment.jobcode,
  j.jobdesc,
  j.status AS job_status,
  assignment.deptcode,
  d.deptname,
  d.status AS department_status,
  assignment.effdate,
  assignment.salary,
  assignment.status AS jobhistory_status,
  assignment.stamp AS jobhistory_stamp
FROM public.employee AS e
LEFT JOIN LATERAL (
  SELECT
    jh.jobcode,
    jh.deptcode,
    jh.effdate,
    jh.salary,
    jh.status,
    jh.stamp
  FROM public.jobhistory AS jh
  WHERE jh.empno = e.empno
    AND jh.status = 'Active'
    AND jh.effdate <= LEAST(COALESCE(e.sepdate, CURRENT_DATE), CURRENT_DATE)
  ORDER BY jh.effdate DESC, jh.jobcode ASC, jh.deptcode ASC
  LIMIT 1
) AS assignment ON true
LEFT JOIN public.job AS j ON j.jobcode = assignment.jobcode
LEFT JOIN public.department AS d ON d.deptcode = assignment.deptcode
WHERE public.app_actor_role() IN ('Admin', 'Superadmin');

CREATE VIEW public.employee_current_assignment_active
  WITH (security_barrier = true) AS
SELECT
  e.empno,
  e.firstname,
  e.lastname,
  e.hiredate,
  e.sepdate,
  (e.status = 'Active' AND (e.sepdate IS NULL OR e.sepdate >= CURRENT_DATE))
    AS is_current_employee,
  LEAST(COALESCE(e.sepdate, CURRENT_DATE), CURRENT_DATE)
    AS assignment_as_of_date,
  assignment.jobcode,
  j.jobdesc,
  assignment.deptcode,
  d.deptname,
  assignment.effdate,
  assignment.salary
FROM public.employee AS e
LEFT JOIN LATERAL (
  SELECT
    jh.jobcode,
    jh.deptcode,
    jh.effdate,
    jh.salary
  FROM public.jobhistory AS jh
  WHERE jh.empno = e.empno
    AND jh.status = 'Active'
    AND jh.effdate <= LEAST(COALESCE(e.sepdate, CURRENT_DATE), CURRENT_DATE)
  ORDER BY jh.effdate DESC, jh.jobcode ASC, jh.deptcode ASC
  LIMIT 1
) AS assignment ON true
LEFT JOIN public.job AS j ON j.jobcode = assignment.jobcode
LEFT JOIN public.department AS d ON d.deptcode = assignment.deptcode
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND e.status = 'Active'
  AND (e.sepdate IS NULL OR e.sepdate >= CURRENT_DATE);

COMMENT ON VIEW public.employee_current_assignment_admin IS
  'One row per employee for Admin/Superadmin, including inactive records and administrative metadata; assignment is the latest active job-history row effective by the current date or separation date.';

COMMENT ON VIEW public.employee_current_assignment_active IS
  'Active, non-separated employee rows without status or stamp metadata; current assignment uses the latest active job-history row effective by the current date.';

GRANT SELECT ON
  public.employee_current_assignment_admin,
  public.employee_current_assignment_active
TO PUBLIC;
