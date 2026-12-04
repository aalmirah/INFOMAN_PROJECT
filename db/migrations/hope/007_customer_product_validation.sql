CREATE TABLE public.pay_terms (
  pay_term varchar(20) PRIMARY KEY,
  label varchar(50) NOT NULL
    CONSTRAINT pay_terms_label_nonempty_check
      CHECK (label <> '' AND label = btrim(label)),
  sort_order integer NOT NULL
    CONSTRAINT pay_terms_sort_order_check CHECK (sort_order >= 0),
  status varchar(8) NOT NULL DEFAULT 'Active'
    CONSTRAINT pay_terms_status_check CHECK (status IN ('Active', 'Inactive')),
  stamp varchar(80) NOT NULL DEFAULT (
    'CREATED system ' ||
    to_char(clock_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH12:MI AM')
  )
);

COMMENT ON TABLE public.pay_terms IS
  'Allowed customer payment terms. The active rows are the server-side source for the customer form dropdown.';
COMMENT ON COLUMN public.pay_terms.pay_term IS
  'Stable database value stored by CUSTOMER.payterm; preserve existing codes when labels change.';
COMMENT ON COLUMN public.pay_terms.label IS
  'Human-readable payment-term label shown in the customer form.';
COMMENT ON COLUMN public.pay_terms.sort_order IS
  'Controls the order of payment-term choices in the customer form.';
COMMENT ON COLUMN public.pay_terms.status IS
  'Set to Inactive to hide a choice from new form selections without deleting historical references.';
COMMENT ON COLUMN public.pay_terms.stamp IS
  'Latest record-creation/change stamp, consistent with the HOPE table convention.';

CREATE TABLE public.unit_of_measure (
  unit_code varchar(16) PRIMARY KEY,
  label varchar(50) NOT NULL
    CONSTRAINT unit_of_measure_label_nonempty_check
      CHECK (label <> '' AND label = btrim(label)),
  sort_order integer NOT NULL
    CONSTRAINT unit_of_measure_sort_order_check CHECK (sort_order >= 0),
  status varchar(8) NOT NULL DEFAULT 'Active'
    CONSTRAINT unit_of_measure_status_check CHECK (status IN ('Active', 'Inactive')),
  stamp varchar(80) NOT NULL DEFAULT (
    'CREATED system ' ||
    to_char(clock_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH12:MI AM')
  )
);

COMMENT ON TABLE public.unit_of_measure IS
  'Allowed product units. The active rows are the server-side source for the product form dropdown.';
COMMENT ON COLUMN public.unit_of_measure.unit_code IS
  'Stable database value stored by PRODUCT.unit; preserve existing codes when labels change.';
COMMENT ON COLUMN public.unit_of_measure.label IS
  'Human-readable unit label shown in the product form.';
COMMENT ON COLUMN public.unit_of_measure.sort_order IS
  'Controls the order of unit choices in the product form.';
COMMENT ON COLUMN public.unit_of_measure.status IS
  'Set to Inactive to hide a choice from new form selections without deleting historical references.';
COMMENT ON COLUMN public.unit_of_measure.stamp IS
  'Latest record-creation/change stamp, consistent with the HOPE table convention.';

INSERT INTO public.pay_terms (pay_term, label, sort_order) VALUES
  ('COD', 'Cash on delivery (COD)', 10),
  ('Net 15', 'Net 15', 20),
  ('Net 30', 'Net 30', 30),
  ('Net 45', 'Net 45', 40),
  ('Prepaid', 'Prepaid', 50),
  ('30D', '30 days (existing code 30D)', 60),
  ('45D', '45 days (existing code 45D)', 70);

INSERT INTO public.unit_of_measure (unit_code, label, sort_order) VALUES
  ('pcs', 'Pieces (pcs)', 10),
  ('can', 'Can', 20),
  ('pair', 'Pair', 30),
  ('meter', 'Meter', 40),
  ('box', 'Box', 50),
  ('kg', 'Kilogram (kg)', 60),
  ('liter', 'Liter', 70),
  ('pc', 'Piece (existing code pc)', 80),
  ('ea', 'Each (existing code ea)', 90),
  ('mtr', 'Meter (existing code mtr)', 100),
  ('pkg', 'Package (existing code pkg)', 110),
  ('ltr', 'Liter (existing code ltr)', 120);

GRANT SELECT ON public.pay_terms, public.unit_of_measure TO PUBLIC;

DO $$
DECLARE
  preflight_failures text;
BEGIN
  SELECT string_agg(issue, E'\n' ORDER BY issue)
    INTO preflight_failures
  FROM (
    SELECT format(
      'CUSTOMER custno=%s payterm=%s custname=%s',
      c.custno,
      COALESCE(c.payterm, '<NULL>'),
      COALESCE(c.custname, '<NULL>')
    ) AS issue
    FROM public.customer AS c
    LEFT JOIN public.pay_terms AS pt ON pt.pay_term = c.payterm
    WHERE pt.pay_term IS NULL
       OR c.custno !~ '^C-[0-9]{3}$'
       OR c.custname IS NULL
       OR c.custname = ''
       OR c.custname <> btrim(c.custname)

    UNION ALL

    SELECT format(
      'PRODUCT prodcode=%s unit=%s description=%s',
      p.prodcode,
      COALESCE(p.unit, '<NULL>'),
      COALESCE(p.description, '<NULL>')
    )
    FROM public.product AS p
    LEFT JOIN public.unit_of_measure AS u ON u.unit_code = p.unit
    WHERE u.unit_code IS NULL
       OR p.prodcode !~ '^P-[0-9]{3}$'
       OR p.description IS NULL
       OR p.description = ''
       OR p.description <> btrim(p.description)

    UNION ALL

    SELECT format(
      'PRICEHIST prodcode=%s effdate=%s unitprice=%s',
      ph.prodcode,
      COALESCE(ph.effdate::text, '<NULL>'),
      COALESCE(ph.unitprice::text, '<NULL>')
    )
    FROM public.pricehist AS ph
    WHERE ph.effdate IS NULL
       OR ph.unitprice IS NULL
       OR ph.unitprice < 0
  ) AS failures;

  IF preflight_failures IS NOT NULL THEN
    RAISE EXCEPTION 'S2-DBA-03 preflight found rows that fail the new validation:%',
      E'\n' || preflight_failures;
  END IF;
END;
$$;

DROP VIEW IF EXISTS public.customer_management_admin;
DROP VIEW IF EXISTS public.customer_active;
DROP VIEW IF EXISTS public.product_management_admin;
DROP VIEW IF EXISTS public.product_active;

ALTER TABLE public.customer
  ALTER COLUMN payterm TYPE varchar(20);
ALTER TABLE public.product
  ALTER COLUMN unit TYPE varchar(16);

ALTER TABLE public.customer
  DROP CONSTRAINT customer_payterm_check;
ALTER TABLE public.product
  DROP CONSTRAINT product_unit_check;

ALTER TABLE public.customer
  ADD CONSTRAINT customer_payterm_fk
    FOREIGN KEY (payterm) REFERENCES public.pay_terms (pay_term) NOT VALID,
  ADD CONSTRAINT customer_custname_trimmed_nonempty_check
    CHECK (custname <> '' AND custname = btrim(custname)) NOT VALID,
  ADD CONSTRAINT customer_custno_format_check
    CHECK (custno ~ '^C-[0-9]{3}$') NOT VALID;

ALTER TABLE public.product
  ADD CONSTRAINT product_unit_fk
    FOREIGN KEY (unit) REFERENCES public.unit_of_measure (unit_code) NOT VALID,
  ADD CONSTRAINT product_description_trimmed_nonempty_check
    CHECK (description <> '' AND description = btrim(description)) NOT VALID,
  ADD CONSTRAINT product_prodcode_format_check
    CHECK (prodcode ~ '^P-[0-9]{3}$') NOT VALID;

ALTER TABLE public.customer
  VALIDATE CONSTRAINT customer_payterm_fk;
ALTER TABLE public.customer
  VALIDATE CONSTRAINT customer_custname_trimmed_nonempty_check;
ALTER TABLE public.customer
  VALIDATE CONSTRAINT customer_custno_format_check;
ALTER TABLE public.product
  VALIDATE CONSTRAINT product_unit_fk;
ALTER TABLE public.product
  VALIDATE CONSTRAINT product_description_trimmed_nonempty_check;
ALTER TABLE public.product
  VALIDATE CONSTRAINT product_prodcode_format_check;

COMMENT ON CONSTRAINT customer_payterm_fk ON public.customer IS
  'Restricts customer payment terms to the seeded pay_terms catalogue.';
COMMENT ON CONSTRAINT customer_custname_trimmed_nonempty_check ON public.customer IS
  'Requires customer names to contain non-whitespace text without leading or trailing spaces.';
COMMENT ON CONSTRAINT customer_custno_format_check ON public.customer IS
  'Customer identifiers use the project guide format C- followed by three digits.';
COMMENT ON CONSTRAINT product_unit_fk ON public.product IS
  'Restricts product units to the seeded unit_of_measure catalogue.';
COMMENT ON CONSTRAINT product_description_trimmed_nonempty_check ON public.product IS
  'Requires product descriptions to contain non-whitespace text without leading or trailing spaces.';
COMMENT ON CONSTRAINT product_prodcode_format_check ON public.product IS
  'Product identifiers use the project guide format P- followed by three digits.';

CREATE FUNCTION public.require_active_customer_payterm() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.payterm IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.pay_terms AS pt
    WHERE pt.pay_term = NEW.payterm
      AND pt.status = 'Active'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23503',
      CONSTRAINT = 'customer_payterm_fk',
      MESSAGE = format(
        'Payment term "%s" is unknown or inactive. Choose an active payment term.',
        NEW.payterm
      );
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.require_active_customer_payterm() IS
  'Rejects new or changed customer payment terms that are missing or inactive in pay_terms.';

CREATE TRIGGER customer_require_active_payterm
BEFORE INSERT OR UPDATE OF payterm ON public.customer
FOR EACH ROW EXECUTE FUNCTION public.require_active_customer_payterm();

COMMENT ON TRIGGER customer_require_active_payterm ON public.customer IS
  'Prevents assigning a deactivated payment-term option to a customer.';

CREATE FUNCTION public.require_active_product_unit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.unit IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.unit_of_measure AS u
    WHERE u.unit_code = NEW.unit
      AND u.status = 'Active'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23503',
      CONSTRAINT = 'product_unit_fk',
      MESSAGE = format(
        'Unit "%s" is unknown or inactive. Choose an active unit of measure.',
        NEW.unit
      );
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.require_active_product_unit() IS
  'Rejects new or changed product units that are missing or inactive in unit_of_measure.';

CREATE TRIGGER product_require_active_unit
BEFORE INSERT OR UPDATE OF unit ON public.product
FOR EACH ROW EXECUTE FUNCTION public.require_active_product_unit();

COMMENT ON TRIGGER product_require_active_unit ON public.product IS
  'Prevents assigning a deactivated unit option to a product.';

CREATE FUNCTION public.reject_lookup_hard_delete() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Physical deletion from lookup table % is forbidden; set status = Inactive instead.',
    TG_TABLE_NAME;
END;
$$;

COMMENT ON FUNCTION public.reject_lookup_hard_delete() IS
  'Requires payment-term and unit-of-measure options to be soft-deleted instead of physically removed.';

CREATE TRIGGER pay_terms_no_hard_delete
BEFORE DELETE ON public.pay_terms
FOR EACH ROW EXECUTE FUNCTION public.reject_lookup_hard_delete();
CREATE TRIGGER pay_terms_no_truncate
BEFORE TRUNCATE ON public.pay_terms
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_lookup_hard_delete();
CREATE TRIGGER unit_of_measure_no_hard_delete
BEFORE DELETE ON public.unit_of_measure
FOR EACH ROW EXECUTE FUNCTION public.reject_lookup_hard_delete();
CREATE TRIGGER unit_of_measure_no_truncate
BEFORE TRUNCATE ON public.unit_of_measure
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_lookup_hard_delete();

COMMENT ON TRIGGER pay_terms_no_hard_delete ON public.pay_terms IS
  'Preserves payment-term references; deactivate a value with status instead.';
COMMENT ON TRIGGER pay_terms_no_truncate ON public.pay_terms IS
  'Prevents bypassing payment-term soft deletion with TRUNCATE.';
COMMENT ON TRIGGER unit_of_measure_no_hard_delete ON public.unit_of_measure IS
  'Preserves product-unit references; deactivate a value with status instead.';
COMMENT ON TRIGGER unit_of_measure_no_truncate ON public.unit_of_measure IS
  'Prevents bypassing unit-of-measure soft deletion with TRUNCATE.';

CREATE VIEW public.customer_management_admin WITH (security_barrier = true) AS
SELECT custno, custname, address, payterm, status, stamp
FROM public.customer
WHERE public.app_actor_role() IN ('Admin', 'Superadmin');

CREATE VIEW public.customer_active WITH (security_barrier = true) AS
SELECT custno, custname, address, payterm
FROM public.customer
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND status = 'Active';

CREATE VIEW public.product_management_admin WITH (security_barrier = true) AS
SELECT p.prodcode,
       p.description,
       p.unit,
       p.status,
       p.stamp,
       current_price.unitprice AS current_price
FROM public.product AS p
LEFT JOIN LATERAL (
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = p.prodcode
    AND ph.status = 'Active'
    AND ph.effdate <= CURRENT_DATE
  ORDER BY ph.effdate DESC
  LIMIT 1
) AS current_price ON true
WHERE public.app_actor_role() IN ('Admin', 'Superadmin');

CREATE VIEW public.product_active WITH (security_barrier = true) AS
SELECT p.prodcode,
       p.description,
       p.unit,
       current_price.unitprice AS current_price
FROM public.product AS p
LEFT JOIN LATERAL (
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = p.prodcode
    AND ph.status = 'Active'
    AND ph.effdate <= CURRENT_DATE
  ORDER BY ph.effdate DESC
  LIMIT 1
) AS current_price ON true
WHERE public.app_actor_role() IN ('Admin', 'Superadmin', 'User')
  AND p.status = 'Active';

COMMENT ON VIEW public.customer_management_admin IS
  'All customer records, including status and stamp, for active Admin and Superadmin actors only.';
COMMENT ON VIEW public.customer_active IS
  'Active customer rows without status or stamp columns for active app users.';
COMMENT ON VIEW public.product_management_admin IS
  'All product records with status and stamp for active Admin and Superadmin actors; current_price is derived from pricehist.';
COMMENT ON VIEW public.product_active IS
  'Active product rows without status or stamp columns; current_price is derived from pricehist.';

GRANT SELECT ON
  public.customer_management_admin,
  public.customer_active,
  public.product_management_admin,
  public.product_active
TO PUBLIC;
