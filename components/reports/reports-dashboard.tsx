"use client";

import { useEffect, useState } from "react";

type ReportId =
  | "product-master"
  | "active-employees"
  | "all-employees"
  | "employee-job-history";

type ReportOption = { id: ReportId; label: string };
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
  "active-employees",
  "all-employees",
  "employee-job-history",
];

const REPORT_HEADERS: Record<ReportId, string> = {
  "product-master": "Product Master List (Current Price)",
  "active-employees": "Active Employees (Not Separated)",
  "all-employees": "All Employees (Including Separated)",
  "employee-job-history": "Employee Job History",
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

  useEffect(() => {
    if (selectedReport === null) return;
    const report = selectedReport;
    const controller = new AbortController();
    async function loadReport(reportId: ReportId) {
      setIsLoadingReport(true);
      setReportError(null);
      const params = new URLSearchParams({ report: reportId });
      if (reportId === "employee-job-history" && selectedEmployeeNo) {
        params.set("employeeNo", selectedEmployeeNo);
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
  }, [selectedReport, selectedEmployeeNo]);

  const selectedOption = reports.find((report) => report.id === selectedReport);
  const historyData = isJobHistoryReport(reportData) ? reportData : null;
  const selectedHistoryEmployee = historyData?.selectedEmployee ?? null;
  const hasReportData = selectedReport !== null && reportData !== null;
  const hasSelectedHistoryEmployee = Boolean(
    selectedEmployeeNo &&
    historyData?.selectedEmployee?.empno === selectedEmployeeNo,
  );
  const canRenderTable = hasReportData &&
    (selectedReport !== "employee-job-history" || hasSelectedHistoryEmployee);
  const showHistoryPrompt = selectedReport === "employee-job-history" &&
    historyData !== null &&
    !hasSelectedHistoryEmployee &&
    !isLoadingReport;
  const table = selectedReport && canRenderTable
    ? renderReportTable(selectedReport, reportData)
    : null;

  function printReport() {
    window.print();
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
            className={`hr-section-tab reports-navigation-button${selectedReport === report.id ? " is-active" : ""}`}
            aria-selected={selectedReport === report.id}
            key={report.id}
            role="tab"
            onClick={() => {
              setSelectedEmployeeNo("");
              setReportData(null);
              setReportError(null);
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
      {selectedReport && selectedOption && reportData !== null && (
        <section
          className="reports-report-sheet is-printable"
          aria-labelledby="reports-sheet-title"
        >
          <header className="reports-report-header">
            <div className="reports-report-title">
              <h2 id="reports-sheet-title">
                {REPORT_HEADERS[selectedReport] ?? selectedOption.label}
              </h2>
              {REPORT_DESCRIPTIONS[selectedReport] && (
                <p>{REPORT_DESCRIPTIONS[selectedReport]}</p>
              )}
              {selectedHistoryEmployee?.empno === selectedEmployeeNo && selectedHistoryEmployee && (
                <p>
                  Employee: {selectedHistoryEmployee.empno} -{" "}
                  {formatEmployeeName(selectedHistoryEmployee)}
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

          {selectedReport === "employee-job-history" && historyData && (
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
