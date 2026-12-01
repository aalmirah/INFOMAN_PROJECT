-- Rollback-only regression test. Creates temporary sample data and does not
-- read or modify project tables.
BEGIN;

CREATE TEMP TABLE pricehist (
  prodcode varchar(6) NOT NULL,
  effdate date NOT NULL,
  unitprice numeric(10, 2) NOT NULL CHECK (unitprice > 0),
  is_deleted boolean NOT NULL DEFAULT false,
  stamp varchar(60),
  PRIMARY KEY (effdate, prodcode)
);

INSERT INTO pricehist (prodcode, effdate, unitprice, is_deleted) VALUES
  ('P-001', DATE '2026-09-01', 12.00, false),
  ('P-001', DATE '2026-10-01', 13.75, false),
  ('P-001', DATE '2026-11-01', 15.00, false),
  ('P-002', DATE '2026-09-15', 45.00, false),
  ('P-002', DATE '2026-10-01', 48.50, false),
  ('P-003', DATE '2026-10-02', 20.00, false),
  ('P-004', DATE '2026-09-01', 8.00, false),
  ('P-004', DATE '2026-10-01', 9.00, true),
  ('P-005', DATE '2026-09-01', 5.00, true);

CREATE OR REPLACE FUNCTION pg_temp.latest_unit_price(
  p_prod_code text,
  p_as_of_date date
)
RETURNS numeric
LANGUAGE sql
STABLE
AS $function$
  SELECT ph.unitprice
  FROM pg_temp.pricehist AS ph
  WHERE ph.prodcode = p_prod_code
    AND ph.effdate <= p_as_of_date
    AND ph.is_deleted = FALSE
  ORDER BY ph.effdate DESC
  LIMIT 1
$function$;

DO $test$
DECLARE
  v_actual numeric;
BEGIN
  v_actual := pg_temp.latest_unit_price('P-001', DATE '2026-10-01');
  IF v_actual IS DISTINCT FROM 13.75 THEN
    RAISE EXCEPTION 'P-001 as of 2026-10-01: expected 13.75, got %', v_actual;
  END IF;

  v_actual := pg_temp.latest_unit_price('P-002', DATE '2026-10-01');
  IF v_actual IS DISTINCT FROM 48.50 THEN
    RAISE EXCEPTION 'P-002 as of 2026-10-01: expected 48.50, got %', v_actual;
  END IF;

  v_actual := pg_temp.latest_unit_price('P-001', DATE '2026-10-15');
  IF v_actual IS DISTINCT FROM 13.75 THEN
    RAISE EXCEPTION 'Later P-001 price affected historical lookup: got %', v_actual;
  END IF;

  v_actual := pg_temp.latest_unit_price('P-003', DATE '2026-10-01');
  IF v_actual IS NOT NULL THEN
    RAISE EXCEPTION 'P-003 has no prior price: expected NULL, got %', v_actual;
  END IF;

  v_actual := pg_temp.latest_unit_price('P-004', DATE '2026-10-01');
  IF v_actual IS DISTINCT FROM 8.00 THEN
    RAISE EXCEPTION 'Deleted latest row should leave P-004 at 8.00, got %', v_actual;
  END IF;

  v_actual := pg_temp.latest_unit_price('P-005', DATE '2026-10-01');
  IF v_actual IS NOT NULL THEN
    RAISE EXCEPTION 'P-005 has no non-deleted price: expected NULL, got %', v_actual;
  END IF;
END;
$test$;

DO $test$
DECLARE
  v_total numeric;
BEGIN
  SELECT sum(line.quantity * pg_temp.latest_unit_price(line.prodcode, line.salesdate))
    INTO v_total
  FROM (VALUES
    ('T-001'::text, DATE '2026-10-01', 'P-001'::text, 10::numeric, false),
    ('T-001'::text, DATE '2026-10-01', 'P-002'::text,  2::numeric, false),
    ('T-001'::text, DATE '2026-10-01', 'P-001'::text, 99::numeric, true)
  ) AS line(transno, salesdate, prodcode, quantity, is_deleted)
  WHERE line.transno = 'T-001'
    AND line.is_deleted = FALSE;

  IF v_total IS DISTINCT FROM 234.50 THEN
    RAISE EXCEPTION 'T-001 total: expected 234.50, got %', v_total;
  END IF;
END;
$test$;

ROLLBACK;
