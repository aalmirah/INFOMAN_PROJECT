# S4-DBA-03: Report query reference

## Scope and data model

This document records parameterized query patterns for the seven Sprint 4
reports. They target the existing application schema in which soft-deleted
rows have `is_deleted = true`; they are not new views or migrations. The
standalone HOPE database instead uses `status = 'Active' | 'Inactive'` and has
separate report/query semantics. Do not mix the two schemas.

Report authorization must be enforced server-side for each report, using its
own catalogue right. The default rights are:

| Report | Right code |
|---|---|
| Top Customers | `REPORT_TOP_CUSTOMERS` |
| Product Master List | `REPORT_PRODUCT_MASTER` |
| Top Products | `REPORT_TOP_PRODUCTS` |
| Active Employees | `REPORT_ACTIVE_EMPLOYEES` |
| All Employees | `REPORT_ALL_EMPLOYEES` |
| Employee Job History | `REPORT_EMPLOYEE_JOBHISTORY` |
| Top Sales | `REPORT_TOP_SALES` |

The client must not choose a right code or bypass server authorization by
calling the database directly. Bind all query values; validate date ranges and
require a positive, application-capped `Top N` before executing ranked
queries.

## Product Master List

This version lists non-deleted products and derives the latest current price
on read:

```sql
SELECT product.prodcode,
       product.description,
       product.unit,
       current_price.unitprice AS current_price
FROM public.product AS product
LEFT JOIN LATERAL (
  SELECT history.unitprice
  FROM public.pricehist AS history
  WHERE history.prodcode = product.prodcode
    AND history.is_deleted = false
    AND history.effdate <= CURRENT_DATE
  ORDER BY history.effdate DESC
  LIMIT 1
) AS current_price ON true
WHERE product.is_deleted = false
ORDER BY product.description, product.prodcode;
```

## Active Employees and All Employees

An active employee report excludes soft-deleted employees and employees
whose separation date has passed. “All” includes separated employees but
still excludes soft-deleted records:

```sql
-- Active Employees
SELECT empno, firstname, lastname, gender, hiredate, sepdate
FROM public.employee
WHERE is_deleted = false
  AND (sepdate IS NULL OR sepdate >= CURRENT_DATE)
ORDER BY lastname, firstname, empno;

-- All Employees (including separated employees)
SELECT empno, firstname, lastname, gender, hiredate, sepdate
FROM public.employee
WHERE is_deleted = false
ORDER BY lastname, firstname, empno;
```

`sepdate` describes employment history; `is_deleted` is a record-lifecycle
flag. They are not interchangeable.

## Employee Job History

Pass `$1` as the selected employee number, or `NULL` to list all eligible
employees' history. The `jobhistory` key is composite, so retain every key
column when identifying a history row.

```sql
SELECT history.empno,
       employee.firstname,
       employee.lastname,
       history.effdate,
       history.jobcode,
       job.jobdesc,
       history.deptcode,
       department.deptname,
       history.salary
FROM public.jobhistory AS history
JOIN public.employee AS employee ON employee.empno = history.empno
LEFT JOIN public.job AS job ON job.jobcode = history.jobcode
LEFT JOIN public.department AS department
  ON department.deptcode = history.deptcode
WHERE history.is_deleted = false
  AND employee.is_deleted = false
  AND ($1::varchar IS NULL OR history.empno = $1::varchar)
ORDER BY employee.lastname, employee.firstname, history.empno,
         history.effdate DESC, history.jobcode, history.deptcode;
```

## Shared sales-report price calculation

The following line calculation is the basis for Top Customers, Top Products,
and Top Sales. `$1` is an optional inclusive start date and `$2` an optional
inclusive end date. Active detail lines are priced at the latest non-deleted
price effective on the transaction date.

```sql
WITH priced_lines AS (
  SELECT sale.transno,
         sale.salesdate,
         sale.custno,
         detail.prodcode,
         detail.quantity,
         price.unitprice,
         detail.quantity * price.unitprice AS line_total
  FROM public.sales AS sale
  JOIN public.salesdetail AS detail
    ON detail.transno = sale.transno
   AND detail.is_deleted = false
  LEFT JOIN LATERAL (
    SELECT history.unitprice
    FROM public.pricehist AS history
    WHERE history.prodcode = detail.prodcode
      AND history.is_deleted = false
      AND history.effdate <= sale.salesdate
    ORDER BY history.effdate DESC
    LIMIT 1
  ) AS price ON true
  WHERE sale.is_deleted = false
    AND ($1::date IS NULL OR sale.salesdate >= $1::date)
    AND ($2::date IS NULL OR sale.salesdate < $2::date + 1)
)
SELECT *
FROM priced_lines;
```

Do not silently treat an unpriced line as zero. The ranked transaction reports
below include only fully priced transactions; a separate quality check should
surface any excluded transaction with a missing effective price.

## Top Customers

Rank active customers by complete transaction value in the selected date
range. `$3` is the validated Top N.

```sql
WITH priced_lines AS (
  SELECT sale.transno, sale.salesdate, sale.custno,
         detail.quantity * price.unitprice AS line_total,
         price.unitprice
  FROM public.sales AS sale
  JOIN public.salesdetail AS detail
    ON detail.transno = sale.transno
   AND detail.is_deleted = false
  LEFT JOIN LATERAL (
    SELECT history.unitprice
    FROM public.pricehist AS history
    WHERE history.prodcode = detail.prodcode
      AND history.is_deleted = false
      AND history.effdate <= sale.salesdate
    ORDER BY history.effdate DESC
    LIMIT 1
  ) AS price ON true
  WHERE sale.is_deleted = false
    AND ($1::date IS NULL OR sale.salesdate >= $1::date)
    AND ($2::date IS NULL OR sale.salesdate < $2::date + 1)
),
complete_sales AS (
  SELECT transno, custno,
         sum(line_total) AS total_sales,
         count(*) FILTER (WHERE unitprice IS NULL) AS unpriced_lines
  FROM priced_lines
  GROUP BY transno, custno
  HAVING count(*) FILTER (WHERE unitprice IS NULL) = 0
)
SELECT customer.custno,
       customer.custname,
       sum(complete_sales.total_sales) AS total_sales
FROM complete_sales
JOIN public.customer AS customer ON customer.custno = complete_sales.custno
WHERE customer.is_deleted = false
GROUP BY customer.custno, customer.custname
ORDER BY total_sales DESC, customer.custname, customer.custno
LIMIT $3::integer;
```

## Top Products

Rank products by priced sales quantity and revenue for fully priced
transactions. Transactions with any unpriced active line are excluded from
the ranking; report them separately rather than presenting a partial subtotal
as complete revenue.

```sql
WITH eligible_transactions AS (
  SELECT transno
  FROM public.v_sales_transaction_totals
  WHERE sales_status = 'Active'
    AND total_sales IS NOT NULL
    AND ($1::date IS NULL OR salesdate >= $1::date)
    AND ($2::date IS NULL OR salesdate < $2::date + 1)
)
SELECT product.prodcode,
       product.description,
       sum(detail.quantity) AS units_sold,
       sum(detail.quantity * price.unitprice) AS sales_amount
FROM public.sales AS sale
JOIN public.salesdetail AS detail
  ON detail.transno = sale.transno
 AND detail.is_deleted = false
JOIN eligible_transactions AS eligible
  ON eligible.transno = sale.transno
JOIN public.product AS product
  ON product.prodcode = detail.prodcode
JOIN LATERAL (
  SELECT history.unitprice
  FROM public.pricehist AS history
  WHERE history.prodcode = detail.prodcode
    AND history.is_deleted = false
    AND history.effdate <= sale.salesdate
  ORDER BY history.effdate DESC
  LIMIT 1
) AS price ON true
WHERE sale.is_deleted = false
GROUP BY product.prodcode, product.description
ORDER BY sales_amount DESC, product.description, product.prodcode
LIMIT $3::integer;
```

Historical sales remain reportable when a product is now soft-deleted; the
product delete flag does not invalidate its existing transaction lines.

## Top Sales

Rank individual complete transactions by their total. `$1` and `$2` are
optional date bounds and `$3` is the validated Top N.

```sql
WITH priced_lines AS (
  SELECT sale.transno, sale.salesdate, sale.custno,
         detail.quantity * price.unitprice AS line_total,
         price.unitprice
  FROM public.sales AS sale
  JOIN public.salesdetail AS detail
    ON detail.transno = sale.transno
   AND detail.is_deleted = false
  LEFT JOIN LATERAL (
    SELECT history.unitprice
    FROM public.pricehist AS history
    WHERE history.prodcode = detail.prodcode
      AND history.is_deleted = false
      AND history.effdate <= sale.salesdate
    ORDER BY history.effdate DESC
    LIMIT 1
  ) AS price ON true
  WHERE sale.is_deleted = false
    AND ($1::date IS NULL OR sale.salesdate >= $1::date)
    AND ($2::date IS NULL OR sale.salesdate < $2::date + 1)
),
complete_sales AS (
  SELECT transno, salesdate, custno, sum(line_total) AS total_sales
  FROM priced_lines
  GROUP BY transno, salesdate, custno
  HAVING count(*) FILTER (WHERE unitprice IS NULL) = 0
)
SELECT complete_sales.transno,
       complete_sales.salesdate,
       customer.custname,
       complete_sales.total_sales
FROM complete_sales
JOIN public.customer AS customer ON customer.custno = complete_sales.custno
WHERE customer.is_deleted = false
ORDER BY complete_sales.total_sales DESC,
         complete_sales.salesdate DESC,
         complete_sales.transno
LIMIT $3::integer;
```

## Query performance and verification notes

- Keep join and filter columns qualified and use bind parameters.
- Apply date predicates to `sales.salesdate`; inspect the plan with
  `EXPLAIN (ANALYZE, BUFFERS)` on representative development data before
  adding or changing indexes.
- A leading-wildcard keyword search generally cannot use a normal B-tree
  index. Do not add an extension or index without measuring the actual query
  and checking the deployment's extension policy.
- The repository's default role seed defines the seven report rights. A
  query template is not evidence that a report API or UI is implemented.
