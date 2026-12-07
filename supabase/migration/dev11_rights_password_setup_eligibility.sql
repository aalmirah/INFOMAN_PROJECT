-- Preserve the existing rights-save function and execution privileges while
-- allowing otherwise eligible User targets to require password setup.
BEGIN;

SET TRANSACTION ISOLATION LEVEL READ COMMITTED;

DO $migration$
DECLARE
  v_function_oid regprocedure;
  v_function_definition text;
  v_updated_definition text;
  v_target_password_guard constant text :=
    'OR v_target_profile.must_change_password IS DISTINCT FROM false';
  v_replacement_guard constant text :=
    'OR v_target_profile.must_change_password IS NULL';
BEGIN
  v_function_oid := pg_catalog.to_regprocedure(
    'public.dev07_save_user_permissions(uuid, uuid, bigint[], bigint[], bigint[])'
  );
  IF v_function_oid IS NULL THEN
    RAISE EXCEPTION 'Expected DEV07 rights-saving function is unavailable';
  END IF;

  v_function_definition := pg_catalog.pg_get_functiondef(v_function_oid);
  IF pg_catalog.strpos(v_function_definition, v_target_password_guard) = 0
     OR pg_catalog.strpos(
       v_function_definition,
       'v_actor_profile.must_change_password IS DISTINCT FROM false'
     ) = 0
     OR pg_catalog.strpos(
       v_function_definition,
       'v_target_profile.role IS DISTINCT FROM ''user'''
     ) = 0
     OR pg_catalog.strpos(
       v_function_definition,
       'auth.role() IS DISTINCT FROM ''service_role'''
     ) = 0
     OR pg_catalog.strpos(v_function_definition, 'p_actor_auth_id = p_target_auth_id') = 0 THEN
    RAISE EXCEPTION
      'DEV07 rights-saving function does not match the expected secured definition';
  END IF;

  IF (
    pg_catalog.length(v_function_definition) -
    pg_catalog.length(pg_catalog.replace(
      v_function_definition,
      v_target_password_guard,
      ''
    ))
  ) / pg_catalog.length(v_target_password_guard) <> 1 THEN
    RAISE EXCEPTION
      'Expected exactly one target password-setup guard in the DEV07 function';
  END IF;

  v_updated_definition := pg_catalog.replace(
    v_function_definition,
    v_target_password_guard,
    v_replacement_guard
  );
  IF v_updated_definition = v_function_definition
     OR pg_catalog.strpos(v_updated_definition, v_target_password_guard) <> 0
     OR pg_catalog.strpos(v_updated_definition, v_replacement_guard) = 0 THEN
    RAISE EXCEPTION 'Could not safely update DEV07 target password eligibility';
  END IF;

  EXECUTE v_updated_definition;
END;
$migration$;

COMMIT;
