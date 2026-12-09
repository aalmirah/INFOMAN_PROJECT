CREATE VIEW public.v_sales_line_amounts
WITH (security_invoker = true)
AS
SELECT
  sale.transno,
  sale.salesdate,
  sale.status AS sales_status,
  detail.prodcode,
  detail.quantity,
  effective_price.unitprice,
  round(detail.quantity * effective_price.unitprice, 2) AS line_total
FROM public.sales AS sale
JOIN public.salesdetail AS detail
  ON detail.transno = sale.transno
LEFT JOIN LATERAL (
  SELECT history.unitprice
  FROM public.pricehist AS history
  WHERE history.prodcode = detail.prodcode
    AND history.effdate <= sale.salesdate
    AND history.status = 'Active'
  ORDER BY history.effdate DESC
  LIMIT 1
) AS effective_price ON true
WHERE detail.status = 'Active';

COMMENT ON VIEW public.v_sales_line_amounts IS
  'Active sale-detail lines priced at the latest active price effective on the sale date; unpriced lines remain visible with NULL amounts.';

CREATE VIEW public.v_sales_transaction_totals
WITH (security_invoker = true)
AS
SELECT
  sale.transno,
  sale.salesdate,
  sale.status AS sales_status,
  CASE
    WHEN count(line.prodcode) FILTER (WHERE line.unitprice IS NULL) > 0 THEN NULL
    ELSE coalesce(sum(line.line_total), 0::numeric)
  END AS total_sales,
  count(line.prodcode) FILTER (WHERE line.unitprice IS NULL)::integer AS unpriced_line_count
FROM public.sales AS sale
LEFT JOIN public.v_sales_line_amounts AS line
  ON line.transno = sale.transno
GROUP BY sale.transno, sale.salesdate, sale.status;

COMMENT ON VIEW public.v_sales_transaction_totals IS
  'Per-transaction totals from active sale-detail lines; totals are NULL when any active line has no eligible active price.';
