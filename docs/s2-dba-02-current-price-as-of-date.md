# S2-DBA-02: Current price as of a date

Use the latest non-deleted `pricehist` row whose `effdate` is on or before the
date being priced. This preserves historical sales prices when later prices
are added. PostgreSQL folds the prototype's unquoted `PRICEHIST` and camel-case
column names to lowercase; the examples use `public.pricehist`, `prodcode`,
`effdate`, `unitprice`, and `is_deleted`.

In the repository's `database/schema.sql`, `pricehist` starts with
`effdate`, `prodcode`, and `unitprice`; the schema setup later adds
`is_deleted` and `stamp`. It does not define `status`. The product API also
reads `prodcode`, `effdate`, and `unitprice`. No current Supabase migration in
this repository defines `pricehist`, so the live INFOMAN database schema has
not been independently introspected here. These examples follow the repository
schema and use `is_deleted = false` for active history.

## Scalar lookup

```sql
SELECT ph.unitprice
FROM public.pricehist AS ph
WHERE ph.prodcode = 'P-001'
  AND ph.effdate <= DATE '2026-10-01'
  AND ph.is_deleted = FALSE
ORDER BY ph.effdate DESC
LIMIT 1;
```

No matching non-deleted row returns `NULL`. Filtering deleted rows before
ordering means a later soft-deleted row does not hide an earlier active price.

## Reusable function

```sql
CREATE OR REPLACE FUNCTION public.latest_unit_price(
  p_prod_code text,
  p_as_of_date date
)
RETURNS numeric
LANGUAGE sql
STABLE
AS $function$
  SELECT ph.unitprice
  FROM public.pricehist AS ph
  WHERE ph.prodcode = p_prod_code
    AND ph.effdate <= p_as_of_date
    AND ph.is_deleted = FALSE
  ORDER BY ph.effdate DESC
  LIMIT 1
$function$;
```

The function intentionally returns `NULL` when no non-deleted price exists on or
before the date. Prefer keeping that missing value visible. If a particular
report explicitly requires zero instead, wrap the call in
`COALESCE(public.latest_unit_price(...), 0)`.

## Historical sale line prices

Use the sale's date, not the current date. The lateral expression makes the
price available to both the line output and its extended amount:

```sql
SELECT s.transno,
       s.salesdate,
       d.prodcode,
       d.quantity,
       p.unit_price,
       d.quantity * p.unit_price AS line_total
FROM public.sales AS s
JOIN public.salesdetail AS d ON d.transno = s.transno
CROSS JOIN LATERAL (
  SELECT public.latest_unit_price(d.prodcode, s.salesdate) AS unit_price
) AS p
WHERE s.is_deleted = FALSE
  AND d.is_deleted = FALSE
ORDER BY s.transno, d.prodcode;
```

An unpriced active line has a `NULL` `unit_price` and `line_total`, making the
missing history visible instead of silently treating it as free. For the
example sale `T-001` on `2026-10-01`, `P-001` quantity 10 at `$13.75` and
`P-002` quantity 2 at `$48.50` produce line totals `$137.50` and `$97.00`,
for `$234.50` total.

Run [`../tests/s2-dba-02-price-as-of-date.sql`](../tests/s2-dba-02-price-as-of-date.sql)
to exercise the lookup against disposable sample data, including missing and
soft-deleted prices.
