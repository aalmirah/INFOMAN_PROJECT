CREATE UNIQUE INDEX jobhistory_active_empno_effdate_uq
  ON public.jobhistory (empno, effdate)
  WHERE status = 'Active';

COMMENT ON INDEX public.jobhistory_active_empno_effdate_uq IS
  'Allows at most one active job-history assignment per employee and effective date; inactive history rows do not occupy the effective-date slot.';
