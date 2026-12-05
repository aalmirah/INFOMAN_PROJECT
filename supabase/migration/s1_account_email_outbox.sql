BEGIN;

DROP TRIGGER IF EXISTS profiles_queue_account_email_on_transition
  ON public.profiles;
DROP FUNCTION IF EXISTS public.queue_account_email_on_profile_transition();

CREATE TABLE public.account_email_outbox (
  event_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  profile_id uuid
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  profile_id_snapshot uuid NOT NULL,
  notification_type text NOT NULL
    CHECK (notification_type IN ('account_approved', 'account_rejected')),
  transition_id bigint NOT NULL DEFAULT pg_catalog.txid_current(),
  recipient_email text NOT NULL
    CHECK (pg_catalog.char_length(pg_catalog.btrim(recipient_email)) > 0),
  recipient_first_name text,
  recipient_last_name text,
  status text NOT NULL
    CHECK (status IN (
      'awaiting_provisioning',
      'queued',
      'sending',
      'sent',
      'failed',
      'cancelled'
    )),
  attempt_count integer NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),
  next_attempt_at timestamptz,
  lease_owner text,
  lease_token uuid,
  lease_claimed_at timestamptz,
  lease_expires_at timestamptz,
  sent_at timestamptz,
  cancelled_at timestamptz,
  last_error text
    CHECK (
      last_error IS NULL
      OR (
        pg_catalog.char_length(last_error) <= 500
        AND last_error !~ '[[:cntrl:]]'
      )
    ),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT account_email_outbox_profile_snapshot_check
    CHECK (profile_id IS NULL OR profile_id = profile_id_snapshot),
  CONSTRAINT account_email_outbox_transition_unique
    UNIQUE (profile_id_snapshot, notification_type, transition_id),
  CONSTRAINT account_email_outbox_next_attempt_check
    CHECK (
      (status = 'queued' AND next_attempt_at IS NOT NULL)
      OR (status <> 'queued' AND next_attempt_at IS NULL)
    ),
  CONSTRAINT account_email_outbox_lease_check
    CHECK (
      (
        status = 'sending'
        AND lease_owner IS NOT NULL
        AND lease_token IS NOT NULL
        AND lease_claimed_at IS NOT NULL
        AND lease_expires_at IS NOT NULL
      )
      OR (
        status <> 'sending'
        AND lease_owner IS NULL
        AND lease_token IS NULL
        AND lease_claimed_at IS NULL
        AND lease_expires_at IS NULL
      )
    ),
  CONSTRAINT account_email_outbox_sent_check
    CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT account_email_outbox_cancelled_check
    CHECK (
      (
        status = 'cancelled'
        AND notification_type = 'account_approved'
        AND cancelled_at IS NOT NULL
      )
      OR (
        status <> 'cancelled'
        AND cancelled_at IS NULL
      )
    )
);

ALTER TABLE public.account_email_outbox OWNER TO postgres;

COMMENT ON COLUMN public.account_email_outbox.transition_id IS
  'Transaction ID for the status transition; one action RPC performs one transition per transaction.';
COMMENT ON COLUMN public.account_email_outbox.profile_id_snapshot IS
  'Immutable profile UUID retained after profile deletion.';
COMMENT ON COLUMN public.account_email_outbox.last_error IS
  'Sanitized, bounded delivery error only; never store SMTP credentials or raw provider configuration.';

CREATE INDEX account_email_outbox_profile_fk_idx
  ON public.account_email_outbox (profile_id)
  WHERE profile_id IS NOT NULL;

CREATE INDEX account_email_outbox_queued_due_idx
  ON public.account_email_outbox (next_attempt_at, created_at)
  WHERE status = 'queued';

CREATE INDEX account_email_outbox_sending_lease_idx
  ON public.account_email_outbox (lease_expires_at, created_at)
  WHERE status = 'sending';

CREATE INDEX account_email_outbox_approval_waiting_idx
  ON public.account_email_outbox (
    profile_id_snapshot,
    created_at DESC,
    event_id
  )
  WHERE notification_type = 'account_approved'
    AND status = 'awaiting_provisioning';

ALTER TABLE public.account_email_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.account_email_outbox
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.account_email_outbox TO service_role;

CREATE POLICY account_email_outbox_service_role_read
  ON public.account_email_outbox
  FOR SELECT
  TO service_role
  USING (true);

CREATE OR REPLACE FUNCTION public.touch_account_email_outbox_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := pg_catalog.clock_timestamp();
  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.touch_account_email_outbox_updated_at()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.touch_account_email_outbox_updated_at()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_account_email_outbox_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.profile_id_snapshot IS DISTINCT FROM OLD.profile_id_snapshot
     OR NEW.notification_type IS DISTINCT FROM OLD.notification_type
     OR NEW.transition_id IS DISTINCT FROM OLD.transition_id
     OR NEW.recipient_email IS DISTINCT FROM OLD.recipient_email
     OR NEW.recipient_first_name IS DISTINCT FROM OLD.recipient_first_name
     OR NEW.recipient_last_name IS DISTINCT FROM OLD.recipient_last_name
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Account email event identity and recipient snapshots are immutable';
  END IF;

  IF NEW.profile_id IS DISTINCT FROM OLD.profile_id
     AND NEW.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'An account email profile link may only be cleared';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.enforce_account_email_outbox_immutability()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_account_email_outbox_immutability()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER account_email_outbox_touch_updated_at
  BEFORE UPDATE ON public.account_email_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_account_email_outbox_updated_at();

CREATE TRIGGER account_email_outbox_enforce_immutability
  BEFORE UPDATE ON public.account_email_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_account_email_outbox_immutability();

CREATE OR REPLACE FUNCTION public.cancel_waiting_approval_email_on_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  UPDATE public.account_email_outbox AS outbox
  SET
    status = 'cancelled',
    cancelled_at = pg_catalog.clock_timestamp(),
    next_attempt_at = NULL,
    lease_owner = NULL,
    lease_token = NULL,
    lease_claimed_at = NULL,
    lease_expires_at = NULL
  WHERE outbox.profile_id_snapshot = OLD.id
    AND outbox.notification_type = 'account_approved'
    AND outbox.status = 'awaiting_provisioning';

  RETURN OLD;
END;
$function$;

ALTER FUNCTION public.cancel_waiting_approval_email_on_profile_delete()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.cancel_waiting_approval_email_on_profile_delete()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER profiles_cancel_waiting_approval_email_before_delete
  BEFORE DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.cancel_waiting_approval_email_on_profile_delete();

CREATE OR REPLACE FUNCTION public.assert_account_email_superadmin(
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
    RAISE EXCEPTION 'Superadmin Auth user ID is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT profile.*
  INTO v_actor_profile
  FROM public.profiles AS profile
  WHERE profile.id = p_actor_auth_user_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Superadmin profile was not found'
      USING ERRCODE = '42501';
  END IF;

  SELECT erp_user.*
  INTO v_actor
  FROM public.app_user AS erp_user
  WHERE erp_user.auth_user_id = p_actor_auth_user_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Superadmin ERP account was not found'
      USING ERRCODE = '42501';
  END IF;

  SELECT erp_role.*
  INTO v_actor_role
  FROM public.role AS erp_role
  WHERE erp_role.role_id = v_actor.role_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Superadmin ERP role was not found'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_profile.role IS DISTINCT FROM 'superadmin'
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
     OR pg_catalog.lower(v_actor_role.name) IS DISTINCT FROM 'superadmin' THEN
    RAISE EXCEPTION 'Actor is not an active Superadmin'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

ALTER FUNCTION public.assert_account_email_superadmin(uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assert_account_email_superadmin(uuid)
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
    RAISE EXCEPTION 'Superadmins cannot approve their own account'
      USING ERRCODE = '42501';
  END IF;

  PERFORM public.assert_account_email_superadmin(p_actor_auth_user_id);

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
    RAISE EXCEPTION 'Superadmins cannot reject their own account'
      USING ERRCODE = '42501';
  END IF;

  PERFORM public.assert_account_email_superadmin(p_actor_auth_user_id);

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

CREATE OR REPLACE FUNCTION public.mark_account_approval_email_ready(
  p_event_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_profile_id uuid;
  v_locked_profile_id uuid;
  v_erp_user public.app_user%ROWTYPE;
  v_erp_role public.role%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'Approval event ID is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT outbox.profile_id_snapshot
  INTO v_profile_id
  FROM public.account_email_outbox AS outbox
  WHERE outbox.event_id = p_event_id
    AND outbox.profile_id IS NOT NULL
    AND outbox.profile_id = outbox.profile_id_snapshot
    AND outbox.notification_type = 'account_approved'
    AND outbox.status = 'awaiting_provisioning';
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT profile.id
  INTO v_locked_profile_id
  FROM public.profiles AS profile
  WHERE profile.id = v_profile_id
    AND profile.role = 'user'
    AND profile.approval_status = 'approved'
    AND profile.is_active IS TRUE
    AND profile.is_blocked IS FALSE
    AND profile.must_change_password IS TRUE
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT erp_user.*
  INTO v_erp_user
  FROM public.app_user AS erp_user
  WHERE erp_user.auth_user_id = v_locked_profile_id
  FOR SHARE;
  IF NOT FOUND
     OR v_erp_user.status IS DISTINCT FROM 'Active'
     OR v_erp_user.is_blocked IS DISTINCT FROM false THEN
    RETURN false;
  END IF;

  SELECT erp_role.*
  INTO v_erp_role
  FROM public.role AS erp_role
  WHERE erp_role.role_id = v_erp_user.role_id
  FOR SHARE;
  IF NOT FOUND
     OR v_erp_role.status IS DISTINCT FROM 'Active'
     OR pg_catalog.lower(v_erp_role.name) IS DISTINCT FROM 'user' THEN
    RETURN false;
  END IF;

  UPDATE public.account_email_outbox AS outbox
  SET
    status = 'queued',
    next_attempt_at = pg_catalog.clock_timestamp()
  WHERE outbox.event_id = p_event_id
    AND outbox.profile_id = v_locked_profile_id
    AND outbox.profile_id_snapshot = v_locked_profile_id
    AND outbox.notification_type = 'account_approved'
    AND outbox.status = 'awaiting_provisioning';

  RETURN FOUND;
END;
$function$;

ALTER FUNCTION public.mark_account_approval_email_ready(uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mark_account_approval_email_ready(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_account_approval_email_ready(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.claim_account_email_outbox(
  p_worker_id text,
  p_limit integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 60
)
RETURNS SETOF public.account_email_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;

  IF p_worker_id IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_worker_id)) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'Worker ID must contain between 1 and 128 characters'
      USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Claim limit must be between 1 and 100'
      USING ERRCODE = '22023';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 3600 seconds'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT outbox.event_id
    FROM public.account_email_outbox AS outbox
    WHERE (
      outbox.status = 'queued'
      AND outbox.next_attempt_at <= pg_catalog.clock_timestamp()
    )
    OR (
      outbox.status = 'sending'
      AND outbox.lease_expires_at <= pg_catalog.clock_timestamp()
    )
    ORDER BY
      CASE
        WHEN outbox.status = 'queued' THEN outbox.next_attempt_at
        ELSE outbox.lease_expires_at
      END,
      outbox.created_at,
      outbox.event_id
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.account_email_outbox AS outbox
  SET
    status = 'sending',
    attempt_count = outbox.attempt_count + 1,
    next_attempt_at = NULL,
    lease_owner = p_worker_id,
    lease_token = pg_catalog.gen_random_uuid(),
    lease_claimed_at = pg_catalog.clock_timestamp(),
    lease_expires_at = pg_catalog.clock_timestamp()
      + pg_catalog.make_interval(secs => p_lease_seconds)
  FROM candidates
  WHERE outbox.event_id = candidates.event_id
  RETURNING outbox.*;
END;
$function$;

ALTER FUNCTION public.claim_account_email_outbox(text, integer, integer)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_account_email_outbox(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_account_email_outbox(text, integer, integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.renew_account_email_outbox_lease(
  p_event_id uuid,
  p_lease_token uuid,
  p_lease_seconds integer DEFAULT 60
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_lease_expires_at timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_event_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Event ID and lease token are required'
      USING ERRCODE = '22023';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 10 AND 3600 THEN
    RAISE EXCEPTION 'Lease duration must be between 10 and 3600 seconds'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.account_email_outbox AS outbox
  SET lease_expires_at = pg_catalog.clock_timestamp()
    + pg_catalog.make_interval(secs => p_lease_seconds)
  WHERE outbox.event_id = p_event_id
    AND outbox.status = 'sending'
    AND outbox.lease_token = p_lease_token
    AND outbox.lease_expires_at > pg_catalog.clock_timestamp()
  RETURNING outbox.lease_expires_at INTO v_lease_expires_at;

  RETURN v_lease_expires_at;
END;
$function$;

ALTER FUNCTION public.renew_account_email_outbox_lease(uuid, uuid, integer)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.renew_account_email_outbox_lease(uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renew_account_email_outbox_lease(uuid, uuid, integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.mark_account_email_outbox_sent(
  p_event_id uuid,
  p_lease_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_event_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Event ID and lease token are required'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.account_email_outbox AS outbox
  SET
    status = 'sent',
    sent_at = pg_catalog.clock_timestamp(),
    last_error = NULL,
    lease_owner = NULL,
    lease_token = NULL,
    lease_claimed_at = NULL,
    lease_expires_at = NULL
  WHERE outbox.event_id = p_event_id
    AND outbox.status = 'sending'
    AND outbox.lease_token = p_lease_token
    AND outbox.lease_expires_at > pg_catalog.clock_timestamp();

  RETURN FOUND;
END;
$function$;

ALTER FUNCTION public.mark_account_email_outbox_sent(uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mark_account_email_outbox_sent(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_account_email_outbox_sent(uuid, uuid)
  TO service_role;

-- p_sanitized_error must be sanitized by the caller and must never contain credentials or secrets.
CREATE OR REPLACE FUNCTION public.retry_account_email_outbox(
  p_event_id uuid,
  p_lease_token uuid,
  p_next_attempt_at timestamptz,
  p_sanitized_error text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_event_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Event ID and lease token are required'
      USING ERRCODE = '22023';
  END IF;
  IF p_next_attempt_at IS NULL
     OR p_next_attempt_at <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION 'Next attempt time must be in the future'
      USING ERRCODE = '22023';
  END IF;
  IF p_sanitized_error IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_sanitized_error)) = 0
     OR pg_catalog.char_length(p_sanitized_error) > 500
     OR p_sanitized_error ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'A sanitized error of at most 500 characters is required'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.account_email_outbox AS outbox
  SET
    status = 'queued',
    next_attempt_at = p_next_attempt_at,
    last_error = p_sanitized_error,
    lease_owner = NULL,
    lease_token = NULL,
    lease_claimed_at = NULL,
    lease_expires_at = NULL
  WHERE outbox.event_id = p_event_id
    AND outbox.status = 'sending'
    AND outbox.lease_token = p_lease_token
    AND outbox.lease_expires_at > pg_catalog.clock_timestamp();

  RETURN FOUND;
END;
$function$;

ALTER FUNCTION public.retry_account_email_outbox(
  uuid, uuid, timestamptz, text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.retry_account_email_outbox(
  uuid, uuid, timestamptz, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_account_email_outbox(
  uuid, uuid, timestamptz, text
) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_account_email_outbox(
  p_event_id uuid,
  p_lease_token uuid,
  p_sanitized_error text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role is required'
      USING ERRCODE = '42501';
  END IF;
  IF p_event_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Event ID and lease token are required'
      USING ERRCODE = '22023';
  END IF;
  IF p_sanitized_error IS NULL
     OR pg_catalog.char_length(pg_catalog.btrim(p_sanitized_error)) = 0
     OR pg_catalog.char_length(p_sanitized_error) > 500
     OR p_sanitized_error ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'A sanitized error of at most 500 characters is required'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.account_email_outbox AS outbox
  SET
    status = 'failed',
    last_error = p_sanitized_error,
    lease_owner = NULL,
    lease_token = NULL,
    lease_claimed_at = NULL,
    lease_expires_at = NULL
  WHERE outbox.event_id = p_event_id
    AND outbox.status = 'sending'
    AND outbox.lease_token = p_lease_token
    AND outbox.lease_expires_at > pg_catalog.clock_timestamp();

  RETURN FOUND;
END;
$function$;

ALTER FUNCTION public.fail_account_email_outbox(uuid, uuid, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fail_account_email_outbox(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_account_email_outbox(uuid, uuid, text)
  TO service_role;

COMMIT;
