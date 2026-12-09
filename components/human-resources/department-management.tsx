"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import JobManagement from "@/components/human-resources/job-management";
import EmployeeManagement from "@/components/human-resources/employee-management";
import type { JobHistoryUiPermissions } from "@/lib/human-resources/job-history-ui";

type DepartmentStatus = "all" | "active" | "inactive";
type DepartmentAction = "edit" | "delete" | "restore";
type Department = {
  deptcode: string;
  deptname: string | null;
  is_deleted?: boolean;
  stamp?: string | null;
  actions: DepartmentAction[];
};
type DepartmentPermissions = {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  showAdminColumns: boolean;
};
type DepartmentStatusCounts = { all: number; active: number; inactive: number };
type DepartmentResponse = {
  departments: Department[];
  status: DepartmentStatus;
  statusCounts: DepartmentStatusCounts;
  permissions: DepartmentPermissions;
};
type DepartmentDialog = { mode: "add" } | { mode: "edit"; deptcode: string };
type DepartmentConfirmation = {
  department: Department;
  action: "delete" | "restore";
};

const EMPTY_FORM = { deptcode: "", deptname: "" };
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

function isDepartmentAction(value: unknown): value is DepartmentAction {
  return value === "edit" || value === "delete" || value === "restore";
}

function isDepartment(
  value: unknown,
  showAdminColumns: boolean,
): value is Department {
  if (
    !isRecord(value) ||
    typeof value.deptcode !== "string" ||
    (value.deptname !== null && typeof value.deptname !== "string") ||
    !Array.isArray(value.actions) ||
    !value.actions.every(isDepartmentAction)
  ) {
    return false;
  }
  return showAdminColumns
    ? typeof value.is_deleted === "boolean" &&
      (typeof value.stamp === "string" || value.stamp === null) &&
      !("status" in value)
    : !("is_deleted" in value) && !("stamp" in value) && !("status" in value);
}

function isDepartmentResponse(value: unknown): value is DepartmentResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.departments) ||
    !isRecord(value.permissions) ||
    !isRecord(value.statusCounts) ||
    (value.status !== "all" &&
      value.status !== "active" &&
      value.status !== "inactive")
  ) {
    return false;
  }
  const permissions = value.permissions;
  const statusCounts = value.statusCounts;
  const showAdminColumns = permissions.showAdminColumns;
  if (
    typeof permissions.canAdd !== "boolean" ||
    typeof permissions.canEdit !== "boolean" ||
    typeof permissions.canDelete !== "boolean" ||
    typeof showAdminColumns !== "boolean" ||
    !Number.isSafeInteger(statusCounts.all) ||
    !Number.isSafeInteger(statusCounts.active) ||
    !Number.isSafeInteger(statusCounts.inactive)
  ) {
    return false;
  }
  return value.departments.every((department) =>
    isDepartment(department, showAdminColumns),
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

function hasAction(department: Department, action: DepartmentAction): boolean {
  return department.actions.includes(action);
}

export default function DepartmentManagement({
  jobHistoryPermissions = NO_JOB_HISTORY_PERMISSIONS,
}: {
  jobHistoryPermissions?: JobHistoryUiPermissions;
} = {}) {
  const [activeTab, setActiveTab] = useState<"Employees" | "Jobs" | "Departments">("Departments");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<DepartmentStatus | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [permissions, setPermissions] = useState<DepartmentPermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<DepartmentStatusCounts | null>(null);
  const [dialog, setDialog] = useState<DepartmentDialog | null>(null);
  const [confirmation, setConfirmation] = useState<DepartmentConfirmation | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyDepartment, setBusyDepartment] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const savingRef = useRef(false);
  const modalRef = useRef<HTMLElement | null>(null);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");
  const hasFilters = Boolean(search) || status !== null;

  useEffect(() => {
    const controller = new AbortController();

    async function loadDepartments() {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams({ search });
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/departments?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load departments. Please try again.",
          );
        }
        if (!isDepartmentResponse(payload)) {
          throw new Error("The department list response was invalid.");
        }
        setDepartments(payload.departments);
        setPermissions(payload.permissions);
        setStatusCounts(payload.statusCounts);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load departments. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadDepartments();
    return () => controller.abort();
  }, [refreshKey, search, status]);

  useEffect(() => {
    if (!dialog && !confirmation) return;
    const modal = modalRef.current;
    if (!modal) return;
    const activeModal = modal;
    const HTMLElementConstructor = document.defaultView?.HTMLElement;
    const previouslyFocused = HTMLElementConstructor &&
      document.activeElement instanceof HTMLElementConstructor
      ? document.activeElement
      : null;
    const getFocusableElements = () => Array.from(
      activeModal.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    );
    getFocusableElements()[0]?.focus();

    function keepFocusInModal(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const focusableElements = getFocusableElements();
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      if (!first || !last) {
        event.preventDefault();
        activeModal.focus();
      } else if (event.shiftKey && (
        document.activeElement === first ||
        !activeModal.contains(document.activeElement)
      )) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (
        document.activeElement === last ||
        !activeModal.contains(document.activeElement)
      )) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", keepFocusInModal);
    return () => {
      document.removeEventListener("keydown", keepFocusInModal);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [dialog, confirmation]);

  function openAddDialog() {
    if (!permissions?.canAdd) return;
    setForm(EMPTY_FORM);
    setActionError(null);
    setDialog({ mode: "add" });
  }

  function openEditDialog(department: Department) {
    if (!hasAction(department, "edit")) return;
    setForm({
      deptcode: department.deptcode,
      deptname: department.deptname ?? "",
    });
    setActionError(null);
    setDialog({ mode: "edit", deptcode: department.deptcode });
  }

  async function submitDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || savingRef.current) return;
    if (
      (dialog.mode === "add" && !permissions?.canAdd) ||
      (dialog.mode === "edit" && !permissions?.canEdit)
    ) {
      return;
    }

    const deptcode = dialog.mode === "edit" ? dialog.deptcode : form.deptcode.trim();
    const deptname = form.deptname.trim();
    if (!deptcode || Array.from(deptcode).length > 3) {
      setActionError("Department Code is required and must be at most 3 characters.");
      return;
    }
    if (!deptname || Array.from(deptname).length > 20) {
      setActionError("Department Name is required and must be at most 20 characters.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/departments", {
        method: dialog.mode === "add" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          dialog.mode === "add"
            ? { deptcode, deptname }
            : { action: "edit", deptcode, deptname },
        ),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not save department. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The department save response was invalid.");
      }

      setDialog(null);
      setActionSuccess(dialog.mode === "add"
        ? "Department added successfully."
        : "Department updated successfully.");
      setRefreshKey((current) => current + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save department. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function openStateConfirmation(
    department: Department,
    action: "delete" | "restore",
  ) {
    if (!hasAction(department, action)) return;
    setActionError(null);
    setConfirmation({ department, action });
  }

  async function changeDepartmentState(
    department: Department,
    action: "delete" | "restore",
  ) {
    if (busyDepartment || !hasAction(department, action)) return;
    setConfirmation(null);
    setBusyDepartment(department.deptcode);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/departments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, deptcode: department.deptcode }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? `Could not ${action} department. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error(`The department ${action} response was invalid.`);
      }
      setActionSuccess(action === "delete"
        ? "Department deactivated successfully."
        : "Department restored successfully.");
      setRefreshKey((current) => current + 1);
    } catch (stateError) {
      setActionError(
        stateError instanceof Error
          ? stateError.message
          : `Could not ${action} department. Please try again.`,
      );
    } finally {
      setBusyDepartment(null);
    }
  }

  function clearFilters() {
    setSearch("");
    setStatus(null);
  }

  return (
    <section aria-label="Human Resources" className="department-management">
      <nav
        className="hr-section-tabs department-hr-tabs"
        aria-label="Human Resources sections"
        role="tablist"
      >
        {(["Employees", "Jobs", "Departments"] as const).map((tab) => (
          <button
            key={tab}
            aria-selected={activeTab === tab}
            className={`hr-section-tab${activeTab === tab ? " is-active" : ""}`}
            onClick={() => setActiveTab(tab)}
            role="tab"
            type="button"
          >
            {tab}
          </button>
        ))}
      </nav>

      {activeTab === "Jobs" ? (
        <JobManagement />
      ) : activeTab === "Employees" ? (
        <EmployeeManagement jobHistoryPermissions={jobHistoryPermissions} />
      ) : (
        <section
          aria-label="Department list"
          aria-busy={isLoading}
          className="table-card customer-list-card department-list-card"
          role="tabpanel"
        >
          <div className="customer-list-heading-row department-list-heading-row">
            <h2 className="customer-section-title department-section-title">Departments</h2>
            <div className={`customer-heading-controls department-heading-controls${showAdminColumns ? " customer-heading-controls--admin" : ""}`}>
              {statusCounts && (
                <div
                  aria-label="Department status"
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
                      <span className="customer-status-count">
                        ({statusCounts[value]})
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <label className="um-search customer-search-field department-search-field">
                <span className="um-visually-hidden">
                  Search departments by code or name
                </span>
                <input
                  className="table-search"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by code or name..."
                  type="search"
                  value={search}
                />
              </label>
              {permissions?.canAdd && (
                <button
                  className="button button-primary customer-add-button department-add-button"
                  onClick={openAddDialog}
                  type="button"
                >
                  + Add Department
                </button>
              )}
            </div>
          </div>

          {actionError && !dialog && !confirmation && (
            <p className="um-error" role="alert">{actionError}</p>
          )}
          {actionSuccess && <p role="status">{actionSuccess}</p>}
          {isLoading ? (
            <p role="status">Loading departments...</p>
          ) : error ? (
            <p className="um-error" role="alert">{error}</p>
          ) : departments.length === 0 ? (
            hasFilters ? (
              <div className="table-wrap customer-empty-state-wrap">
                <div className="customer-empty-state" role="status">
                  <h3>No matching records found</h3>
                  <p>No departments match your current search or filters.</p>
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
                {`No ${selectedStatus === "all" ? "departments" : `${selectedStatus} departments`} found.`}
              </p>
            )
          ) : (
            <div className="table-wrap department-table-wrap">
              <table className={`user-management-table department-table ${showAdminColumns ? "department-admin-table" : "department-user-table"}`}>
                <thead>
                  <tr>
                    <th scope="col">Department Code</th>
                    <th scope="col">Department Name</th>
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
                  {departments.map((department) => {
                    const inactive = department.is_deleted === true ||
                      hasAction(department, "restore");
                    return (
                      <tr
                        key={department.deptcode}
                        className={inactive ? "customer-row--inactive" : undefined}
                      >
                        <td data-label="Department Code">
                          <span className="department-card-label">Department Code</span>
                          <span className="department-cell-value record-identifier">{department.deptcode}</span>
                        </td>
                        <td data-label="Department Name">
                          <span className="department-card-label">Department Name</span>
                          <span className="department-cell-value">{department.deptname ?? ""}</span>
                        </td>
                        {showAdminColumns && (
                          <>
                            <td data-label="Status">
                              <span className="department-card-label">Status</span>
                              <span className={`customer-status-badge${inactive ? " is-inactive" : ""}`}>
                                {inactive ? "Inactive" : "Active"}
                              </span>
                            </td>
                            <td data-label="Stamp">
                              <span className="department-card-label">Stamp</span>
                              <span className="department-cell-value department-stamp">{department.stamp ?? ""}</span>
                            </td>
                          </>
                        )}
                        <td data-label="Actions">
                          <span className="department-card-label">Actions</span>
                          <div className="customer-row-actions department-row-actions">
                            {hasAction(department, "edit") && (
                              <button
                                className="customer-action-button"
                                disabled={busyDepartment === department.deptcode}
                                onClick={() => openEditDialog(department)}
                                type="button"
                              >
                                Edit
                              </button>
                            )}
                            {hasAction(department, "delete") && (
                              <button
                                className="customer-action-button"
                                disabled={busyDepartment === department.deptcode}
                                onClick={() => openStateConfirmation(department, "delete")}
                                type="button"
                              >
                                {busyDepartment === department.deptcode ? "Saving..." : "Delete"}
                              </button>
                            )}
                            {hasAction(department, "restore") && (
                              <button
                                className="customer-action-button"
                                disabled={busyDepartment === department.deptcode}
                                onClick={() => openStateConfirmation(department, "restore")}
                                type="button"
                              >
                                {busyDepartment === department.deptcode ? "Saving..." : "Restore"}
                              </button>
                            )}
                            {department.actions.length === 0 && <span>—</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {dialog && (
        <div className="customer-modal-layer department-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="department-dialog-title"
            aria-modal="true"
            className="customer-dialog department-dialog"
            ref={modalRef}
            role="dialog"
            tabIndex={-1}
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="department-dialog-title">
                  {dialog.mode === "add" ? "Add Department" : "Edit Department"}
                </h2>
                <p className="customer-dialog-subtitle">
                  Department code and name
                </p>
              </div>
              <button
                aria-label="Close department form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={() => setDialog(null)}
                type="button"
              >
                ×
              </button>
            </div>
            <form onSubmit={(event) => void submitDepartment(event)}>
              <label className="customer-form-field">
                <span>Department Code</span>
                <input
                  autoComplete="off"
                  disabled={dialog.mode === "edit"}
                  maxLength={3}
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    deptcode: event.target.value,
                  }))}
                  placeholder="e.g. ACT"
                  required
                  value={form.deptcode}
                />
              </label>
              <label className="customer-form-field">
                <span>Department Name</span>
                <input
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    deptname: event.target.value,
                  }))}
                  maxLength={20}
                  placeholder="Enter department name"
                  required
                  value={form.deptname}
                />
              </label>
              {actionError && <p className="um-error" role="alert">{actionError}</p>}
              <div className="customer-dialog-actions department-dialog-actions">
                <button
                  className="button button-primary"
                  disabled={isSaving}
                  type="submit"
                >
                  {isSaving
                    ? "Saving..."
                    : dialog.mode === "add"
                      ? "Save Department"
                      : "Update Department"}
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
            aria-describedby="department-confirmation-message"
            aria-labelledby="department-confirmation-title"
            aria-modal="true"
            className="customer-dialog customer-confirmation-dialog department-dialog department-confirmation-dialog"
            ref={modalRef}
            role="dialog"
            tabIndex={-1}
          >
            <div className="customer-dialog-header customer-confirmation-header">
              <span
                aria-hidden="true"
                className={`customer-confirmation-icon${confirmation.action === "delete" ? " is-danger" : ""}`}
              >
                {confirmation.action === "delete" ? (
                  <svg
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <path d="M3 6h18" />
                    <path d="M8 6V4h8v2" />
                    <path d="m19 6-1 14H6L5 6" />
                    <path d="M10 11v5M14 11v5" />
                  </svg>
                ) : (
                  <svg
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                )}
              </span>
              <h2 id="department-confirmation-title">
                {confirmation.action === "delete" ? "Confirm Delete" : "Confirm Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message" id="department-confirmation-message">
              {confirmation.action === "delete"
                ? "Are you sure you want to delete this department? It will be marked inactive."
                : "Are you sure you want to restore this department?"}
            </p>
            {actionError && <p className="um-error" role="alert">{actionError}</p>}
            <div className="customer-dialog-actions department-dialog-actions">
              <button
                className="customer-dialog-cancel"
                disabled={busyDepartment !== null}
                onClick={() => setConfirmation(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className={`customer-confirm-button${confirmation.action === "delete" ? " is-danger" : ""}`}
                disabled={busyDepartment !== null}
                onClick={() => void changeDepartmentState(
                  confirmation.department,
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
    </section>
  );
}
