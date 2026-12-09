CREATE VIEW public.v_sales_transaction_balances
WITH (security_invoker = true)
AS
SELECT
  totals.transno,
  sale.custno,
  totals.salesdate,
  totals.sales_status,
  totals.total_sales,
  coalesce(payments.total_paid, 0::numeric) AS total_paid,
  CASE
    WHEN totals.total_sales IS NULL THEN NULL
    ELSE totals.total_sales - coalesce(payments.total_paid, 0::numeric)
  END AS balance_due
FROM public.v_sales_transaction_totals AS totals
JOIN public.sales AS sale
  ON sale.transno = totals.transno
LEFT JOIN (
  SELECT payment_row.transno, sum(payment_row.amount) AS total_paid
  FROM public.payment AS payment_row
  WHERE payment_row.status = 'Active'
  GROUP BY payment_row.transno
) AS payments
  ON payments.transno = totals.transno;

COMMENT ON VIEW public.v_sales_transaction_balances IS
  'Per-sale totals, active payments, and remaining balances; inactive sales remain visible and incomplete sale totals stay NULL.';

CREATE VIEW public.v_customer_balances
WITH (security_invoker = true)
AS
SELECT
  customer.custno,
  CASE
    WHEN count(balance.transno) FILTER (WHERE balance.total_sales IS NULL) > 0 THEN NULL
    ELSE coalesce(sum(balance.total_sales), 0::numeric)
  END AS total_sales,
  coalesce(sum(balance.total_paid), 0::numeric) AS total_paid,
  CASE
    WHEN count(balance.transno) FILTER (WHERE balance.balance_due IS NULL) > 0 THEN NULL
    ELSE coalesce(sum(balance.balance_due), 0::numeric)
  END AS balance_due,
  count(balance.transno)::integer AS active_transaction_count
FROM public.customer AS customer
LEFT JOIN public.v_sales_transaction_balances AS balance
  ON balance.custno = customer.custno
 AND balance.sales_status = 'Active'
WHERE customer.status = 'Active'
GROUP BY customer.custno;

COMMENT ON VIEW public.v_customer_balances IS
  'Per-active-customer totals from active sales only; inactive customers and sales are excluded and incomplete sale totals remain NULL.';
