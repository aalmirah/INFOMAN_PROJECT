"use client";

import { useEffect, useState } from "react";

type EmployeeStatus = "all" | "active" | "inactive";
type Employee = {
  empno: string;
  lastname: string | null;
  firstname: string | null;
  gender: string | null;
  birthdate: string | null;
  hiredate: string | null;
  sepdate?: string | null;
  status?: "Active" | "Inactive";
  stamp?: string | null;
};
type EmployeePermissions = { showAdminColumns: boolean };
type EmployeeStatusCounts = { all: number; active: number; inactive: number };
type EmployeeResponse = {
  employees: Employee[];
  status: EmployeeStatus;
  statusCounts: EmployeeStatusCounts | null;
  permissions: EmployeePermissions;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isEmployee(value: unknown, showAdminColumns: boolean): value is Employee {
  if (
    !isRecord(value) ||
    typeof value.empno !== "string" ||
    !isNullableString(value.lastname) ||
    !isNullableString(value.firstname) ||
    !isNullableString(value.gender) ||
    !isNullableString(value.birthdate) ||
    !isNullableString(value.hiredate) ||
    ("sepdate" in value && !isNullableString(value.sepdate))
  ) {
    return false;
  }
  return showAdminColumns
    ? (value.status === "Active" || value.status === "Inactive") &&
      isNullableString(value.stamp)
    : !("status" in value) && !("stamp" in value);
}

function isEmployeeResponse(value: unknown): value is EmployeeResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.employees) ||
    !isRecord(value.permissions) ||
    typeof value.permissions.showAdminColumns !== "boolean" ||
    (value.status !== "all" &&
      value.status !== "active" &&
      value.status !== "inactive")
  ) {
    return false;
  }
  const showAdminColumns = value.permissions.showAdminColumns;
  const countsValid = isRecord(value.statusCounts) &&
    Number.isSafeInteger(value.statusCounts.all) &&
    Number.isSafeInteger(value.statusCounts.active) &&
    Number.isSafeInteger(value.statusCounts.inactive);
  if (
    showAdminColumns
      ? !countsValid
      : value.statusCounts !== null || value.status !== "active"
  ) {
    return false;
  }
  return value.employees.every((employee) =>
    isEmployee(employee, showAdminColumns),
  );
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

export default function EmployeeManagement() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<EmployeeStatus | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [permissions, setPermissions] = useState<EmployeePermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<EmployeeStatusCounts | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");
  const hasFilters = Boolean(search) || status !== null;

  useEffect(() => {
    const controller = new AbortController();

    async function loadEmployees() {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams({ search });
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/employees?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load employees. Please try again.",
          );
        }
        if (!isEmployeeResponse(payload)) {
          throw new Error("The employee list response was invalid.");
        }
        setEmployees(payload.employees);
        setPermissions(payload.permissions);
        setStatusCounts(payload.statusCounts);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load employees. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadEmployees();
    return () => controller.abort();
  }, [search, status]);

  function clearFilters() {
    setSearch("");
    setStatus(null);
  }

  return (
    <section
      aria-label="Employee list"
      aria-busy={isLoading}
      className="table-card customer-list-card department-list-card employee-list-panel"
      role="tabpanel"
    >
      <div className="customer-list-heading-row department-list-heading-row">
        <h2 className="customer-section-title department-section-title">Employees</h2>
        <div className={`customer-heading-controls department-heading-controls${showAdminColumns ? " customer-heading-controls--admin" : ""}`}>
          {statusCounts && (
            <div
              aria-label="Employee status"
              className="customer-status-tabs customer-status-tabs--inline customer-status-tabs--segmented department-status-tabs"
              role="tablist"
            >
              {(["active", "inactive", "all"] as const).map((value) => (
                <button
                  key={value}
                  aria-selected={selectedStatus === value}
                  className={`customer-status-tab${selectedStatus === value ? " is-active" : ""}`}
                  onClick={() => setStatus(value)}
                  role="tab"
                  type="button"
                >
                  {value[0].toUpperCase() + value.slice(1)}{" "}
                  <span className="customer-status-count">({statusCounts[value]})</span>
                </button>
              ))}
            </div>
          )}
          <label className="um-search customer-search-field department-search-field">
            <span className="um-visually-hidden">
              Search employees by employee number, last name, or first name
            </span>
            <input
              className="table-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by employee no., last name, or first name..."
              type="search"
              value={search}
            />
          </label>
        </div>
      </div>

      {isLoading ? (
        <p role="status">Loading employees...</p>
      ) : error ? (
        <p className="um-error" role="alert">{error}</p>
      ) : employees.length === 0 ? (
        hasFilters ? (
          <div className="table-wrap customer-empty-state-wrap">
            <div className="customer-empty-state" role="status">
              <h3>No matching records found</h3>
              <p>No employees match your current search or filters.</p>
              <button
                className="customer-empty-state-clear"
                onClick={clearFilters}
                type="button"
              >
                Clear filters
              </button>
            </div>
          </div>
        ) : (
          <p role="status">
            {`No ${selectedStatus === "all" ? "employees" : `${selectedStatus} employees`} found.`}
          </p>
        )
      ) : (
        <div className="table-wrap department-table-wrap">
          <table className={`user-management-table department-table employee-list-table ${showAdminColumns ? "department-admin-table" : "department-user-table"}`}>
            <thead>
              <tr>
                <th scope="col">Emp No.</th>
                <th scope="col">Last Name</th>
                <th scope="col">First Name</th>
                <th scope="col">Gender</th>
                <th scope="col">Birth Date</th>
                <th scope="col">Hire Date</th>
                <th scope="col">Sep Date</th>
                {showAdminColumns && (
                  <>
                    <th scope="col">Status</th>
                    <th scope="col">Stamp</th>
                  </>
                )}
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => (
                <tr
                  key={employee.empno}
                  className={employee.status === "Inactive" ? "customer-row--inactive" : undefined}
                >
                  <td data-label="Emp No.">
                    <span className="department-card-label">Emp No.</span>
                    <span className="department-cell-value record-identifier employee-empno-value">{employee.empno}</span>
                  </td>
                  <td data-label="Last Name">
                    <span className="department-card-label">Last Name</span>
                    <span className="department-cell-value employee-lastname-value">{employee.lastname ?? ""}</span>
                  </td>
                  <td data-label="First Name">
                    <span className="department-card-label">First Name</span>
                    <span className="department-cell-value">{employee.firstname ?? ""}</span>
                  </td>
                  <td data-label="Gender">
                    <span className="department-card-label">Gender</span>
                    <span className="department-cell-value">{employee.gender ?? ""}</span>
                  </td>
                  <td data-label="Birth Date">
                    <span className="department-card-label">Birth Date</span>
                    <span className="department-cell-value employee-date-value">{employee.birthdate ?? ""}</span>
                  </td>
                  <td data-label="Hire Date">
                    <span className="department-card-label">Hire Date</span>
                    <span className="department-cell-value employee-date-value">{employee.hiredate ?? ""}</span>
                  </td>
                  <td data-label="Sep Date">
                    <span className="department-card-label">Sep Date</span>
                    <span className="department-cell-value employee-date-value">{employee.sepdate?.trim() || "—"}</span>
                  </td>
                  {showAdminColumns && (
                    <>
                      <td data-label="Status">
                        <span className="department-card-label">Status</span>
                        <span className={`customer-status-badge${employee.status === "Inactive" ? " is-inactive" : ""}`}>
                          {employee.status}
                        </span>
                      </td>
                      <td data-label="Stamp">
                        <span className="department-card-label">Stamp</span>
                        <span className="department-cell-value department-stamp">{employee.stamp ?? ""}</span>
                      </td>
                    </>
                  )}
                  <td data-label="Actions">
                    <span className="department-card-label">Actions</span>
                    <div className="customer-row-actions department-row-actions" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
