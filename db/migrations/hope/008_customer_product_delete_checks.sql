DO $preflight$
BEGIN
  IF to_regclass('public.customer') IS NULL
     OR to_regclass('public.product') IS NULL
     OR to_regclass('public.sales') IS NULL
     OR to_regclass('public.salesdetail') IS NULL
     OR to_regclass('public.pricehist') IS NULL
     OR to_regclass('public.payment') IS NULL
     OR to_regclass('public.employee') IS NULL
     OR to_regclass('public.pricehist_active') IS NULL
     OR to_regclass('public.app_user') IS NULL
     OR to_regclass('public.role') IS NULL
     OR to_regprocedure('public.app_actor_role()') IS NULL THEN
    RAISE EXCEPTION
      'S2-DBA-04 requires the HOPE module tables, app_user, role, and app_actor_role()';
  END IF;

  IF to_regclass('public.audit_log') IS NOT NULL AND EXISTS (
    SELECT required.column_name
    FROM (VALUES
      ('audit_id'),
      ('table_name'),
      ('action'),
      ('record_key'),
      ('old_values'),
      ('new_values'),
      ('action_by'),
      ('action_at')
    ) AS required(column_name)
    LEFT JOIN information_schema.columns AS existing
      ON existing.table_schema = 'public'
     AND existing.table_name = 'audit_log'
     AND existing.column_name = required.column_name
    WHERE existing.column_name IS NULL
  ) THEN
    RAISE EXCEPTION
      'S2-DBA-04 found an incompatible public.audit_log; expected the Sprint 1 audit columns';
  END IF;
END;
$preflight$;

CREATE TABLE IF NOT EXISTS public.audit_log (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name varchar(30) NOT NULL,
  action varchar(7) NOT NULL CHECK (action IN ('ADD', 'EDIT', 'DELETE', 'RESTORE')),
  record_key varchar(60),
  old_values jsonb,
  new_values jsonb,
  action_by text NOT NULL,
  action_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

COMMENT ON TABLE public.audit_log IS
  'Append-oriented row history for customer/product soft-delete and restore actions.';

CREATE OR REPLACE FUNCTION public.audit_user() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_name text := NULLIF(btrim(current_setting('app.username', true)), '');
  v_actor_id bigint;
BEGIN
  IF v_actor_name IS NOT NULL AND lower(v_actor_name) <> 'authenticator' THEN
    RETURN v_actor_name;
  END IF;

  BEGIN
    v_actor_id := NULLIF(current_setting('app.actor_user_id', true), '')::bigint;
  EXCEPTION
    WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Invalid app.actor_user_id setting.'
        USING ERRCODE = '22023';
  END;

  IF v_actor_id IS NOT NULL THEN
    SELECT concat_ws(' ', u.first_name, u.last_name)
      INTO v_actor_name
      FROM public.app_user AS u
     WHERE u.user_id = v_actor_id
       AND u.status = 'Active'
       AND NOT u.is_blocked;

    IF v_actor_name IS NULL THEN
      RAISE EXCEPTION 'The audit actor is not an active app user.'
        USING ERRCODE = '22023';
    END IF;
    RETURN v_actor_name;
  END IF;

  RETURN session_user::text;
END;
$$;

COMMENT ON FUNCTION public.audit_user() IS
  'Returns the transaction-local application actor when present; otherwise records the database session user.';

CREATE OR REPLACE FUNCTION public.audit_stamp(p_action text) RETURNS text
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT left(btrim(p_action) || ' ' || public.audit_user(), 55) || ' ' ||
         to_char(clock_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH12:MI AM');
$$;

COMMENT ON FUNCTION public.audit_stamp(text) IS
  'Formats a bounded status-action stamp with the logged-in actor and Manila-local time.';

CREATE FUNCTION public.guard_customer_product_soft_delete() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_child_count bigint;
  v_actor_role text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_actor_role := public.app_actor_role();
  IF v_actor_role IS DISTINCT FROM 'Admin'
     AND v_actor_role IS DISTINCT FROM 'Superadmin' THEN
    RAISE EXCEPTION
      'CUSTOMER_PRODUCT_STATUS_CHANGE_FORBIDDEN: Only Admin or Superadmin may delete or restore these records.'
      USING ERRCODE = 'PZ004';
  END IF;

  IF OLD.status <> 'Active' OR NEW.status <> 'Inactive' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'customer' THEN
    SELECT count(*) INTO v_child_count
      FROM public.sales AS s
     WHERE s.custno = OLD.custno
       AND s.status = 'Active';

    IF v_child_count > 0 THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ001',
        MESSAGE = format(
          'CUSTOMER_DELETE_BLOCKED_ACTIVE_SALES: Customer %s has %s active sale%s.',
          OLD.custno,
          v_child_count,
          CASE WHEN v_child_count = 1 THEN '' ELSE 's' END
        ),
        DETAIL = format('Active sales count: %s.', v_child_count);
    END IF;
  ELSIF TG_TABLE_NAME = 'product' THEN
    SELECT count(*) INTO v_child_count
      FROM public.salesdetail AS sd
     WHERE sd.prodcode = OLD.prodcode
       AND sd.status = 'Active';

    IF v_child_count > 0 THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ001',
        MESSAGE = format(
          'PRODUCT_DELETE_BLOCKED_ACTIVE_SALESDETAIL: Product %s has %s active sale-detail line%s.',
          OLD.prodcode,
          v_child_count,
          CASE WHEN v_child_count = 1 THEN '' ELSE 's' END
        ),
        DETAIL = format('Active salesdetail count: %s.', v_child_count);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_customer_product_soft_delete() IS
  'Allows status changes only for Admin/Superadmin and blocks deletion while active sales or sale lines reference the row.';

CREATE TRIGGER customer_active_sales_delete_guard
BEFORE UPDATE OF status ON public.customer
FOR EACH ROW EXECUTE FUNCTION public.guard_customer_product_soft_delete();

CREATE TRIGGER product_active_salesdetail_delete_guard
BEFORE UPDATE OF status ON public.product
FOR EACH ROW EXECUTE FUNCTION public.guard_customer_product_soft_delete();

COMMENT ON TRIGGER customer_active_sales_delete_guard ON public.customer IS
  'Restricts status transitions to Admin/Superadmin and requires active sales to be deactivated before customer deletion.';
COMMENT ON TRIGGER product_active_salesdetail_delete_guard ON public.product IS
  'Restricts status transitions to Admin/Superadmin and requires active sale lines to be deactivated before product deletion.';

CREATE FUNCTION public.guard_child_restore_parent() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_status text;
BEGIN
  IF NEW.status <> 'Active' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'sales' THEN
    IF TG_OP = 'UPDATE'
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.custno IS NOT DISTINCT FROM OLD.custno
       AND NEW.empno IS NOT DISTINCT FROM OLD.empno THEN
      RETURN NEW;
    END IF;

    SELECT c.status INTO v_parent_status
      FROM public.customer AS c
     WHERE c.custno = NEW.custno
     FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'Active' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ002',
        MESSAGE = format(
          'CHILD_RESTORE_BLOCKED_INACTIVE_PARENT: Sale %s requires an active customer %s.',
          NEW.transno,
          NEW.custno
        );
    END IF;

    SELECT e.status INTO v_parent_status
      FROM public.employee AS e
     WHERE e.empno = NEW.empno
     FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'Active' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ002',
        MESSAGE = format(
          'CHILD_RESTORE_BLOCKED_INACTIVE_PARENT: Sale %s requires an active employee %s.',
          NEW.transno,
          NEW.empno
        );
    END IF;
  ELSIF TG_TABLE_NAME = 'salesdetail' THEN
    IF TG_OP = 'UPDATE'
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.transno IS NOT DISTINCT FROM OLD.transno
       AND NEW.prodcode IS NOT DISTINCT FROM OLD.prodcode THEN
      RETURN NEW;
    END IF;

    SELECT s.status INTO v_parent_status
      FROM public.sales AS s
     WHERE s.transno = NEW.transno
     FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'Active' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ002',
        MESSAGE = format(
          'CHILD_RESTORE_BLOCKED_INACTIVE_PARENT: Salesdetail %s/%s requires an active sale.',
          NEW.transno,
          NEW.prodcode
        );
    END IF;

    SELECT p.status INTO v_parent_status
      FROM public.product AS p
     WHERE p.prodcode = NEW.prodcode
     FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'Active' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ002',
        MESSAGE = format(
          'CHILD_RESTORE_BLOCKED_INACTIVE_PARENT: Salesdetail %s/%s requires an active product.',
          NEW.transno,
          NEW.prodcode
        );
    END IF;
  ELSIF TG_TABLE_NAME = 'pricehist' THEN
    IF TG_OP = 'UPDATE'
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.prodcode IS NOT DISTINCT FROM OLD.prodcode THEN
      RETURN NEW;
    END IF;

    SELECT p.status INTO v_parent_status
      FROM public.product AS p
     WHERE p.prodcode = NEW.prodcode
     FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'Active' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ002',
        MESSAGE = format(
          'CHILD_RESTORE_BLOCKED_INACTIVE_PARENT: Price history for product %s requires an active product.',
          NEW.prodcode
        );
    END IF;
  ELSIF TG_TABLE_NAME = 'payment' THEN
    IF TG_OP = 'UPDATE'
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.transno IS NOT DISTINCT FROM OLD.transno THEN
      RETURN NEW;
    END IF;

    SELECT s.status INTO v_parent_status
      FROM public.sales AS s
     WHERE s.transno = NEW.transno
     FOR UPDATE;
    IF NOT FOUND OR v_parent_status <> 'Active' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'PZ002',
        MESSAGE = format(
          'CHILD_RESTORE_BLOCKED_INACTIVE_PARENT: Payment %s requires an active sale %s.',
          NEW.orno,
          NEW.transno
        );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_child_restore_parent() IS
  'Locks referenced parents and blocks activating sales, salesdetail, pricehist, or payment rows when a parent is inactive.';

CREATE TRIGGER sales_active_parent_guard
BEFORE INSERT OR UPDATE ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.guard_child_restore_parent();
CREATE TRIGGER salesdetail_active_parent_guard
BEFORE INSERT OR UPDATE ON public.salesdetail
FOR EACH ROW EXECUTE FUNCTION public.guard_child_restore_parent();
CREATE TRIGGER pricehist_active_parent_guard
BEFORE INSERT OR UPDATE ON public.pricehist
FOR EACH ROW EXECUTE FUNCTION public.guard_child_restore_parent();
CREATE TRIGGER payment_active_parent_guard
BEFORE INSERT OR UPDATE ON public.payment
FOR EACH ROW EXECUTE FUNCTION public.guard_child_restore_parent();

COMMENT ON TRIGGER sales_active_parent_guard ON public.sales IS
  'Prevents restoring a sale while its customer or employee is inactive.';
COMMENT ON TRIGGER salesdetail_active_parent_guard ON public.salesdetail IS
  'Prevents restoring a salesdetail line while its sale or product is inactive.';
COMMENT ON TRIGGER pricehist_active_parent_guard ON public.pricehist IS
  'Prevents restoring price history while its product is inactive.';
COMMENT ON TRIGGER payment_active_parent_guard ON public.payment IS
  'Prevents restoring payment while its sale is inactive.';

CREATE FUNCTION public.count_customer_children(p_custno text)
RETURNS TABLE (active_sales bigint, delete_blocked boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_role text := public.app_actor_role();
BEGIN
  IF v_actor_role IS DISTINCT FROM 'Admin'
     AND v_actor_role IS DISTINCT FROM 'Superadmin' THEN
    RAISE EXCEPTION 'Only Admin or Superadmin may inspect customer delete checks.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.customer WHERE custno = p_custno) THEN
    RAISE EXCEPTION 'Unknown customer code: %.', p_custno
      USING ERRCODE = 'PZ003';
  END IF;

  SELECT count(*) INTO active_sales
    FROM public.sales
   WHERE custno = p_custno
     AND status = 'Active';
  delete_blocked := active_sales > 0;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.count_customer_children(text) IS
  'Returns active sales that block customer soft deletion and a delete_blocked flag.';

CREATE FUNCTION public.count_product_children(p_prodcode text)
RETURNS TABLE (
  active_salesdetail_lines bigint,
  active_price_history bigint,
  delete_blocked boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_role text := public.app_actor_role();
BEGIN
  IF v_actor_role IS DISTINCT FROM 'Admin'
     AND v_actor_role IS DISTINCT FROM 'Superadmin' THEN
    RAISE EXCEPTION 'Only Admin or Superadmin may inspect product delete checks.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.product WHERE prodcode = p_prodcode) THEN
    RAISE EXCEPTION 'Unknown product code: %.', p_prodcode
      USING ERRCODE = 'PZ003';
  END IF;

  SELECT count(*) INTO active_salesdetail_lines
    FROM public.salesdetail
   WHERE prodcode = p_prodcode
     AND status = 'Active';
  SELECT count(*) INTO active_price_history
    FROM public.pricehist
   WHERE prodcode = p_prodcode
     AND status = 'Active';
  delete_blocked := active_salesdetail_lines > 0;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.count_product_children(text) IS
  'Returns active sale lines that block product soft deletion, plus active prices that remain unchanged.';

CREATE OR REPLACE FUNCTION public.stamp_customer_product_status() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'Active' AND NEW.status = 'Inactive' THEN
      NEW.stamp := public.audit_stamp('DELETED');
    ELSIF OLD.status = 'Inactive' AND NEW.status = 'Active' THEN
      NEW.stamp := public.audit_stamp('RESTORED');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.stamp_customer_product_status() IS
  'Writes DELETED or RESTORED actor stamps when customer/product status changes.';

CREATE TRIGGER customer_status_stamp
BEFORE UPDATE OF status ON public.customer
FOR EACH ROW EXECUTE FUNCTION public.stamp_customer_product_status();
CREATE TRIGGER product_status_stamp
BEFORE UPDATE OF status ON public.product
FOR EACH ROW EXECUTE FUNCTION public.stamp_customer_product_status();

COMMENT ON TRIGGER customer_status_stamp ON public.customer IS
  'Records the actor and action on customer soft delete and restore.';
COMMENT ON TRIGGER product_status_stamp ON public.product IS
  'Records the actor and action on product soft delete and restore.';

CREATE FUNCTION public.log_customer_product_status() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_action text;
  v_key text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;

  v_action := CASE
    WHEN OLD.status = 'Active' AND NEW.status = 'Inactive' THEN 'DELETE'
    WHEN OLD.status = 'Inactive' AND NEW.status = 'Active' THEN 'RESTORE'
    ELSE 'EDIT'
  END;
  v_key := to_jsonb(NEW) ->> CASE
    WHEN TG_TABLE_NAME = 'customer' THEN 'custno'
    ELSE 'prodcode'
  END;

  INSERT INTO public.audit_log
    (table_name, action, record_key, old_values, new_values, action_by)
  VALUES
    (TG_TABLE_NAME, v_action, v_key, to_jsonb(OLD), to_jsonb(NEW), public.audit_user());
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.log_customer_product_status() IS
  'Writes customer/product status transitions to audit_log with the active application actor.';

CREATE TRIGGER customer_status_audit_log
AFTER UPDATE OF status ON public.customer
FOR EACH ROW EXECUTE FUNCTION public.log_customer_product_status();
CREATE TRIGGER product_status_audit_log
AFTER UPDATE OF status ON public.product
FOR EACH ROW EXECUTE FUNCTION public.log_customer_product_status();

COMMENT ON TRIGGER customer_status_audit_log ON public.customer IS
  'Persists customer soft-delete and restore actions with old/new row values and actor.';
COMMENT ON TRIGGER product_status_audit_log ON public.product IS
  'Persists product soft-delete and restore actions with old/new row values and actor.';

CREATE OR REPLACE VIEW public.pricehist_active
WITH (security_barrier = true)
AS
SELECT ph.effdate, ph.prodcode, ph.unitprice
FROM public.pricehist AS ph
JOIN public.product AS p ON p.prodcode = ph.prodcode
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND ph.status = 'Active'
  AND p.status = 'Active';

COMMENT ON VIEW public.pricehist_active IS
  'Active price history without status/stamp; hides prices while their product is inactive.';

GRANT EXECUTE ON FUNCTION public.count_customer_children(text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_product_children(text) TO PUBLIC;
