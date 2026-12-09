-- Rollback-only integration test for migration 010.
BEGIN;

INSERT INTO public.job (jobcode, jobdesc) VALUES
  ('R901', 'QA Role One'),
  ('R902', 'QA Role Two'),
  ('R903', 'QA Role Three');

INSERT INTO public.department (deptcode, deptname) VALUES
  ('R901', 'QA Dept One'),
  ('R902', 'QA Dept Two');

INSERT INTO public.employee
  (empno, lastname, firstname, hiredate, status)
VALUES
  ('R-901', 'History', 'One', CURRENT_DATE - 400, 'Active'),
  ('R-902', 'History', 'Two', CURRENT_DATE - 400, 'Active');

INSERT INTO public.jobhistory
  (empno, jobcode, effdate, salary, deptcode, status)
VALUES
  ('R-901', 'R901', CURRENT_DATE - 30, 40000, 'R901', 'Inactive'),
  ('R-901', 'R902', CURRENT_DATE - 30, 45000, 'R902', 'Active'),
  ('R-901', 'R903', CURRENT_DATE - 15, 50000, 'R901', 'Active'),
  ('R-902', 'R901', CURRENT_DATE - 30, 40000, 'R901', 'Active');

DO $test$
DECLARE
  v_actual integer;
  v_constraint_name text;
BEGIN
  SELECT count(*)::integer INTO v_actual
  FROM public.jobhistory
  WHERE empno = 'R-901'
    AND effdate = CURRENT_DATE - 30
    AND status = 'Active';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Inactive history must not block one active replacement; got % active rows', v_actual;
  END IF;

  BEGIN
    INSERT INTO public.jobhistory
      (empno, jobcode, effdate, salary, deptcode, status)
    VALUES
      ('R-901', 'R903', CURRENT_DATE - 30, 47000, 'R902', 'Active');
    RAISE EXCEPTION 'Expected duplicate active effective date to fail';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'jobhistory_active_empno_effdate_uq' THEN
      RAISE EXCEPTION 'Unexpected insert conflict constraint: %', v_constraint_name;
    END IF;
  END;

  BEGIN
    UPDATE public.jobhistory
    SET status = 'Active'
    WHERE empno = 'R-901'
      AND jobcode = 'R901'
      AND effdate = CURRENT_DATE - 30;
    RAISE EXCEPTION 'Expected conflicting history restore to fail';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'jobhistory_active_empno_effdate_uq' THEN
      RAISE EXCEPTION 'Unexpected restore conflict constraint: %', v_constraint_name;
    END IF;
  END;

  UPDATE public.jobhistory
  SET status = 'Inactive'
  WHERE empno = 'R-901'
    AND jobcode = 'R902'
    AND effdate = CURRENT_DATE - 30;

  UPDATE public.jobhistory
  SET status = 'Active'
  WHERE empno = 'R-901'
    AND jobcode = 'R901'
    AND effdate = CURRENT_DATE - 30;

  SELECT count(*)::integer INTO v_actual
  FROM public.jobhistory
  WHERE empno = 'R-901'
    AND status = 'Active';
  IF v_actual <> 2 THEN
    RAISE EXCEPTION 'Different effective dates must remain valid; expected 2 active rows, got %', v_actual;
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.jobhistory
  WHERE empno = 'R-901'
    AND effdate = CURRENT_DATE - 30
    AND status = 'Active';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Soft-deactivation must leave one active replacement; got %', v_actual;
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.jobhistory
  WHERE effdate = CURRENT_DATE - 30
    AND status = 'Active';
  IF v_actual <> 2 THEN
    RAISE EXCEPTION 'Different employees may share an effective date; got % active rows', v_actual;
  END IF;
END;
$test$;

ROLLBACK;
