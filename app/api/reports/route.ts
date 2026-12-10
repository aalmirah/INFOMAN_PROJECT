import {
  authorizeModule,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
const PAGE_SIZE = 1000;

const REPORTS = [
  {
    id: "top-customers",
    label: "Top Customers",
    right: "reports.top_customers",
  },
  {
    id: "product-master",
    label: "Product Master List",
    right: "reports.product_master",
  },
  {
    id: "top-products",
    label: "Top Products",
    right: "reports.top_products",
  },
  {
    id: "active-employees",
    label: "Active Employees",
    right: "reports.active_employees",
  },
  {
    id: "all-employees",
    label: "All Employees",
    right: "reports.all_employees",
  },
  {
    id: "employee-job-history",
    label: "Employee Job History",
    right: "reports.employee_job_history",
  },
  {
    id: "top-sales",
    label: "Top Sales",
    right: "reports.top_sales",
  },
] as const;

type Report = (typeof REPORTS)[number];
type DatabaseRow = Record<string, unknown>;
type SalesReportId = "top-customers" | "top-products" | "top-sales";
type SalesReportFilters = {
  fromDate: string | null;
  toDate: string | null;
  topN: number;
};
type PaginatedQuery = {
  range(
    from: number,
    to: number,
  ): PromiseLike<{
    data: unknown[] | null;
    error: { code?: string } | null;
  }>;
};

class ReportQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportQueryError";
  }
}

function isRecord(value: unknown): value is DatabaseRow {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResponse(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function getPhilippineCurrentDate(): string {
  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = dateParts.find((part) => part.type === "year")?.value;
  const month = dateParts.find((part) => part.type === "month")?.value;
  const day = dateParts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Could not determine the Philippine current date.");
  }
  return `${year}-${month}-${day}`;
}

async function readAllRows(
  createQuery: () => PaginatedQuery,
  logLabel: string,
  errorMessage: string,
): Promise<DatabaseRow[]> {
  const rows: DatabaseRow[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await createQuery().range(offset, offset + PAGE_SIZE - 1);
    if (error || !Array.isArray(data) || !data.every(isRecord)) {
      console.error(logLabel, { code: error?.code, validData: Array.isArray(data) });
      throw new ReportQueryError(errorMessage);
    }
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

function nullableText(value: unknown, message: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new ReportQueryError(message);
  return value;
}

function nullableAmount(value: unknown, message: string): number | null {
  if (value === null) return null;
  const amount = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value)
      : Number.NaN;
  if (!Number.isFinite(amount)) throw new ReportQueryError(message);
  return amount;
}

function requiredAmount(value: unknown, message: string): number {
  const amount = nullableAmount(value, message);
  if (amount === null) throw new ReportQueryError(message);
  return amount;
}

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function compareCodes(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function parseSalesReportFilters(url: URL): SalesReportFilters | null {
  const fromDateValue = url.searchParams.get("fromDate");
  const toDateValue = url.searchParams.get("toDate");
  const fromDate = fromDateValue || null;
  const toDate = toDateValue || null;
  const topNValue = url.searchParams.get("topN");
  if (
    (fromDate !== null && !isValidISODate(fromDate)) ||
    (toDate !== null && !isValidISODate(toDate)) ||
    (fromDate !== null && toDate !== null && fromDate > toDate) ||
    !topNValue ||
    !/^[1-9]\d{0,3}$/.test(topNValue)
  ) {
    return null;
  }
  const topN = Number(topNValue);
  if (!Number.isSafeInteger(topN) || topN > 1000) return null;
  return { fromDate, toDate, topN };
}

type SalesHeader = {
  transno: string;
  salesdate: string;
  custno: string;
  empno: string;
};
type SalesLine = {
  transno: string;
  prodcode: string;
  quantity: number;
};
type HistoricalPrice = {
  prodcode: string;
  effdate: string;
  unitprice: number;
};
type PricedSalesLine = SalesLine & {
  salesdate: string;
  custno: string;
  unitprice: number;
  lineTotal: number;
};

async function readRowsForCodes(
  createQuery: (codes: string[]) => PaginatedQuery,
  codes: string[],
  logLabel: string,
  errorMessage: string,
): Promise<DatabaseRow[]> {
  const uniqueCodes = [...new Set(codes)];
  const rows: DatabaseRow[] = [];
  for (let offset = 0; offset < uniqueCodes.length; offset += 100) {
    const batch = uniqueCodes.slice(offset, offset + 100);
    rows.push(...await readAllRows(
      () => createQuery(batch),
      logLabel,
      errorMessage,
    ));
  }
  return rows;
}

async function getSalesReportData(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  reportId: SalesReportId,
  filters: SalesReportFilters,
) {
  const errorMessage = `Could not load ${
    REPORTS.find((report) => report.id === reportId)?.label ?? "sales"
  } report.`;
  const salesRows = await readAllRows(
    () => {
      let query = supabase
        .from("sales")
        .select("transno,salesdate,custno,empno")
        .eq("is_deleted", false);
      if (filters.fromDate) query = query.gte("salesdate", filters.fromDate);
      if (filters.toDate) query = query.lte("salesdate", filters.toDate);
      return query
        .order("salesdate", { ascending: true })
        .order("transno", { ascending: true });
    },
    "Sales report header query failed.",
    errorMessage,
  );
  const sales: SalesHeader[] = salesRows.map((row) => ({
    transno: requireText(row.transno, errorMessage),
    salesdate: requireText(row.salesdate, errorMessage),
    custno: requireText(row.custno, errorMessage),
    empno: requireText(row.empno, errorMessage),
  }));
  if (sales.length === 0) {
    if (reportId === "top-customers") return { customers: [] };
    if (reportId === "top-products") return { products: [] };
    return { sales: [] };
  }

  const priceHistoryCutoff = filters.toDate ?? sales[sales.length - 1].salesdate;
  const salesByNumber = new Map(sales.map((sale) => [sale.transno, sale]));
  const detailRows = await readRowsForCodes(
    (transnos) => supabase
      .from("salesdetail")
      .select("transno,prodcode,quantity")
      .in("transno", transnos)
      .eq("is_deleted", false)
      .order("transno", { ascending: true })
      .order("prodcode", { ascending: true }),
    sales.map((sale) => sale.transno),
    "Sales report detail query failed.",
    errorMessage,
  );
  const details: SalesLine[] = detailRows.map((row) => ({
    transno: requireText(row.transno, errorMessage),
    prodcode: requireText(row.prodcode, errorMessage),
    quantity: requiredAmount(row.quantity, errorMessage),
  }));
  const productCodes = details.map((detail) => detail.prodcode);
  const priceRows = await readRowsForCodes(
    (codes) => {
      const query = supabase
        .from("pricehist")
        .select("prodcode,effdate,unitprice")
        .in("prodcode", codes)
        .eq("is_deleted", false)
        .lte("effdate", priceHistoryCutoff);
      return query
        .order("prodcode", { ascending: true })
        .order("effdate", { ascending: false });
    },
    productCodes,
    "Sales report historical price query failed.",
    errorMessage,
  );
  const pricesByProduct = new Map<string, HistoricalPrice[]>();
  for (const row of priceRows) {
    const prodcode = requireText(row.prodcode, errorMessage);
    const prices = pricesByProduct.get(prodcode) ?? [];
    prices.push({
      prodcode,
      effdate: requireText(row.effdate, errorMessage),
      unitprice: requiredAmount(row.unitprice, errorMessage),
    });
    pricesByProduct.set(prodcode, prices);
  }

  const pricedLines: PricedSalesLine[] = details.map((detail) => {
    const sale = salesByNumber.get(detail.transno);
    if (!sale) throw new ReportQueryError(errorMessage);
    const price = pricesByProduct.get(detail.prodcode)?.find(
      (candidate) => candidate.effdate <= sale.salesdate,
    );
    if (!price) {
      console.error("Sales report line has no active historical price.", {
        transno: detail.transno,
        prodcode: detail.prodcode,
      });
      throw new ReportQueryError(errorMessage);
    }
    return {
      ...detail,
      salesdate: sale.salesdate,
      custno: sale.custno,
      unitprice: price.unitprice,
      lineTotal: Math.round(detail.quantity * price.unitprice * 10000) / 10000,
    };
  });

  if (reportId === "top-customers") {
    const totals = new Map<string, number>();
    for (const line of pricedLines) {
      totals.set(line.custno, (totals.get(line.custno) ?? 0) + line.lineTotal);
    }
    const ranked = [...totals.entries()]
      .map(([custno, totalSales]) => ({ custno, totalSales }))
      .sort((left, right) =>
        right.totalSales - left.totalSales ||
        compareCodes(left.custno, right.custno),
      )
      .slice(0, filters.topN);
    const customerRows = await readRowsForCodes(
      (codes) => supabase
        .from("customer")
        .select("custno,custname")
        .in("custno", codes)
        .order("custno", { ascending: true }),
      ranked.map((customer) => customer.custno),
      "Top Customers customer lookup query failed.",
      errorMessage,
    );
    const names = new Map(customerRows.map((row) => [
      requireText(row.custno, errorMessage),
      nullableText(row.custname, errorMessage),
    ]));
    return {
      customers: ranked.map((customer, index) => ({
        rank: index + 1,
        custno: customer.custno,
        custname: names.get(customer.custno) ?? null,
        totalSales: customer.totalSales,
      })),
    };
  }

  if (reportId === "top-products") {
    const totals = new Map<string, { quantity: number; salesAmount: number }>();
    for (const line of pricedLines) {
      const current = totals.get(line.prodcode) ?? {
        quantity: 0,
        salesAmount: 0,
      };
      current.quantity += line.quantity;
      current.salesAmount += line.lineTotal;
      totals.set(line.prodcode, current);
    }
    const ranked = [...totals.entries()]
      .map(([prodcode, totalsForProduct]) => ({
        prodcode,
        ...totalsForProduct,
      }))
      .sort((left, right) =>
        right.salesAmount - left.salesAmount ||
        compareCodes(left.prodcode, right.prodcode),
      )
      .slice(0, filters.topN);
    const productRows = await readRowsForCodes(
      (codes) => supabase
        .from("product")
        .select("prodcode,description")
        .in("prodcode", codes)
        .order("prodcode", { ascending: true }),
      ranked.map((product) => product.prodcode),
      "Top Products product lookup query failed.",
      errorMessage,
    );
    const descriptions = new Map(productRows.map((row) => [
      requireText(row.prodcode, errorMessage),
      nullableText(row.description, errorMessage),
    ]));
    return {
      products: ranked.map((product, index) => ({
        rank: index + 1,
        prodcode: product.prodcode,
        description: descriptions.get(product.prodcode) ?? null,
        qtySold: product.quantity,
        salesAmount: product.salesAmount,
      })),
    };
  }

  const totalsBySale = new Map<string, number>();
  for (const line of pricedLines) {
    totalsBySale.set(
      line.transno,
      (totalsBySale.get(line.transno) ?? 0) + line.lineTotal,
    );
  }
  const rankedSales = [...sales]
    .map((sale) => ({
      ...sale,
      total: totalsBySale.get(sale.transno) ?? 0,
    }))
    .sort((left, right) =>
      right.total - left.total ||
      compareCodes(left.transno, right.transno),
    )
    .slice(0, filters.topN);
  const [customers, employees] = await Promise.all([
    readRowsForCodes(
      (codes) => supabase
        .from("customer")
        .select("custno,custname")
        .in("custno", codes)
        .order("custno", { ascending: true }),
      rankedSales.map((sale) => sale.custno),
      "Top Sales customer lookup query failed.",
      errorMessage,
    ),
    readRowsForCodes(
      (codes) => supabase
        .from("employee")
        .select("empno,firstname,lastname")
        .in("empno", codes)
        .order("empno", { ascending: true }),
      rankedSales.map((sale) => sale.empno),
      "Top Sales employee lookup query failed.",
      errorMessage,
    ),
  ]);
  const customerNames = new Map(customers.map((row) => [
    requireText(row.custno, errorMessage),
    nullableText(row.custname, errorMessage),
  ]));
  const employeeNames = new Map(employees.map((row) => [
    requireText(row.empno, errorMessage),
    [
      nullableText(row.firstname, errorMessage),
      nullableText(row.lastname, errorMessage),
    ].filter(Boolean).join(" ") || null,
  ]));
  return {
    sales: rankedSales.map((sale, index) => ({
      rank: index + 1,
      transno: sale.transno,
      salesdate: sale.salesdate,
      customer: customerNames.get(sale.custno) ?? null,
      employee: employeeNames.get(sale.empno) ?? null,
      total: sale.total,
    })),
  };
}

function requireText(value: unknown, message: string): string {
  if (typeof value !== "string") throw new ReportQueryError(message);
  return value;
}

function getVisibleReports(rights: { code: string }[]): Pick<Report, "id" | "label">[] {
  return REPORTS
    .filter((report) => hasGrantedRight(rights, report.right))
    .map(({ id, label }) => ({ id, label }));
}

async function getProductMasterReport(supabase: ReturnType<typeof getSupabaseAdminClient>) {
  const errorMessage = "Could not load Product Master List.";
  const products = await readAllRows(
    () => supabase
      .from("product")
      .select("prodcode,description,unit")
      .eq("is_deleted", false)
      .order("prodcode", { ascending: true }),
    "Product Master List product query failed.",
    errorMessage,
  );
  if (products.length === 0) return { products: [] };

  const currentDate = getPhilippineCurrentDate();
  const priceRows = await readAllRows(
    () => supabase
      .from("pricehist")
      .select("prodcode,effdate,unitprice")
      .eq("is_deleted", false)
      .lte("effdate", currentDate)
      .order("prodcode", { ascending: true })
      .order("effdate", { ascending: false }),
    "Product Master List price query failed.",
    errorMessage,
  );

  const currentPrices = new Map<string, number | null>();
  for (const row of priceRows) {
    const prodcode = requireText(row.prodcode, errorMessage);
    if (currentPrices.has(prodcode)) continue;
    currentPrices.set(
      prodcode,
      requiredAmount(row.unitprice, errorMessage),
    );
  }

  return {
    products: products.map((row) => {
      const prodcode = requireText(row.prodcode, errorMessage);
      return {
        prodcode,
        description: nullableText(row.description, errorMessage),
        unit: nullableText(row.unit, errorMessage),
        currentPrice: currentPrices.get(prodcode) ?? null,
      };
    }),
  };
}

async function getLookupMap(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  table: "job" | "department",
  codeColumn: "jobcode" | "deptcode",
  nameColumn: "jobdesc" | "deptname",
  codes: string[],
  errorMessage: string,
): Promise<Map<string, string | null>> {
  const uniqueCodes = [...new Set(codes)];
  if (uniqueCodes.length === 0) return new Map();
  const rows = await readAllRows(
    () => supabase
      .from(table)
      .select(`${codeColumn},${nameColumn}`)
      .in(codeColumn, uniqueCodes)
      .order(codeColumn, { ascending: true }),
    `${table} lookup query failed.`,
    errorMessage,
  );
  const lookup = new Map<string, string | null>();
  for (const row of rows) {
    lookup.set(
      requireText(row[codeColumn], errorMessage),
      nullableText(row[nameColumn], errorMessage),
    );
  }
  return lookup;
}

function isPreferredAssignment(
  candidate: DatabaseRow,
  current: DatabaseRow,
): boolean {
  const candidateDate = String(candidate.effdate);
  const currentDate = String(current.effdate);
  if (candidateDate !== currentDate) return candidateDate > currentDate;
  const candidateJob = String(candidate.jobcode);
  const currentJob = String(current.jobcode);
  if (candidateJob !== currentJob) return candidateJob < currentJob;
  return String(candidate.deptcode) < String(current.deptcode);
}

async function getActiveEmployeesReport(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  showSalary: boolean,
) {
  const errorMessage = "Could not load Active Employees report.";
  const today = getPhilippineCurrentDate();
  const employees = await readAllRows(
    () => supabase
      .from("employee")
      .select("empno,lastname,firstname,gender,birthdate,hiredate,sepdate")
      .eq("is_deleted", false)
      .or(`sepdate.is.null,sepdate.gte.${today}`)
      .order("lastname", { ascending: true })
      .order("firstname", { ascending: true })
      .order("empno", { ascending: true }),
    "Active Employees query failed.",
    errorMessage,
  );
  if (employees.length === 0) return { employees: [], showSalary };

  const employeeByNumber = new Map<string, DatabaseRow>();
  for (const employee of employees) {
    employeeByNumber.set(requireText(employee.empno, errorMessage), employee);
  }
  const employeeNumbers = [...employeeByNumber.keys()];
  const historyRows = await readAllRows(
    () => supabase
      .from("jobhistory")
      .select(showSalary
        ? "empno,jobcode,deptcode,effdate,salary"
        : "empno,jobcode,deptcode,effdate")
      .eq("is_deleted", false)
      .lte("effdate", today)
      .in("empno", employeeNumbers)
      .order("empno", { ascending: true })
      .order("effdate", { ascending: false })
      .order("jobcode", { ascending: true })
      .order("deptcode", { ascending: true }),
    "Active Employees assignment query failed.",
    errorMessage,
  );

  const assignmentByEmployee = new Map<string, DatabaseRow>();
  for (const history of historyRows) {
    const empno = requireText(history.empno, errorMessage);
    const employee = employeeByNumber.get(empno);
    if (!employee) continue;
    const effdate = requireText(history.effdate, errorMessage);
    const sepdate = nullableText(employee.sepdate, errorMessage);
    const assignmentAsOfDate = sepdate && sepdate < today ? sepdate : today;
    if (effdate > assignmentAsOfDate) continue;
    const current = assignmentByEmployee.get(empno);
    if (!current || isPreferredAssignment(history, current)) {
      assignmentByEmployee.set(empno, history);
    }
  }

  const assignments = [...assignmentByEmployee.values()];
  const [jobs, departments] = await Promise.all([
    getLookupMap(
      supabase,
      "job",
      "jobcode",
      "jobdesc",
      assignments.map((row) => requireText(row.jobcode, errorMessage)),
      errorMessage,
    ),
    getLookupMap(
      supabase,
      "department",
      "deptcode",
      "deptname",
      assignments.map((row) => requireText(row.deptcode, errorMessage)),
      errorMessage,
    ),
  ]);

  return {
    employees: employees.map((employee) => {
      const empno = requireText(employee.empno, errorMessage);
      const assignment = assignmentByEmployee.get(empno);
      const jobcode = assignment
        ? requireText(assignment.jobcode, errorMessage)
        : null;
      const deptcode = assignment
        ? requireText(assignment.deptcode, errorMessage)
        : null;
      const reportEmployee: DatabaseRow = {
        empno,
        lastname: nullableText(employee.lastname, errorMessage),
        firstname: nullableText(employee.firstname, errorMessage),
        gender: nullableText(employee.gender, errorMessage),
        birthdate: nullableText(employee.birthdate, errorMessage),
        hiredate: nullableText(employee.hiredate, errorMessage),
        sepdate: nullableText(employee.sepdate, errorMessage),
        jobcode,
        jobdesc: jobcode ? jobs.get(jobcode) ?? null : null,
        deptcode,
        deptname: deptcode ? departments.get(deptcode) ?? null : null,
        effdate: assignment
          ? requireText(assignment.effdate, errorMessage)
          : null,
      };
      if (showSalary) {
        reportEmployee.salary = assignment
          ? requiredAmount(assignment.salary, errorMessage)
          : null;
      }
      return reportEmployee;
    }),
    showSalary,
  };
}

function mapEmployee(
  row: DatabaseRow,
  includeAdminColumns: boolean,
  errorMessage: string,
): DatabaseRow {
  const employee: DatabaseRow = {
    empno: requireText(row.empno, errorMessage),
    lastname: nullableText(row.lastname, errorMessage),
    firstname: nullableText(row.firstname, errorMessage),
    gender: nullableText(row.gender, errorMessage),
    birthdate: nullableText(row.birthdate, errorMessage),
    hiredate: nullableText(row.hiredate, errorMessage),
    sepdate: nullableText(row.sepdate, errorMessage),
  };
  if (includeAdminColumns) {
    if (typeof row.is_deleted !== "boolean") {
      throw new ReportQueryError(errorMessage);
    }
    employee.status = row.is_deleted ? "Inactive" : "Active";
    employee.stamp = nullableText(row.stamp, errorMessage);
  }
  return employee;
}

async function getAllEmployeesReport(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  includeAdminColumns: boolean,
) {
  const errorMessage = "Could not load All Employees report.";
  const employees = await readAllRows(
    () => {
      let query = supabase
        .from("employee")
        .select(includeAdminColumns
          ? "empno,lastname,firstname,gender,birthdate,hiredate,sepdate,is_deleted,stamp"
          : "empno,lastname,firstname,gender,birthdate,hiredate,sepdate");
      if (!includeAdminColumns) query = query.eq("is_deleted", false);
      return query
        .order("lastname", { ascending: true })
        .order("firstname", { ascending: true })
        .order("empno", { ascending: true });
    },
    "All Employees query failed.",
    errorMessage,
  );
  return {
    employees: employees.map((row) =>
      mapEmployee(row, includeAdminColumns, errorMessage)
    ),
    showAdminColumns: includeAdminColumns,
  };
}

async function getEmployeeJobHistoryReport(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  employeeNumber: string | null,
  includeAdminColumns: boolean,
  showSalary: boolean,
) {
  const errorMessage = "Could not load Employee Job History report.";
  const employeeRows = await readAllRows(
    () => {
      let query = supabase
        .from("employee")
        .select(includeAdminColumns
          ? "empno,firstname,lastname,sepdate,is_deleted"
          : "empno,firstname,lastname,sepdate");
      if (!includeAdminColumns) query = query.eq("is_deleted", false);
      return query
        .order("lastname", { ascending: true })
        .order("firstname", { ascending: true })
        .order("empno", { ascending: true });
    },
    "Employee Job History employee query failed.",
    errorMessage,
  );
  const employees = employeeRows.map((row) => {
    const employee: DatabaseRow = {
      empno: requireText(row.empno, errorMessage),
      firstname: nullableText(row.firstname, errorMessage),
      lastname: nullableText(row.lastname, errorMessage),
      sepdate: nullableText(row.sepdate, errorMessage),
    };
    if (includeAdminColumns) {
      if (typeof row.is_deleted !== "boolean") {
        throw new ReportQueryError(errorMessage);
      }
      employee.status = row.is_deleted ? "Inactive" : "Active";
    }
    return employee;
  });

  if (!employeeNumber) {
    return {
      employees,
      selectedEmployee: null,
      records: [],
      showAdminColumns: includeAdminColumns,
      showSalary,
    };
  }

  const selectedEmployee = employees.find((employee) =>
    employee.empno === employeeNumber
  );
  if (!selectedEmployee) {
    return errorResponse("Employee not found.", 404);
  }

  const records = await readAllRows(
    () => {
      let query = supabase
        .from("jobhistory")
        .select([
          "empno",
          "jobcode",
          "deptcode",
          "effdate",
          ...(showSalary ? ["salary"] : []),
          ...(includeAdminColumns ? ["is_deleted", "stamp"] : []),
        ].join(","))
        .eq("empno", employeeNumber);
      if (!includeAdminColumns) query = query.eq("is_deleted", false);
      return query
        .order("effdate", { ascending: true })
        .order("jobcode", { ascending: true })
        .order("deptcode", { ascending: true });
    },
    "Employee Job History records query failed.",
    errorMessage,
  );

  const [jobs, departments] = await Promise.all([
    getLookupMap(
      supabase,
      "job",
      "jobcode",
      "jobdesc",
      records.map((row) => requireText(row.jobcode, errorMessage)),
      errorMessage,
    ),
    getLookupMap(
      supabase,
      "department",
      "deptcode",
      "deptname",
      records.map((row) => requireText(row.deptcode, errorMessage)),
      errorMessage,
    ),
  ]);

  const mappedRecords = records.map((row) => {
    const jobcode = requireText(row.jobcode, errorMessage);
    const deptcode = requireText(row.deptcode, errorMessage);
    const record: DatabaseRow = {
      empno: requireText(row.empno, errorMessage),
      jobcode,
      jobdesc: jobs.get(jobcode) ?? null,
      deptcode,
      deptname: departments.get(deptcode) ?? null,
      effdate: requireText(row.effdate, errorMessage),
    };
    if (showSalary) record.salary = requiredAmount(row.salary, errorMessage);
    if (includeAdminColumns) {
      if (typeof row.is_deleted !== "boolean") {
        throw new ReportQueryError(errorMessage);
      }
      record.status = row.is_deleted ? "Inactive" : "Active";
      record.stamp = nullableText(row.stamp, errorMessage);
    }
    return record;
  });

  return {
    employees,
    selectedEmployee,
    records: mappedRecords,
    showAdminColumns: includeAdminColumns,
    showSalary,
  };
}

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const authorization = await authorizeModule("REPORTS");
  if (!authorization.allowed) {
    return errorResponse(authorization.error, authorization.status);
  }

  const url = new URL(request.url);
  const reportId = url.searchParams.get("report");
  if (!reportId) {
    return Response.json(
      { reports: getVisibleReports(authorization.rights) },
      { headers: NO_STORE },
    );
  }

  const report = REPORTS.find((item) => item.id === reportId);
  if (!report) return errorResponse("Invalid report.", 400);
  if (!hasGrantedRight(authorization.rights, report.right)) {
    return errorResponse("You do not have permission for this report.", 403);
  }

  let salesReportFilters: SalesReportFilters | null = null;
  if (
    report.id === "top-customers" ||
    report.id === "top-products" ||
    report.id === "top-sales"
  ) {
    salesReportFilters = parseSalesReportFilters(url);
    if (!salesReportFilters) {
      return errorResponse(
        "Enter valid date filters and Top N (1–1000).",
        400,
      );
    }
  }

  let employeeNumber: string | null = null;
  if (report.id === "employee-job-history") {
    const requestedEmployee = url.searchParams.get("employeeNo");
    if (requestedEmployee !== null && requestedEmployee.trim()) {
      employeeNumber = requestedEmployee.trim();
      if (
        Array.from(employeeNumber).length > 5 ||
        employeeNumber.includes("\0")
      ) {
        return errorResponse("Enter a valid Employee No.", 400);
      }
    }
  }

  try {
    const supabase = getSupabaseAdminClient();
    const includeAdminColumns = authorization.actor.role !== "user";
    const showSalary =
      hasGrantedRight(authorization.rights, "hr.access") &&
      hasGrantedRight(authorization.rights, "hr.job_history_view");
    let data: unknown;
    switch (report.id) {
      case "product-master":
        data = await getProductMasterReport(supabase);
        break;
      case "top-customers":
      case "top-products":
      case "top-sales":
        if (!salesReportFilters) {
          return errorResponse(
            "Enter a valid From Date, To Date, and Top N (1–1000).",
            400,
          );
        }
        data = await getSalesReportData(
          supabase,
          report.id,
          salesReportFilters,
        );
        break;
      case "active-employees":
        data = await getActiveEmployeesReport(supabase, showSalary);
        break;
      case "all-employees":
        data = await getAllEmployeesReport(supabase, includeAdminColumns);
        break;
      case "employee-job-history":
        data = await getEmployeeJobHistoryReport(
          supabase,
          employeeNumber,
          includeAdminColumns,
          showSalary,
        );
        if (data instanceof Response) return data;
        break;
      default:
        return errorResponse("Invalid report.", 400);
    }
    return Response.json(data, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ReportQueryError) {
      return errorResponse(error.message, 502);
    }
    console.error(
      "Reports service is unavailable.",
      error instanceof Error ? { message: error.message } : {},
    );
    return errorResponse("Reports service is temporarily unavailable.", 503);
  }
}
