BEGIN;

CREATE OR REPLACE FUNCTION public.assert_account_email_admin_or_superadmin(
  p_actor_auth_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_actor_profile public.profiles%ROWTYPE;
  v_actor public.app_user%ROWTYPE;
  v_actor_role public.role%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_actor_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Administrator Auth user ID is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT profile.*
  INTO v_actor_profile
  FROM public.profiles AS profile
  WHERE profile.id = p_actor_auth_user_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Administrator profile was not found'
      USING ERRCODE = '42501';
  END IF;

  SELECT erp_user.*
  INTO v_actor
  FROM public.app_user AS erp_user
  WHERE erp_user.auth_user_id = p_actor_auth_user_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Administrator ERP account was not found'
      USING ERRCODE = '42501';
  END IF;

  SELECT erp_role.*
  INTO v_actor_role
  FROM public.role AS erp_role
  WHERE erp_role.role_id = v_actor.role_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Administrator ERP role was not found'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_profile.role IS NULL
     OR v_actor_profile.role NOT IN ('admin', 'superadmin')
     OR v_actor_profile.approval_status IS DISTINCT FROM 'approved'
     OR v_actor_profile.is_active IS DISTINCT FROM true
     OR v_actor_profile.is_blocked IS DISTINCT FROM false
     OR v_actor_profile.must_change_password IS DISTINCT FROM false
     OR v_actor.user_id IS NULL
     OR v_actor.user_id <= 0
     OR v_actor.auth_user_id IS DISTINCT FROM p_actor_auth_user_id
     OR v_actor.status IS DISTINCT FROM 'Active'
     OR v_actor.is_blocked IS DISTINCT FROM false
     OR v_actor_role.status IS DISTINCT FROM 'Active'
     OR pg_catalog.lower(v_actor_role.name) IS DISTINCT FROM v_actor_profile.role THEN
    RAISE EXCEPTION 'Actor is not an active Admin or Superadmin'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

ALTER FUNCTION public.assert_account_email_admin_or_superadmin(uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assert_account_email_admin_or_superadmin(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.approve_pending_user_with_email(
  p_actor_auth_user_id uuid,
  p_target_auth_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_target public.profiles%ROWTYPE;
  v_event_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_target_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Target Auth user ID is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_actor_auth_user_id = p_target_auth_user_id THEN
    RAISE EXCEPTION 'Administrators cannot approve their own account'
      USING ERRCODE = '42501';
  END IF;

  PERFORM public.assert_account_email_admin_or_superadmin(p_actor_auth_user_id);

  SELECT profile.*
  INTO v_target
  FROM public.profiles AS profile
  WHERE profile.id = p_target_auth_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_target.role IS DISTINCT FROM 'user'
     OR v_target.approval_status IS DISTINCT FROM 'pending'
     OR v_target.is_active IS DISTINCT FROM true
     OR v_target.is_blocked IS DISTINCT FROM false THEN
    RETURN NULL;
  END IF;

  UPDATE public.profiles AS profile
  SET
    approval_status = 'approved',
    must_change_password = true
  WHERE profile.id = p_target_auth_user_id
    AND profile.role = 'user'
    AND profile.approval_status = 'pending'
    AND profile.is_active IS TRUE
    AND profile.is_blocked IS FALSE
  RETURNING profile.* INTO v_target;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_target.email IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(v_target.email)) = 0 THEN
    RAISE EXCEPTION 'Target email is required for an approval notification'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.account_email_outbox (
    profile_id,
    profile_id_snapshot,
    notification_type,
    transition_id,
    recipient_email,
    recipient_first_name,
    recipient_last_name,
    status
  )
  VALUES (
    v_target.id,
    v_target.id,
    'account_approved',
    pg_catalog.txid_current(),
    v_target.email,
    v_target.first_name,
    v_target.last_name,
    'awaiting_provisioning'
  )
  ON CONFLICT ON CONSTRAINT account_email_outbox_transition_unique
    DO NOTHING
  RETURNING event_id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RAISE EXCEPTION 'Approval event already exists for this transition'
      USING ERRCODE = '23505';
  END IF;

  RETURN v_event_id;
END;
$function$;

ALTER FUNCTION public.approve_pending_user_with_email(uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.approve_pending_user_with_email(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_pending_user_with_email(uuid, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reject_pending_user_with_email(
  p_actor_auth_user_id uuid,
  p_target_auth_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_target public.profiles%ROWTYPE;
  v_event_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_target_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Target Auth user ID is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_actor_auth_user_id = p_target_auth_user_id THEN
    RAISE EXCEPTION 'Administrators cannot reject their own account'
      USING ERRCODE = '42501';
  END IF;

  PERFORM public.assert_account_email_admin_or_superadmin(p_actor_auth_user_id);

  SELECT profile.*
  INTO v_target
  FROM public.profiles AS profile
  WHERE profile.id = p_target_auth_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_target.role IS DISTINCT FROM 'user'
     OR v_target.approval_status IS DISTINCT FROM 'pending' THEN
    RETURN NULL;
  END IF;

  UPDATE public.profiles AS profile
  SET approval_status = 'rejected'
  WHERE profile.id = p_target_auth_user_id
    AND profile.role = 'user'
    AND profile.approval_status = 'pending'
  RETURNING profile.* INTO v_target;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_target.email IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(v_target.email)) = 0 THEN
    RAISE EXCEPTION 'Target email is required for a rejection notification'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.account_email_outbox (
    profile_id,
    profile_id_snapshot,
    notification_type,
    transition_id,
    recipient_email,
    recipient_first_name,
    recipient_last_name,
    status,
    next_attempt_at
  )
  VALUES (
    v_target.id,
    v_target.id,
    'account_rejected',
    pg_catalog.txid_current(),
    v_target.email,
    v_target.first_name,
    v_target.last_name,
    'queued',
    pg_catalog.clock_timestamp()
  )
  ON CONFLICT ON CONSTRAINT account_email_outbox_transition_unique
    DO NOTHING
  RETURNING event_id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RAISE EXCEPTION 'Rejection event already exists for this transition'
      USING ERRCODE = '23505';
  END IF;

  RETURN v_event_id;
END;
$function$;

ALTER FUNCTION public.reject_pending_user_with_email(uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_pending_user_with_email(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_pending_user_with_email(uuid, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.dev07_save_user_permissions(
  p_actor_auth_id uuid,
  p_target_auth_id uuid,
  p_catalogue bigint[],
  p_expected bigint[],
  p_selected bigint[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_actor_profile public.profiles%ROWTYPE;
  v_target_profile public.profiles%ROWTYPE;
  v_actor public.app_user%ROWTYPE;
  v_target public.app_user%ROWTYPE;
  v_actor_role public.role%ROWTYPE;
  v_target_role public.role%ROWTYPE;
  v_old public.user_permission%ROWTYPE;
  v_new public.user_permission%ROWTYPE;
  v_catalogue bigint[];
  v_expected bigint[];
  v_selected bigint[];
  v_current bigint[];
  v_right_id bigint;
  v_action text;
  v_change text;
  v_record_key text;
  v_old_values jsonb;
  v_changes integer := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_actor_auth_id IS NULL OR p_target_auth_id IS NULL
     OR p_catalogue IS NULL OR p_expected IS NULL OR p_selected IS NULL THEN
    RAISE EXCEPTION 'Actor, target, catalogue, expected and selected rights are required';
  END IF;
  IF p_actor_auth_id = p_target_auth_id THEN
    RAISE EXCEPTION 'Actors cannot manage their own rights';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Rights saving requires READ COMMITTED isolation';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(174545, 7);

  IF pg_catalog.row_security_active('public.profiles'::pg_catalog.regclass)
     OR pg_catalog.row_security_active('public.app_user'::pg_catalog.regclass)
     OR pg_catalog.row_security_active('public.role'::pg_catalog.regclass)
     OR pg_catalog.row_security_active('public.module'::pg_catalog.regclass)
     OR pg_catalog.row_security_active('public.rights'::pg_catalog.regclass)
     OR pg_catalog.row_security_active('public.user_permission'::pg_catalog.regclass)
     OR pg_catalog.row_security_active('public.audit_log'::pg_catalog.regclass) THEN
    RAISE EXCEPTION 'Function owner no longer bypasses RLS on every table it uses';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.unnest(p_catalogue) AS x(id) WHERE x.id IS NULL)
     OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_expected) AS x(id) WHERE x.id IS NULL)
     OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_selected) AS x(id) WHERE x.id IS NULL) THEN
    RAISE EXCEPTION 'Rights lists cannot contain null values';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT id ORDER BY id), ARRAY[]::bigint[])
    INTO v_catalogue FROM pg_catalog.unnest(p_catalogue) AS x(id);
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT id ORDER BY id), ARRAY[]::bigint[])
    INTO v_expected FROM pg_catalog.unnest(p_expected) AS x(id);
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT id ORDER BY id), ARRAY[]::bigint[])
    INTO v_selected FROM pg_catalog.unnest(p_selected) AS x(id);

  IF pg_catalog.cardinality(p_catalogue) <> pg_catalog.cardinality(v_catalogue)
     OR pg_catalog.cardinality(p_expected) <> pg_catalog.cardinality(v_expected)
     OR pg_catalog.cardinality(p_selected) <> pg_catalog.cardinality(v_selected) THEN
    RAISE EXCEPTION 'Rights lists cannot contain duplicates';
  END IF;

  LOCK TABLE public.module, public.rights IN SHARE MODE;
  LOCK TABLE public.user_permission IN SHARE ROW EXCLUSIVE MODE;

  PERFORM p.id FROM public.profiles AS p
    WHERE p.id IN (p_actor_auth_id, p_target_auth_id)
    ORDER BY p.id FOR UPDATE;
  SELECT * INTO v_actor_profile FROM public.profiles WHERE id = p_actor_auth_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Actor profile not found'; END IF;
  SELECT * INTO v_target_profile FROM public.profiles WHERE id = p_target_auth_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Target profile not found'; END IF;

  PERFORM u.user_id FROM public.app_user AS u
    WHERE u.auth_user_id IN (p_actor_auth_id, p_target_auth_id)
    ORDER BY u.user_id FOR UPDATE;
  SELECT * INTO v_actor FROM public.app_user WHERE auth_user_id = p_actor_auth_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Actor ERP account is not linked'; END IF;
  SELECT * INTO v_target FROM public.app_user WHERE auth_user_id = p_target_auth_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Target ERP account is not linked'; END IF;

  PERFORM r.role_id FROM public.role AS r
    WHERE r.role_id IN (v_actor.role_id, v_target.role_id)
    ORDER BY r.role_id FOR SHARE;
  SELECT * INTO v_actor_role FROM public.role WHERE role_id = v_actor.role_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Actor ERP role not found'; END IF;
  SELECT * INTO v_target_role FROM public.role WHERE role_id = v_target.role_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Target ERP role not found'; END IF;

  IF v_actor_profile.approval_status IS DISTINCT FROM 'approved'
     OR v_actor_profile.is_active IS DISTINCT FROM true
     OR v_actor_profile.is_blocked IS DISTINCT FROM false
     OR v_actor_profile.must_change_password IS DISTINCT FROM false
     OR v_actor_profile.role IS NULL
     OR v_actor_profile.role NOT IN ('admin', 'superadmin')
     OR v_actor.status IS DISTINCT FROM 'Active'
     OR v_actor.is_blocked IS DISTINCT FROM false
     OR v_actor_role.status IS DISTINCT FROM 'Active'
     OR pg_catalog.lower(v_actor_role.name) IS DISTINCT FROM v_actor_profile.role THEN
    RAISE EXCEPTION 'Actor is not eligible to manage rights';
  END IF;

  IF v_target_profile.approval_status IS DISTINCT FROM 'approved'
     OR v_target_profile.is_active IS DISTINCT FROM true
     OR v_target_profile.must_change_password IS DISTINCT FROM false
     OR v_target_profile.role IS NULL
     OR v_target_profile.role IS DISTINCT FROM 'user'
     OR NOT (
       (
         v_target_profile.is_blocked IS FALSE
         AND v_target.status IS NOT DISTINCT FROM 'Active'
         AND v_target.is_blocked IS FALSE
       )
       OR (
         v_target_profile.role = 'user'
         AND v_target_profile.is_blocked IS TRUE
         AND v_target.status IS NOT DISTINCT FROM 'Inactive'
         AND v_target.is_blocked IS TRUE
       )
     )
     OR v_target_role.status IS DISTINCT FROM 'Active'
     OR pg_catalog.lower(v_target_role.name) IS DISTINCT FROM v_target_profile.role THEN
    RAISE EXCEPTION 'Target is not eligible for editable rights';
  END IF;

  IF v_actor_profile.role = 'admin' AND v_target_profile.role <> 'user' THEN
    RAISE EXCEPTION 'Admins may manage only User rights';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('CUSTOMER', 3), ('PRODUCT', 6), ('HR', 13), ('SALES', 7), ('REPORTS', 7)
    ) AS expected(code, right_count)
    LEFT JOIN public.module AS m ON m.code = expected.code AND m.status = 'Active'
    LEFT JOIN public.rights AS r ON r.module_id = m.module_id AND r.status = 'Active'
    GROUP BY expected.code, expected.right_count
    HAVING pg_catalog.count(DISTINCT m.module_id) <> 1
      OR pg_catalog.count(r.right_id) <> expected.right_count
  ) THEN
    RAISE EXCEPTION 'Rights catalogue changed; reload before saving';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(r.right_id ORDER BY r.right_id), ARRAY[]::bigint[])
    INTO v_current
    FROM public.rights AS r
    JOIN public.module AS m ON m.module_id = r.module_id
    WHERE r.status = 'Active' AND m.status = 'Active'
      AND m.code IN ('CUSTOMER', 'PRODUCT', 'HR', 'SALES', 'REPORTS');
  IF v_current IS DISTINCT FROM v_catalogue THEN
    RAISE EXCEPTION 'Rights catalogue changed; reload before saving';
  END IF;
  IF pg_catalog.cardinality(v_catalogue) = 0 THEN
    RAISE EXCEPTION 'Rights catalogue is empty';
  END IF;
  IF NOT v_selected <@ v_catalogue OR NOT v_expected <@ v_catalogue THEN
    RAISE EXCEPTION 'Rights list includes an unavailable right';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(up.right_id ORDER BY up.right_id), ARRAY[]::bigint[])
    INTO v_current
    FROM public.user_permission AS up
    WHERE up.user_id = v_target.user_id
      AND up.status = 'Active'
      AND up.right_id = ANY(v_catalogue);
  IF v_current IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'Permissions changed; reload before saving';
  END IF;

  PERFORM pg_catalog.set_config('app.actor_user_id', v_actor.user_id::text, true);

  FOR v_right_id IN
    SELECT id FROM pg_catalog.unnest(v_catalogue) AS x(id)
    WHERE (id = ANY(v_current)) IS DISTINCT FROM (id = ANY(v_selected))
    ORDER BY id
  LOOP
    SELECT * INTO v_old
      FROM public.user_permission
      WHERE user_id = v_target.user_id AND right_id = v_right_id;

    IF v_right_id = ANY(v_selected) THEN
      v_change := 'GRANT';
      IF FOUND THEN
        v_old_values := pg_catalog.to_jsonb(v_old);
        UPDATE public.user_permission SET status = 'Active'
          WHERE user_id = v_target.user_id AND right_id = v_right_id
          RETURNING * INTO v_new;
        v_action := 'RESTORE';
      ELSE
        v_old_values := NULL;
        INSERT INTO public.user_permission (user_id, right_id, granted_by, status)
          VALUES (v_target.user_id, v_right_id, v_actor.user_id, 'Active')
          RETURNING * INTO v_new;
        v_action := 'ADD';
      END IF;
    ELSE
      IF NOT FOUND THEN RAISE EXCEPTION 'Permission to revoke was not found'; END IF;
      v_change := 'REVOKE';
      v_old_values := pg_catalog.to_jsonb(v_old);
      UPDATE public.user_permission SET status = 'Inactive'
        WHERE user_id = v_target.user_id AND right_id = v_right_id
        RETURNING * INTO v_new;
      v_action := 'EDIT';
    END IF;

    v_record_key := v_target.user_id::text || '|' || v_right_id::text;
    IF pg_catalog.char_length('user_permission') > 30
       OR pg_catalog.char_length(v_action) > 7
       OR pg_catalog.char_length(v_record_key) > 60
       OR pg_catalog.char_length(v_actor.user_id::text) > 50 THEN
      RAISE EXCEPTION 'Rights audit values exceed verified audit_log column limits';
    END IF;

    INSERT INTO public.audit_log
      (table_name, action, record_key, old_values, new_values, action_by)
    VALUES (
      'user_permission', v_action,
      v_record_key,
      v_old_values,
      pg_catalog.to_jsonb(v_new) || pg_catalog.jsonb_build_object('permission_change', v_change),
      v_actor.user_id::text
    );
    v_changes := v_changes + 1;
  END LOOP;

  RETURN v_changes;
END;
$function$;

ALTER FUNCTION public.dev07_save_user_permissions(uuid, uuid, bigint[], bigint[], bigint[])
  OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.dev07_save_user_permissions(uuid, uuid, bigint[], bigint[], bigint[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dev07_save_user_permissions(uuid, uuid, bigint[], bigint[], bigint[])
  TO service_role;

COMMIT;
