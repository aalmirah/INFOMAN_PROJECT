\set ON_ERROR_STOP on
-- Disposable, network-isolated test database only; never run on a project.
DO $guard$
BEGIN
  IF current_database() <> 'dev07_synthetic_test'
     OR current_setting('dev07.synthetic_test', true) IS DISTINCT FROM 'yes' THEN
    RAISE EXCEPTION 'This fixture requires the disposable DEV07 synthetic test database';
  END IF;
END;
$guard$;

DO $test$
DECLARE
  v_actor constant uuid := '11111111-1111-4111-8111-111111111111';
  v_target constant uuid := '22222222-2222-4222-8222-222222222222';
  v_admin constant uuid := '33333333-3333-4333-8333-333333333333';
  v_access constant bigint := (SELECT right_id FROM public.rights WHERE code = 'customers.view');
  v_add constant bigint := (SELECT right_id FROM public.rights WHERE code = 'customers.add');
  v_edit constant bigint := (SELECT right_id FROM public.rights WHERE code = 'customers.edit');
  v_all bigint[] := ARRAY(SELECT right_id FROM public.rights ORDER BY right_id);
  v_result integer;
  v_message text;
BEGIN
  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_add]::bigint[]
    );
    RAISE EXCEPTION 'Action permission was accepted without Module Access';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'Action permissions require Module Access' THEN RAISE; END IF;
  END;

  IF (SELECT count(*) FROM public.audit_log) <> 0
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_access) IS DISTINCT FROM 'Active'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_add) IS DISTINCT FROM 'Inactive' THEN
    RAISE EXCEPTION 'Rejected action selection changed permissions';
  END IF;

  v_result := public.dev07_save_user_permissions(
    v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access, v_add]::bigint[]
  );
  IF v_result <> 1
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_access) IS DISTINCT FROM 'Active'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_add) IS DISTINCT FROM 'Active'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_edit) IS NOT NULL
     OR (SELECT count(*) FROM public.audit_log) <> 1
     OR (SELECT count(*) FROM public.audit_log WHERE table_name = 'user_permission'
       AND record_key = '20|' || v_add::text AND action_by = '10' AND action_at IS NOT NULL
       AND action = 'RESTORE'
       AND new_values->>'permission_change' = 'GRANT') <> 1 THEN
    RAISE EXCEPTION 'Action grant with Module Access or audit failed';
  END IF;

  v_result := public.dev07_save_user_permissions(
    v_actor, v_target, v_all, ARRAY[v_access, v_add]::bigint[], ARRAY[v_access]::bigint[]
  );
  IF v_result <> 1
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_access) IS DISTINCT FROM 'Active'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_add) IS DISTINCT FROM 'Inactive'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_edit) IS NOT NULL
     OR (SELECT count(*) FROM public.audit_log) <> 2 THEN
    RAISE EXCEPTION 'Module Access alone granted an action permission';
  END IF;

  v_result := public.dev07_save_user_permissions(
    v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access]::bigint[]
  );
  IF v_result <> 0 OR (SELECT count(*) FROM public.audit_log) <> 2 THEN
    RAISE EXCEPTION 'Unchanged permissions were modified or audited';
  END IF;

  UPDATE public.profiles SET must_change_password = true WHERE id = v_target;
  UPDATE public.app_user SET must_set_password = true WHERE user_id IN (10, 20);
  v_result := public.dev07_save_user_permissions(
    v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access]::bigint[]
  );
  IF v_result <> 0 THEN
    RAISE EXCEPTION 'Password-setup flags changed rights authorization';
  END IF;
  UPDATE public.profiles SET must_change_password = false WHERE id = v_target;
  UPDATE public.app_user SET must_set_password = false WHERE user_id IN (10, 20);

  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_target, v_all, ARRAY[v_add]::bigint[], ARRAY[v_access]::bigint[]
    );
    RAISE EXCEPTION 'Stale selection was accepted';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'Permissions changed; reload before saving' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_admin, v_all, ARRAY[]::bigint[], ARRAY[v_access]::bigint[]
    );
    RAISE EXCEPTION 'Admin could manage an Admin';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'Admins may manage only User rights' THEN RAISE; END IF;
  END;

  UPDATE public.profiles SET is_blocked = NULL WHERE id = v_actor;
  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access]::bigint[]
    );
    RAISE EXCEPTION 'Actor with null eligibility was accepted';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'Actor is not eligible to manage rights' THEN RAISE; END IF;
  END;
  UPDATE public.profiles SET is_blocked = false WHERE id = v_actor;

  UPDATE public.profiles SET must_change_password = NULL WHERE id = v_target;
  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access]::bigint[]
    );
    RAISE EXCEPTION 'Target with null eligibility was accepted';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'Target is not eligible for editable rights' THEN RAISE; END IF;
  END;
  UPDATE public.profiles SET must_change_password = false WHERE id = v_target;

  UPDATE public.rights SET module_id = 1 WHERE right_id = 4;
  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access]::bigint[]
    );
    RAISE EXCEPTION 'Misplaced catalogue right was accepted';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message <> 'Rights catalogue changed; reload before saving' THEN RAISE; END IF;
  END;
  UPDATE public.rights SET module_id = 2 WHERE right_id = 4;

  ALTER TABLE public.audit_log ADD CONSTRAINT reject_revoke_audits CHECK (action <> 'EDIT') NOT VALID;
  BEGIN
    PERFORM public.dev07_save_user_permissions(
      v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[]::bigint[]
    );
    RAISE EXCEPTION 'Failed audit was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_access) IS DISTINCT FROM 'Active'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_add) IS DISTINCT FROM 'Inactive'
     OR (SELECT count(*) FROM public.audit_log) <> 2 THEN
    RAISE EXCEPTION 'Permission change was not rolled back with failed audit';
  END IF;
  ALTER TABLE public.audit_log DROP CONSTRAINT reject_revoke_audits;

  UPDATE public.profiles SET is_blocked = true WHERE id = v_target;
  UPDATE public.app_user SET status = 'Inactive', is_blocked = true WHERE user_id = 20;
  v_result := public.dev07_save_user_permissions(
    v_actor, v_target, v_all, ARRAY[v_access]::bigint[], ARRAY[v_access, v_edit]::bigint[]
  );
  IF v_result <> 1
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_access) IS DISTINCT FROM 'Active'
     OR (SELECT status FROM public.user_permission WHERE user_id = 20 AND right_id = v_edit) IS DISTINCT FROM 'Active'
     OR (SELECT is_blocked FROM public.profiles WHERE id = v_target) IS DISTINCT FROM true
     OR (SELECT is_blocked FROM public.app_user WHERE user_id = 20) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Blocked User rights were unavailable or account status was changed';
  END IF;
END;
$test$;

GRANT SELECT, UPDATE ON public.profiles, public.app_user, public.role TO dev07_rls_owner;
GRANT SELECT ON public.module, public.rights, public.user_permission TO dev07_rls_owner;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER FUNCTION public.dev07_save_user_permissions(uuid, uuid, bigint[], bigint[], bigint[]) OWNER TO dev07_rls_owner;
DO $test$
BEGIN
  BEGIN
    PERFORM public.dev07_save_user_permissions(
      '11111111-1111-4111-8111-111111111111'::uuid,
      '22222222-2222-4222-8222-222222222222'::uuid,
      ARRAY(SELECT right_id FROM public.rights ORDER BY right_id),
      ARRAY[]::bigint[], ARRAY[]::bigint[]
    );
    RAISE EXCEPTION 'RLS-filtered function owner was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;

SELECT 'Synthetic PostgreSQL tests passed' AS result;
