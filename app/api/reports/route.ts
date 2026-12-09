import {
  authorizeModule,
  hasGrantedRight,
} from "@/lib/auth/rights-authorization";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "no-store" };
const PAGE_SIZE = 1000;

const REPORTS = [
  {
    id: "product-master",
    label: "Product Master List",
    right: "reports.product_master",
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
] as const;

type Report = (typeof REPORTS)[number];
type DatabaseRow = Record<string, unknown>;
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
