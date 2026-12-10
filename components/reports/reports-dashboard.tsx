"use client";

import { useEffect, useState } from "react";

type ReportId =
  | "product-master"
  | "top-customers"
  | "top-products"
  | "active-employees"
  | "all-employees"
  | "employee-job-history"
  | "top-sales";
type SalesReportId = "top-customers" | "top-products" | "top-sales";
type SalesReportFilters = { fromDate: string; toDate: string; topN: number };

type ReportOption = { id: ReportId; label: string };
type TopCustomer = {
  rank: number;
  custno: string;
  custname: string | null;
  totalSales: number;
};
type TopProduct = {
  rank: number;
  prodcode: string;
  description: string | null;
  qtySold: number;
  salesAmount: number;
};
type TopSale = {
  rank: number;
  transno: string;
  salesdate: string;
  customer: string | null;
  employee: string | null;
  total: number;
};
type ProductRow = {
  prodcode: string;
  description: string | null;
  unit: string | null;
  currentPrice: number | null;
};
type EmployeeRow = {
  empno: string;
  lastname: string | null;
  firstname: string | null;
  gender?: string | null;
  birthdate?: string | null;
  hiredate?: string | null;
  sepdate?: string | null;
  jobcode?: string | null;
  jobdesc?: string | null;
  deptcode?: string | null;
  deptname?: string | null;
  effdate?: string | null;
  salary?: number | null;
  status?: "Active" | "Inactive";
  stamp?: string | null;
};
type EmployeeOption = {
  empno: string;
  firstname: string | null;
  lastname: string | null;
  sepdate: string | null;
  status?: "Active" | "Inactive";
};
type JobHistoryRow = {
  empno: string;
  jobcode: string;
  jobdesc: string | null;
  deptcode: string;
  deptname: string | null;
  effdate: string;
  salary?: number | null;
  status?: "Active" | "Inactive";
  stamp?: string | null;
};
type JobHistoryReport = {
  employees: EmployeeOption[];
  selectedEmployee: EmployeeOption | null;
  records: JobHistoryRow[];
  showAdminColumns: boolean;
  showSalary: boolean;
};
type ProductReport = { products: ProductRow[] };
type TopCustomersReport = { customers: TopCustomer[] };
type TopProductsReport = { products: TopProduct[] };
type TopSalesReport = { sales: TopSale[] };
type ActiveEmployeesReport = { employees: EmployeeRow[]; showSalary: boolean };
type AllEmployeesReport = {
  employees: EmployeeRow[];
  showAdminColumns: boolean;
};
type ReportTableData = {
  headers: string[];
  rows: { key: string; cells: string[] }[];
  statusColumn?: number;
  tableClassName?: string;
};

const REPORT_IDS: ReportId[] = [
  "product-master",
  "top-customers",
  "top-products",
  "active-employees",
  "all-employees",
  "employee-job-history",
  "top-sales",
];

const REPORT_HEADERS: Record<ReportId, string> = {
  "product-master": "Product Master List (Current Price)",
  "top-customers": "Top Customers by Sales",
  "top-products": "Top Products by Sales Amount",
  "active-employees": "Active Employees (Not Separated)",
  "all-employees": "All Employees (Including Separated)",
  "employee-job-history": "Employee Job History",
  "top-sales": "Top Sales",
};

const REPORT_DESCRIPTIONS: Partial<Record<ReportId, string>> = {
  "active-employees": "Employees with no separation date.",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableAmount(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isReportId(value: unknown): value is ReportId {
  return typeof value === "string" && REPORT_IDS.some((reportId) => reportId === value);
}

function isSalesReportId(report: ReportId): report is SalesReportId {
  return report === "top-customers" ||
    report === "top-products" ||
    report === "top-sales";
}

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function getValidSalesFilters(
  fromDate: string,
  toDate: string,
  topN: string,
): SalesReportFilters | null {
  const parsedTopN = Number(topN);
  if (
    (fromDate !== "" && !isValidISODate(fromDate)) ||
    (toDate !== "" && !isValidISODate(toDate)) ||
    (fromDate !== "" && toDate !== "" && fromDate > toDate) ||
    !Number.isSafeInteger(parsedTopN) ||
    parsedTopN < 1 ||
    parsedTopN > 1000
  ) {
    return null;
  }
  return { fromDate, toDate, topN: parsedTopN };
}

function isReportOption(value: unknown): value is ReportOption {
  return isRecord(value) &&
    isReportId(value.id) &&
    typeof value.label === "string";
}

function isProductRow(value: unknown): value is ProductRow {
  return isRecord(value) &&
    typeof value.prodcode === "string" &&
    isNullableText(value.description) &&
    isNullableText(value.unit) &&
    isNullableAmount(value.currentPrice);
}

function isEmployeeRow(value: unknown): value is EmployeeRow {
  if (
    !isRecord(value) ||
    typeof value.empno !== "string" ||
    !isNullableText(value.lastname) ||
    !isNullableText(value.firstname)
  ) {
    return false;
  }
  return [
    "gender",
    "birthdate",
    "hiredate",
    "sepdate",
    "jobcode",
    "jobdesc",
    "deptcode",
    "deptname",
    "effdate",
  ].every((key) => !(key in value) || isNullableText(value[key])) &&
    (!("salary" in value) || isNullableAmount(value.salary)) &&
    (!("status" in value) || value.status === "Active" || value.status === "Inactive") &&
    (!("stamp" in value) || isNullableText(value.stamp));
}

function isEmployeeOption(value: unknown): value is EmployeeOption {
  return isRecord(value) &&
    typeof value.empno === "string" &&
    isNullableText(value.firstname) &&
    isNullableText(value.lastname) &&
    isNullableText(value.sepdate) &&
    (!("status" in value) || value.status === "Active" || value.status === "Inactive");
}

function isJobHistoryRow(value: unknown): value is JobHistoryRow {
  return isRecord(value) &&
    typeof value.empno === "string" &&
    typeof value.jobcode === "string" &&
    isNullableText(value.jobdesc) &&
    typeof value.deptcode === "string" &&
    isNullableText(value.deptname) &&
    typeof value.effdate === "string" &&
    (!("salary" in value) || isNullableAmount(value.salary)) &&
    (!("status" in value) || value.status === "Active" || value.status === "Inactive") &&
    (!("stamp" in value) || isNullableText(value.stamp));
}

function isProductReport(value: unknown): value is ProductReport {
  return isRecord(value) &&
    Array.isArray(value.products) &&
    value.products.every(isProductRow);
}

function isTopCustomersReport(value: unknown): value is TopCustomersReport {
  return isRecord(value) &&
    Array.isArray(value.customers) &&
    value.customers.every((customer) =>
      isRecord(customer) &&
      Number.isSafeInteger(customer.rank) &&
      typeof customer.custno === "string" &&
      isNullableText(customer.custname) &&
      typeof customer.totalSales === "number" &&
      Number.isFinite(customer.totalSales),
    );
}

function isTopProductsReport(value: unknown): value is TopProductsReport {
  return isRecord(value) &&
    Array.isArray(value.products) &&
    value.products.every((product) =>
      isRecord(product) &&
      Number.isSafeInteger(product.rank) &&
      typeof product.prodcode === "string" &&
      isNullableText(product.description) &&
      typeof product.qtySold === "number" &&
      Number.isFinite(product.qtySold) &&
      typeof product.salesAmount === "number" &&
      Number.isFinite(product.salesAmount),
    );
}

function isTopSalesReport(value: unknown): value is TopSalesReport {
  return isRecord(value) &&
    Array.isArray(value.sales) &&
    value.sales.every((sale) =>
      isRecord(sale) &&
      Number.isSafeInteger(sale.rank) &&
      typeof sale.transno === "string" &&
      typeof sale.salesdate === "string" &&
      isNullableText(sale.customer) &&
      isNullableText(sale.employee) &&
      typeof sale.total === "number" &&
      Number.isFinite(sale.total),
    );
}

function isActiveEmployeesReport(value: unknown): value is ActiveEmployeesReport {
  return isRecord(value) &&
    typeof value.showSalary === "boolean" &&
    Array.isArray(value.employees) &&
    value.employees.every(isEmployeeRow);
}

function isAllEmployeesReport(value: unknown): value is AllEmployeesReport {
  return isRecord(value) &&
    typeof value.showAdminColumns === "boolean" &&
    Array.isArray(value.employees) &&
    value.employees.every(isEmployeeRow);
}

function isJobHistoryReport(value: unknown): value is JobHistoryReport {
  return isRecord(value) &&
    typeof value.showAdminColumns === "boolean" &&
    typeof value.showSalary === "boolean" &&
    Array.isArray(value.employees) &&
    value.employees.every(isEmployeeOption) &&
    (value.selectedEmployee === null || isEmployeeOption(value.selectedEmployee)) &&
    Array.isArray(value.records) &&
    value.records.every(isJobHistoryRow);
}

function isReportPayload(report: ReportId, value: unknown): boolean {
  if (report === "product-master") return isProductReport(value);
  if (report === "top-customers") return isTopCustomersReport(value);
  if (report === "top-products") return isTopProductsReport(value);
  if (report === "top-sales") return isTopSalesReport(value);
  if (report === "active-employees") return isActiveEmployeesReport(value);
  if (report === "all-employees") return isAllEmployeesReport(value);
  return isJobHistoryReport(value);
}

function getErrorMessage(value: unknown): string | null {
  return isRecord(value) && typeof value.error === "string" ? value.error : null;
}

async function readJsonResponse(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined) return "Not provided";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatQuantity(value: number): string {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

function formatEmployeeName(employee: EmployeeOption): string {
  return [employee.lastname, employee.firstname].filter(Boolean).join(", ");
}

function formatLookup(code: string | null | undefined, description: string | null | undefined): string {
  if (!code) return "-";
  return description ? `${code} - ${description}` : code;
}

function ReportTable({
  headers,
  rows,
  statusColumn,
  tableClassName,
}: {
  headers: string[];
  rows: { key: string; cells: string[] }[];
  statusColumn?: number;
  tableClassName?: string;
}) {
  return (
    <div className="reports-table-scroll">
      <table className={`data-table${tableClassName ? ` ${tableClassName}` : ""}`}>
        <thead>
          <tr>{headers.map((header) => <th key={header} scope="col">{header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.length > 0
            ? rows.map((row) => (
              <tr key={row.key}>
                {row.cells.map((cell, index) => (
                  <td
                    className={statusColumn === index ? "reports-status-cell" : undefined}
                    key={`${row.key}-${index}`}
                  >
                    {statusColumn === index && (cell === "Active" || cell === "Inactive")
                      ? (
                        <span className={`customer-status-badge${cell === "Inactive" ? " is-inactive" : ""}`}>
                          {cell}
                        </span>
                      )
                      : cell}
                  </td>
                ))}
              </tr>
            ))
            : <tr><td colSpan={headers.length}>No records found.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function renderReportTable(
  report: ReportId,
  data: unknown,
): ReportTableData | null {
  if (report === "product-master" && isProductReport(data)) {
    const products = data.products;
    return {
      headers: ["Product Code", "Description", "Unit", "Current Price"],
      tableClassName: "reports-product-table",
      rows: products.map((product) => ({
        key: product.prodcode,
        cells: [
          product.prodcode,
          product.description ?? "-",
          product.unit ?? "-",
          formatCurrency(product.currentPrice),
        ],
      })),
    };
  }
  if (report === "top-customers" && isTopCustomersReport(data)) {
    return {
      headers: ["Rank", "Cust No", "Customer Name", "Total Sales"],
      rows: data.customers.map((customer) => ({
        key: customer.custno,
        cells: [
          String(customer.rank),
          customer.custno,
          customer.custname ?? "-",
          formatCurrency(customer.totalSales),
        ],
      })),
    };
  }
  if (report === "top-products" && isTopProductsReport(data)) {
    return {
      headers: ["Rank", "Prod Code", "Description", "Qty Sold", "Sales Amount"],
      rows: data.products.map((product) => ({
        key: product.prodcode,
        cells: [
          String(product.rank),
          product.prodcode,
          product.description ?? "-",
          formatQuantity(product.qtySold),
          formatCurrency(product.salesAmount),
        ],
      })),
    };
  }
  if (report === "top-sales" && isTopSalesReport(data)) {
    return {
      headers: ["Rank", "Trans No", "Date", "Customer", "Employee", "Total"],
      rows: data.sales.map((sale) => ({
        key: sale.transno,
        cells: [
          String(sale.rank),
          sale.transno,
          formatDate(sale.salesdate),
          sale.customer ?? "-",
          sale.employee ?? "-",
          formatCurrency(sale.total),
        ],
      })),
    };
  }
  if (report === "active-employees" && isActiveEmployeesReport(data)) {
    const employees = data.employees;
    return {
      headers: [
        "Emp No",
        "Last Name",
        "First Name",
        "Gender",
        "Birth Date",
        "Hire Date",
      ],
      rows: employees.map((employee) => ({
        key: employee.empno,
        cells: [
          employee.empno,
          employee.lastname ?? "-",
          employee.firstname ?? "-",
          employee.gender ?? "-",
          formatDate(employee.birthdate),
          formatDate(employee.hiredate),
        ],
      })),
    };
  }
  if (report === "all-employees" && isAllEmployeesReport(data)) {
    const employees = data.employees;
    const showAdminColumns = data.showAdminColumns === true;
    return {
      headers: [
        "Emp No",
        "Last Name",
        "First Name",
        "Gender",
        "Birth Date",
        "Hire Date",
        "Sep Date",
        ...(showAdminColumns ? ["Status"] : []),
      ],
      statusColumn: showAdminColumns ? 7 : undefined,
      rows: employees.map((employee) => ({
        key: employee.empno,
        cells: [
          employee.empno,
          employee.lastname ?? "-",
          employee.firstname ?? "-",
          employee.gender ?? "-",
          formatDate(employee.birthdate),
          formatDate(employee.hiredate),
          formatDate(employee.sepdate),
          ...(showAdminColumns ? [employee.status ?? "-"] : []),
        ],
      })),
    };
  }
  if (report !== "employee-job-history" || !isJobHistoryReport(data)) return null;
  const history = data;
  return {
    headers: [
      "Eff Date",
      "Job",
      "Department",
      ...(history.showSalary ? ["Salary"] : []),
    ],
    rows: history.records.map((record) => ({
      key: `${record.empno}-${record.jobcode}-${record.effdate}`,
      cells: [
        formatDate(record.effdate),
        formatLookup(record.jobcode, record.jobdesc),
        formatLookup(record.deptcode, record.deptname),
        ...(history.showSalary ? [formatCurrency(record.salary)] : []),
      ],
    })),
  };
}

export default function ReportsDashboard() {
  const [reports, setReports] = useState<ReportOption[]>([]);
  const [isLoadingReports, setIsLoadingReports] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<ReportId | null>(null);
  const [selectedEmployeeNo, setSelectedEmployeeNo] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [topN, setTopN] = useState("6");
  const [appliedSalesFilters, setAppliedSalesFilters] =
    useState<SalesReportFilters | null>(() => ({
      fromDate: "",
      toDate: "",
      topN: 6,
    }));
  const [reportData, setReportData] = useState<unknown>(null);
  const [isLoadingReport, setIsLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadReports() {
      setIsLoadingReports(true);
      setAccessError(null);
      try {
        const response = await fetch("/api/reports", {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(getErrorMessage(payload) ?? "Could not load available reports.");
        }
        if (
          !isRecord(payload) ||
          !Array.isArray(payload.reports) ||
          !payload.reports.every(isReportOption)
        ) {
          throw new Error("The available reports response was invalid.");
        }
        setReports(payload.reports);
      } catch (error) {
        if (controller.signal.aborted) return;
        setAccessError(
          error instanceof Error ? error.message : "Could not load available reports.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoadingReports(false);
      }
    }
    void loadReports();
    return () => controller.abort();
  }, []);

  const activeReportId = selectedReport ??
    (reports.some((report) => report.id === "top-customers")
      ? "top-customers"
      : null);

  useEffect(() => {
    if (activeReportId === null) return;
    const report = activeReportId;
    if (isSalesReportId(report) && !appliedSalesFilters) return;
    const controller = new AbortController();
    async function loadReport(reportId: ReportId) {
      setIsLoadingReport(true);
      setReportError(null);
      const params = new URLSearchParams({ report: reportId });
      if (reportId === "employee-job-history" && selectedEmployeeNo) {
        params.set("employeeNo", selectedEmployeeNo);
      }
      if (isSalesReportId(reportId) && appliedSalesFilters) {
        if (appliedSalesFilters.fromDate) {
          params.set("fromDate", appliedSalesFilters.fromDate);
        }
        if (appliedSalesFilters.toDate) {
          params.set("toDate", appliedSalesFilters.toDate);
        }
        params.set("topN", String(appliedSalesFilters.topN));
      }
      try {
        const response = await fetch(`/api/reports?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(getErrorMessage(payload) ?? "Could not load this report.");
        }
        if (!isReportPayload(reportId, payload)) {
          throw new Error("The report response was invalid.");
        }
        setReportData(payload);
      } catch (error) {
        if (controller.signal.aborted) return;
        setReportError(
          error instanceof Error ? error.message : "Could not load this report.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoadingReport(false);
      }
    }
    void loadReport(report);
    return () => controller.abort();
  }, [activeReportId, selectedEmployeeNo, appliedSalesFilters]);

  const selectedOption = reports.find((report) => report.id === activeReportId);
  const historyData = isJobHistoryReport(reportData) ? reportData : null;
  const selectedHistoryEmployee = historyData?.selectedEmployee ?? null;
  const hasReportData = activeReportId !== null && reportData !== null;
  const hasSelectedHistoryEmployee = Boolean(
    selectedEmployeeNo &&
    historyData?.selectedEmployee?.empno === selectedEmployeeNo,
  );
  const canRenderTable = hasReportData &&
    (activeReportId !== "employee-job-history" || hasSelectedHistoryEmployee);
  const showHistoryPrompt = activeReportId === "employee-job-history" &&
    historyData !== null &&
    !hasSelectedHistoryEmployee &&
    !isLoadingReport;
  const table = activeReportId && canRenderTable
    ? renderReportTable(activeReportId, reportData)
    : null;

  function printReport() {
    window.print();
  }

  function updateSalesFilters(
    nextFromDate: string,
    nextToDate: string,
    nextTopN: string,
  ) {
    setFromDate(nextFromDate);
    setToDate(nextToDate);
    setTopN(nextTopN);
    const filters = getValidSalesFilters(nextFromDate, nextToDate, nextTopN);
    if (!filters) {
      if (
        (nextFromDate !== "" && !isValidISODate(nextFromDate)) ||
        (nextToDate !== "" && !isValidISODate(nextToDate)) ||
        (nextFromDate !== "" && nextToDate !== "" && nextFromDate > nextToDate)
      ) {
        setReportError("Use valid dates and make sure From Date is on or before To Date.");
      } else {
        setReportError("Top N must be a whole number from 1 to 1000.");
      }
      return;
    }
    setReportError(null);
    setReportData(null);
    setAppliedSalesFilters(filters);
  }

  return (
    <section className="reports-workspace" aria-label="Reports">
      <nav
        aria-label="Available reports"
        className="hr-section-tabs reports-navigation"
        role="tablist"
      >
        {reports.map((report) => (
          <button
            type="button"
            className={`hr-section-tab reports-navigation-button${activeReportId === report.id ? " is-active" : ""}`}
            aria-selected={activeReportId === report.id}
            key={report.id}
            role="tab"
            onClick={() => {
              setSelectedEmployeeNo("");
              setReportData(null);
              setIsLoadingReport(false);
              setReportError(null);
              setAppliedSalesFilters(
                isSalesReportId(report.id)
                  ? getValidSalesFilters(fromDate, toDate, topN)
                  : null,
              );
              setSelectedReport(report.id);
            }}
          >
            {report.label}
          </button>
        ))}
      </nav>

      {isLoadingReports && <p className="form-help" aria-live="polite">Loading available reports...</p>}
      {accessError && <p className="field-error" role="alert">{accessError}</p>}
      {!isLoadingReports && !accessError && reports.length === 0 && (
        <p className="reports-empty-access">No reports are currently assigned to your account.</p>
      )}

      {isLoadingReport && (
        <p className="form-help" aria-live="polite">Loading report...</p>
      )}
      {reportError && <p className="field-error" role="alert">{reportError}</p>}
      {activeReportId && selectedOption &&
        (reportData !== null || isSalesReportId(activeReportId)) && (
        <section
          className="reports-report-sheet is-printable"
          aria-labelledby="reports-sheet-title"
        >
          <header className="reports-report-header">
            <div className="reports-report-title">
              <h2 id="reports-sheet-title">
                {REPORT_HEADERS[activeReportId] ?? selectedOption.label}
              </h2>
              {REPORT_DESCRIPTIONS[activeReportId] && (
                <p>{REPORT_DESCRIPTIONS[activeReportId]}</p>
              )}
              {selectedHistoryEmployee?.empno === selectedEmployeeNo && selectedHistoryEmployee && (
                <p>
                  Employee: {selectedHistoryEmployee.empno} -{" "}
                  {formatEmployeeName(selectedHistoryEmployee)}
                </p>
              )}
              {isSalesReportId(activeReportId) && appliedSalesFilters && (
                <p className="reports-applied-filters">
                  From Date: {appliedSalesFilters.fromDate
                    ? formatDate(appliedSalesFilters.fromDate)
                    : "Any"}{" "}
                  | To Date: {appliedSalesFilters.toDate
                    ? formatDate(appliedSalesFilters.toDate)
                    : "Any"}{" "}
                  | Top N: {appliedSalesFilters.topN}
                </p>
              )}
            </div>
            {hasReportData && (
              <div className="reports-actions">
                <button
                  className="button button-secondary customer-add-button reports-print-button"
                  type="button"
                  onClick={printReport}
                >
                  <svg
                    aria-hidden="true"
                    className="reports-print-icon"
                    viewBox="0 0 20 20"
                    fill="none"
                  >
                    <path
                      d="M5 7V3h10v4M5 14H3V8h14v6h-2M5 12h10v5H5z"
                      stroke="currentColor"
                      strokeLinejoin="round"
                      strokeWidth="1.5"
                    />
                    <path d="M14 9h1" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                  Print
                </button>
                <button
                  className="button button-primary customer-add-button"
                  type="button"
                  onClick={printReport}
                >
                  Save as PDF
                </button>
              </div>
            )}
          </header>

          {isSalesReportId(activeReportId) && (
            <div
              className="reports-sales-filters"
            >
              <div>
                <label htmlFor="reports-from-date">From Date</label>
                <input
                  id="reports-from-date"
                  type="date"
                  value={fromDate}
                  onChange={(event) =>
                    updateSalesFilters(event.target.value, toDate, topN)}
                />
              </div>
              <div>
                <label htmlFor="reports-to-date">To Date</label>
                <input
                  id="reports-to-date"
                  type="date"
                  value={toDate}
                  onChange={(event) =>
                    updateSalesFilters(fromDate, event.target.value, topN)}
                />
              </div>
              <div>
                <label htmlFor="reports-top-n">Top N (max rows)</label>
                <input
                  id="reports-top-n"
                  type="number"
                  min="1"
                  max="1000"
                  step="1"
                  required
                  value={topN}
                  onChange={(event) =>
                    updateSalesFilters(fromDate, toDate, event.target.value)}
                />
              </div>
            </div>
          )}

          {activeReportId === "employee-job-history" && historyData && (
            <div className="reports-employee-filter">
              <label htmlFor="reports-employee">Employee</label>
              <select
                id="reports-employee"
                value={selectedEmployeeNo}
                onChange={(event) => {
                  setReportError(null);
                  setSelectedEmployeeNo(event.target.value);
                }}
              >
                <option value="">Select an employee</option>
                {historyData.employees.map((employee) => (
                  <option value={employee.empno} key={employee.empno}>
                    {employee.empno} - {formatEmployeeName(employee)}
                    {employee.status === "Inactive" ? " (Inactive)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {table && (
            <div className="table-card reports-table-card">
              <ReportTable
                headers={table.headers}
                rows={table.rows}
                statusColumn={table.statusColumn}
                tableClassName={table.tableClassName}
              />
            </div>
          )}
          {showHistoryPrompt && (
            <p className="reports-selection-prompt">
              Select an employee to view their job history.
            </p>
          )}
        </section>
      )}
    </section>
  );
}
