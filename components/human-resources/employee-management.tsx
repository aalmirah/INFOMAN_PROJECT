"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  validateEmployeeForm,
  type EmployeeFormValues,
} from "@/lib/human-resources/employee-validation";
import type { JobHistoryUiPermissions } from "@/lib/human-resources/job-history-ui";
import JobHistoryManagement from "@/components/human-resources/job-history-management";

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
type EmployeePermissions = {
  showAdminColumns: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
};
type EmployeeStatusCounts = { all: number; active: number; inactive: number };
type EmployeeDialog =
  | { mode: "add" }
  | { mode: "edit"; employee: Employee };
type EmployeeConfirmation = {
  employee: Employee;
  action: "delete" | "restore";
};
type EmployeeResponse = {
  employees: Employee[];
  status: EmployeeStatus;
  statusCounts: EmployeeStatusCounts | null;
  permissions: EmployeePermissions;
};

const EMPTY_EMPLOYEE_FORM: EmployeeFormValues = {
  empno: "",
  lastname: "",
  firstname: "",
  gender: "",
  birthdate: "",
  hiredate: "",
  sepdate: "",
};

const NO_JOB_HISTORY_PERMISSIONS: JobHistoryUiPermissions = {
  canView: false,
  canAdd: false,
  canEdit: false,
  canDelete: false,
  showAdminColumns: false,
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
    typeof value.permissions.canAdd !== "boolean" ||
    typeof value.permissions.canEdit !== "boolean" ||
    typeof value.permissions.canDelete !== "boolean" ||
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

export default function EmployeeManagement({
  jobHistoryPermissions = NO_JOB_HISTORY_PERMISSIONS,
}: {
  jobHistoryPermissions?: JobHistoryUiPermissions;
} = {}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<EmployeeStatus | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [permissions, setPermissions] = useState<EmployeePermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<EmployeeStatusCounts | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<EmployeeDialog | null>(null);
  const [form, setForm] = useState<EmployeeFormValues>(EMPTY_EMPLOYEE_FORM);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<EmployeeConfirmation | null>(null);
  const [historyEmployee, setHistoryEmployee] = useState<Employee | null>(null);
  const [busyEmployee, setBusyEmployee] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const savingRef = useRef(false);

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
  }, [search, status, refreshKey]);

  useEffect(() => {
    if (!dialog) return;

    const modal = document.querySelector<HTMLElement>(".employee-dialog");
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    modal?.querySelector<HTMLElement>("input, select, button")?.focus();

    function keepFocusInDialog(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!savingRef.current) setDialog(null);
        return;
      }
      if (event.key !== "Tab" || !modal) return;

      const focusable = Array.from(
        modal.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", keepFocusInDialog);
    return () => {
      document.removeEventListener("keydown", keepFocusInDialog);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [dialog]);

  function openAddDialog() {
    if (!permissions?.canAdd) return;
    setForm(EMPTY_EMPLOYEE_FORM);
    setActionError(null);
    setActionSuccess(null);
    setDialog({ mode: "add" });
  }

  function openEditDialog(employee: Employee) {
    if (
      !permissions?.canEdit ||
      employee.status === "Inactive"
    ) {
      return;
    }
    setForm({
      empno: employee.empno,
      lastname: employee.lastname ?? "",
      firstname: employee.firstname ?? "",
      gender: employee.gender ?? "",
      birthdate: employee.birthdate ?? "",
      hiredate: employee.hiredate ?? "",
      sepdate: employee.sepdate ?? "",
    });
    setActionError(null);
    setActionSuccess(null);
    setDialog({ mode: "edit", employee });
  }

  function openJobHistory(employee: Employee) {
    if (!jobHistoryPermissions.canView) return;
    setHistoryEmployee(employee);
  }

  async function submitEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || savingRef.current) return;
    if (
      (dialog.mode === "add" && !permissions?.canAdd) ||
      (dialog.mode === "edit" && !permissions?.canEdit)
    ) {
      return;
    }

    const validationError = validateEmployeeForm(form);
    if (validationError) {
      setActionError(validationError);
      return;
    }

    const fields = {
      lastname: form.lastname,
      firstname: form.firstname,
      gender: form.gender,
      birthdate: form.birthdate,
      hiredate: form.hiredate,
      sepdate: form.sepdate,
    };
    const isAdding = dialog.mode === "add";
    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch(
        isAdding
          ? "/api/employees"
          : `/api/employees/${encodeURIComponent(dialog.employee.empno)}`,
        {
          method: isAdding ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(isAdding ? form : fields),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not save employee. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The employee save response was invalid.");
      }

      setDialog(null);
      setActionSuccess(isAdding ? "Employee added successfully." : "Employee updated successfully.");
      setRefreshKey((current) => current + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save employee. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function openStateConfirmation(
    employee: Employee,
    action: "delete" | "restore",
  ) {
    if (
      !permissions?.canDelete ||
      (action === "delete" && employee.status === "Inactive") ||
      (action === "restore" && employee.status !== "Inactive")
    ) {
      return;
    }
    setActionError(null);
    setConfirmation({ employee, action });
  }

  async function changeEmployeeState(
    employee: Employee,
    action: "delete" | "restore",
  ) {
    if (busyEmployee || !permissions?.canDelete) return;
    setConfirmation(null);
    setBusyEmployee(employee.empno);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch(
        `/api/employees/${encodeURIComponent(employee.empno)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? `Could not ${action} employee. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error(`The employee ${action} response was invalid.`);
      }
      setActionSuccess(action === "delete"
        ? "Employee marked inactive."
        : "Employee restored successfully.");
      setRefreshKey((current) => current + 1);
    } catch (stateError) {
      setActionError(
        stateError instanceof Error
          ? stateError.message
          : `Could not ${action} employee. Please try again.`,
      );
    } finally {
      setBusyEmployee(null);
    }
  }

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
          {permissions?.canAdd && (
            <button
              className="button button-primary customer-add-button"
              onClick={openAddDialog}
              type="button"
            >
              + Add Employee
            </button>
          )}
        </div>
      </div>

      {actionSuccess && <p role="status">{actionSuccess}</p>}
      {actionError && !dialog && !confirmation && (
        <p className="um-error" role="alert">{actionError}</p>
      )}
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
                    <div className="customer-row-actions department-row-actions employee-actions-layout">
                      <div className="employee-actions-primary-row">
                        {permissions?.canEdit && employee.status !== "Inactive" && (
                          <button
                            aria-label={`Edit employee ${employee.empno}`}
                            className="customer-action-button employee-action-edit"
                            onClick={() => openEditDialog(employee)}
                            type="button"
                          >
                            Edit
                          </button>
                        )}
                        {permissions?.canDelete && employee.status !== "Inactive" && (
                          <button
                            aria-label={`Delete employee ${employee.empno}`}
                            className="customer-action-button employee-action-delete"
                            disabled={busyEmployee === employee.empno}
                            onClick={() => openStateConfirmation(employee, "delete")}
                            type="button"
                          >
                            {busyEmployee === employee.empno ? "Saving..." : "Delete"}
                          </button>
                        )}
                        {permissions?.canDelete && employee.status === "Inactive" && (
                          <button
                            aria-label={`Restore employee ${employee.empno}`}
                            className="customer-action-button employee-action-restore"
                            disabled={busyEmployee === employee.empno}
                            onClick={() => openStateConfirmation(employee, "restore")}
                            type="button"
                          >
                            {busyEmployee === employee.empno ? "Saving..." : "Restore"}
                          </button>
                        )}
                      </div>
                      {jobHistoryPermissions.canView && employee.status !== "Inactive" && (
                        <button
                          aria-label={`View Job History for employee ${employee.empno}`}
                          className="customer-action-button employee-history-button"
                          onClick={() => openJobHistory(employee)}
                          type="button"
                        >
                          History
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog && (
        <div
          className="customer-modal-layer"
        >
          <div
            aria-hidden="true"
            className="customer-modal-backdrop"
            onMouseDown={() => {
              if (!isSaving) setDialog(null);
            }}
          />
          <section
            aria-labelledby="employee-dialog-title"
            aria-modal="true"
            className="customer-dialog employee-dialog"
            role="dialog"
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="employee-dialog-title">
                  {dialog.mode === "add"
                    ? "Add Employee"
                    : "Edit Employee"}
                </h2>
                <p className="customer-dialog-subtitle">
                  {dialog.mode === "add"
                    ? "Enter employee details"
                    : "Update employee details"}
                </p>
              </div>
              <button
                aria-label="Close employee form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={() => setDialog(null)}
                type="button"
              >
                ×
              </button>
            </div>
            <form
              className="employee-form-grid"
              onSubmit={(event) => void submitEmployee(event)}
            >
              <label className="customer-form-field">
                <span>Employee No.</span>
                <input
                  autoComplete="off"
                  maxLength={5}
                  name="empno"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    empno: event.target.value,
                  }))}
                  placeholder={dialog.mode === "add" ? "e.g. 12345" : undefined}
                  readOnly={dialog.mode === "edit"}
                  required
                  value={form.empno}
                />
              </label>
              <label className="customer-form-field">
                <span>Gender</span>
                <select
                  name="gender"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    gender: event.target.value,
                  }))}
                  required
                  value={form.gender}
                >
                  <option value="">Select gender</option>
                  <option value="F">Female</option>
                  <option value="M">Male</option>
                </select>
              </label>
              <label className="customer-form-field">
                <span>First Name</span>
                <input
                  maxLength={15}
                  name="firstname"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    firstname: event.target.value,
                  }))}
                  placeholder={dialog.mode === "add" ? "e.g. Maria" : undefined}
                  required
                  value={form.firstname}
                />
              </label>
              <label className="customer-form-field">
                <span>Last Name</span>
                <input
                  maxLength={15}
                  name="lastname"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    lastname: event.target.value,
                  }))}
                  placeholder={dialog.mode === "add" ? "e.g. Santos" : undefined}
                  required
                  value={form.lastname}
                />
              </label>
              <label className="customer-form-field">
                <span>Birth Date</span>
                <input
                  name="birthdate"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    birthdate: event.target.value,
                  }))}
                  placeholder={dialog.mode === "add" ? "YYYY-MM-DD" : undefined}
                  required
                  type="date"
                  value={form.birthdate}
                />
              </label>
              <label className="customer-form-field">
                <span>Hire Date</span>
                <input
                  name="hiredate"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    hiredate: event.target.value,
                  }))}
                  placeholder={dialog.mode === "add" ? "YYYY-MM-DD" : undefined}
                  required
                  type="date"
                  value={form.hiredate}
                />
              </label>
              <label className="customer-form-field employee-form-full">
                <span>Separation Date (optional)</span>
                <input
                  name="sepdate"
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    sepdate: event.target.value,
                  }))}
                  placeholder={dialog.mode === "add" ? "YYYY-MM-DD" : undefined}
                  type="date"
                  value={form.sepdate}
                />
              </label>
              {actionError && (
                <p className="um-error employee-form-full" role="alert">
                  {actionError}
                </p>
              )}
              <div className="customer-dialog-actions employee-form-full">
                <button className="button button-primary" disabled={isSaving} type="submit">
                  {isSaving
                    ? "Saving..."
                    : dialog.mode === "add"
                      ? "Save Employee"
                      : "Update Employee"}
                </button>
                <button
                  className="customer-dialog-cancel"
                  disabled={isSaving}
                  onClick={() => setDialog(null)}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {confirmation && (
        <div className="customer-modal-layer department-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="employee-confirmation-title"
            aria-modal="true"
            className="customer-dialog department-dialog"
            role="dialog"
          >
            <div className="customer-dialog-header">
              <h2 id="employee-confirmation-title">
                {confirmation.action === "delete"
                  ? "Confirm Delete"
                  : "Confirm Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message department-confirmation-message">
              {confirmation.action === "delete"
                ? `Mark employee ${confirmation.employee.empno} as inactive? Their record and related records will be retained.`
                : `Restore employee ${confirmation.employee.empno} to active status?`}
            </p>
            {actionError && <p className="um-error" role="alert">{actionError}</p>}
            <div className="customer-dialog-actions department-dialog-actions">
              <button
                className="customer-dialog-cancel"
                disabled={busyEmployee !== null}
                onClick={() => setConfirmation(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className={`customer-confirm-button${confirmation.action === "delete" ? " is-danger" : ""}`}
                disabled={busyEmployee !== null}
                onClick={() => void changeEmployeeState(
                  confirmation.employee,
                  confirmation.action,
                )}
                type="button"
              >
                {confirmation.action === "delete" ? "Delete" : "Restore"}
              </button>
            </div>
          </section>
        </div>
      )}
      {historyEmployee && jobHistoryPermissions.canView && (
        <JobHistoryManagement
          employee={historyEmployee}
          employeeIsActive={historyEmployee.status !== "Inactive"}
          onClose={() => setHistoryEmployee(null)}
          permissions={{
            ...jobHistoryPermissions,
            showAdminColumns,
          }}
        />
      )}
    </section>
  );
}
