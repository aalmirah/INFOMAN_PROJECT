-- Rollback-only integration test for migration 011.
BEGIN;

INSERT INTO public.employee
  (empno, lastname, firstname, hiredate, status)
VALUES
  ('U-901', 'Link', 'One', CURRENT_DATE - 400, 'Active'),
  ('U-902', 'Link', 'Two', CURRENT_DATE - 400, 'Active'),
  ('U-903', 'Link', 'Three', CURRENT_DATE - 400, 'Active'),
  ('U-904', 'NoLink', 'Four', CURRENT_DATE - 400, 'Active');

INSERT INTO public.app_user
  (first_name, last_name, email, role_id, employee_empno)
VALUES
  ('S3 DBA03', 'Linked One', 's3dba03-linked-one@example.test',
   (SELECT role_id FROM public.role WHERE name = 'User'), 'U-901'),
  ('S3 DBA03', 'Linked Two', 's3dba03-linked-two@example.test',
   (SELECT role_id FROM public.role WHERE name = 'User'), 'U-902'),
  ('S3 DBA03', 'Unlinked One', 's3dba03-unlinked-one@example.test',
   (SELECT role_id FROM public.role WHERE name = 'User'), NULL),
  ('S3 DBA03', 'Unlinked Two', 's3dba03-unlinked-two@example.test',
   (SELECT role_id FROM public.role WHERE name = 'User'), NULL);

DO $test$
DECLARE
  v_actual integer;
  v_constraint_name text;
BEGIN
  SELECT count(*)::integer INTO v_actual
  FROM public.app_user
  WHERE email LIKE 's3dba03-unlinked-%'
    AND employee_empno IS NULL;
  IF v_actual <> 2 THEN
    RAISE EXCEPTION 'Multiple unlinked accounts must remain valid; got %', v_actual;
  END IF;

  BEGIN
    INSERT INTO public.app_user
      (first_name, last_name, email, role_id, employee_empno)
    VALUES
      ('S3 DBA03', 'Duplicate', 's3dba03-duplicate@example.test',
       (SELECT role_id FROM public.role WHERE name = 'User'), 'U-901');
    RAISE EXCEPTION 'Expected duplicate employee link to fail';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'app_user_employee_empno_uq' THEN
      RAISE EXCEPTION 'Unexpected duplicate-link constraint: %', v_constraint_name;
    END IF;
  END;

  BEGIN
    INSERT INTO public.app_user
      (first_name, last_name, email, role_id, employee_empno)
    VALUES
      ('S3 DBA03', 'Invalid', 's3dba03-invalid@example.test',
       (SELECT role_id FROM public.role WHERE name = 'User'), 'U-999');
    RAISE EXCEPTION 'Expected unknown employee reference to fail';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'app_user_employee_fk' THEN
      RAISE EXCEPTION 'Unexpected invalid-reference constraint: %', v_constraint_name;
    END IF;
  END;

  BEGIN
    UPDATE public.app_user
    SET employee_empno = 'U-901'
    WHERE email = 's3dba03-linked-two@example.test';
    RAISE EXCEPTION 'Expected duplicate employee reassignment to fail';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'app_user_employee_empno_uq' THEN
      RAISE EXCEPTION 'Unexpected reassignment constraint: %', v_constraint_name;
    END IF;
  END;

  BEGIN
    UPDATE public.employee
    SET empno = 'U-911'
    WHERE empno = 'U-901';
    RAISE EXCEPTION 'Expected linked employee identifier update to fail';
  EXCEPTION WHEN restrict_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'app_user_employee_fk' THEN
      RAISE EXCEPTION 'Unexpected employee-update constraint: %', v_constraint_name;
    END IF;
  END;

  BEGIN
    DELETE FROM public.employee WHERE empno = 'U-901';
    RAISE EXCEPTION 'Expected linked employee deletion to fail';
  EXCEPTION WHEN restrict_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name IS DISTINCT FROM 'app_user_employee_fk' THEN
      RAISE EXCEPTION 'Unexpected employee-delete constraint: %', v_constraint_name;
    END IF;
  END;

  UPDATE public.employee
  SET status = 'Inactive'
  WHERE empno = 'U-901';

  SELECT count(*)::integer INTO v_actual
  FROM public.app_user AS u
  JOIN public.employee AS e ON e.empno = u.employee_empno
  WHERE u.email = 's3dba03-linked-one@example.test'
    AND u.status = 'Active'
    AND e.status = 'Inactive';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Soft-deleting a linked employee must preserve the active account and link';
  END IF;

  UPDATE public.app_user
  SET employee_empno = 'U-903'
  WHERE email = 's3dba03-linked-one@example.test';

  SELECT count(*)::integer INTO v_actual
  FROM public.app_user
  WHERE email = 's3dba03-linked-one@example.test'
    AND employee_empno = 'U-903'
    AND status = 'Active';
  IF v_actual <> 1 THEN
    RAISE EXCEPTION 'Reassigning an account to an unlinked employee must succeed';
  END IF;

  UPDATE public.employee
  SET empno = 'U-914'
  WHERE empno = 'U-904';
  DELETE FROM public.employee WHERE empno = 'U-914';

  SELECT count(*)::integer INTO v_actual
  FROM public.employee
  WHERE empno = 'U-914';
  IF v_actual <> 0 THEN
    RAISE EXCEPTION 'An unlinked employee must be updateable and deletable';
  END IF;

  SELECT count(*)::integer INTO v_actual
  FROM public.app_user
  WHERE email LIKE 's3dba03-unlinked-%'
    AND status = 'Active'
    AND employee_empno IS NULL;
  IF v_actual <> 2 THEN
    RAISE EXCEPTION 'Unlinked accounts must remain active and unchanged; got %', v_actual;
  END IF;
END;
$test$;

ROLLBACK;
