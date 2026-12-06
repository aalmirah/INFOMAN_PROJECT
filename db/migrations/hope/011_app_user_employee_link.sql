CREATE UNIQUE INDEX app_user_employee_empno_uq
  ON public.app_user (employee_empno)
  WHERE employee_empno IS NOT NULL;

DROP INDEX public.app_user_employee_empno_idx;

ALTER TABLE public.app_user
  DROP CONSTRAINT app_user_employee_fk;

ALTER TABLE public.app_user
  ADD CONSTRAINT app_user_employee_fk
  FOREIGN KEY (employee_empno)
  REFERENCES public.employee (empno)
  ON UPDATE RESTRICT
  ON DELETE RESTRICT;

COMMENT ON INDEX public.app_user_employee_empno_uq IS
  'Enforces the optional one-to-one app_user-to-employee link while allowing multiple unlinked accounts.';

COMMENT ON CONSTRAINT app_user_employee_fk ON public.app_user IS
  'Linked employees cannot be physically deleted or have empno changed; soft-delete through employee.status instead.';

COMMENT ON COLUMN public.app_user.employee_empno IS
  'Optional unique link to employee.empno; NULL is allowed for accounts without an employee. The FK restricts employee key changes and physical deletion.';
