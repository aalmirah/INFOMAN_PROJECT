"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { JobHistoryUiPermissions } from "@/lib/human-resources/job-history-ui";

type Employee = {
  empno: string;
  firstname?: string | null;
  lastname?: string | null;
  status?: "Active" | "Inactive";
};

type JobOption = {
  jobcode: string;
  jobdesc: string | null;
};

type DepartmentOption = {
  deptcode: string;
  deptname: string | null;
};

type JobHistoryRecord = {
  empno: string;
  jobcode: string;
  deptcode: string | null;
  effdate: string;
  salary: number | string | null;
  status?: "Active" | "Inactive";
  stamp?: string | null;
};

type HistoryForm = {
  jobcode: string;
  deptcode: string;
  effdate: string;
  salary: string;
};

type FormMode =
  | { action: "add" }
  | { action: "edit"; source: JobHistoryRecord };

type PendingHistoryAction = {
  action: "delete" | "restore";
  record: JobHistoryRecord;
};

const EMPTY_FORM: HistoryForm = {
  jobcode: "",
  deptcode: "",
  effdate: "",
  salary: "",
};
const MAX_SALARY = 99_999_999.99;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getErrorMessage(value: unknown): string | null {
  return isRecord(value) && typeof value.error === "string" ? value.error : null;
}

function isJobOption(value: unknown): value is JobOption {
  return isRecord(value) &&
    typeof value.jobcode === "string" &&
    (value.jobdesc === null || typeof value.jobdesc === "string");
}

function isDepartmentOption(value: unknown): value is DepartmentOption {
  return isRecord(value) &&
    typeof value.deptcode === "string" &&
    (value.deptname === null || typeof value.deptname === "string");
}

async function readJsonResponse(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function getPhilippineCurrentDate(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    throw new Error("Could not determine the Philippine current date.");
  }
  return `${year}-${month}-${day}`;
}

function isValidEffectiveDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysPerMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day >= 1 && day <= daysPerMonth[month - 1];
}

function isValidHistoryRecord(
  value: unknown,
  employeeNo: string,
  showAdminColumns: boolean,
): value is JobHistoryRecord {
  if (
    !isRecord(value) ||
    value.empno !== employeeNo ||
    typeof value.jobcode !== "string" ||
    typeof value.effdate !== "string" ||
    (value.deptcode !== null && typeof value.deptcode !== "string") ||
    (value.salary !== null &&
      typeof value.salary !== "number" &&
      typeof value.salary !== "string")
  ) {
    return false;
  }
  return showAdminColumns
    ? (value.status === "Active" || value.status === "Inactive") &&
      (value.stamp === null || typeof value.stamp === "string")
    : !("status" in value) && !("stamp" in value);
}

function formatSalary(value: JobHistoryRecord["salary"]): string {
  if (value === null || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatJob(jobcode: string, jobs: JobOption[]): string {
  const job = jobs.find((option) => option.jobcode === jobcode);
  return job?.jobdesc ? `${jobcode} — ${job.jobdesc}` : jobcode;
}

function formatDepartment(
  deptcode: string | null,
  departments: DepartmentOption[],
): string {
  if (!deptcode) return "—";
  const department = departments.find((option) => option.deptcode === deptcode);
  return department?.deptname
    ? `${deptcode} — ${department.deptname}`
    : deptcode;
}

function getHistoryFormError(form: HistoryForm): string | null {
  const jobcode = form.jobcode.trim();
  const deptcode = form.deptcode.trim();
  const salaryText = form.salary.trim();
  if (!jobcode || Array.from(jobcode).length > 4 || jobcode.includes("\0")) {
    return "Job Code is required and must be at most 4 characters.";
  }
  if (!deptcode || Array.from(deptcode).length > 3 || deptcode.includes("\0")) {
    return "Department Code is required and must be at most 3 characters.";
  }
  if (!isValidEffectiveDate(form.effdate)) {
    return "Enter a valid Effective Date.";
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(salaryText)) {
    return "Salary must be nonnegative and have at most two decimal places.";
  }
  const salary = Number(salaryText);
  if (!Number.isFinite(salary) || salary > MAX_SALARY) {
    return "Salary must be no greater than 99,999,999.99.";
  }
  return null;
}

export default function JobHistoryManagement({
  employee,
  employeeIsActive,
  permissions,
  onClose,
}: {
  employee: Employee;
  employeeIsActive: boolean;
  permissions: JobHistoryUiPermissions;
  onClose: () => void;
}) {
  const [records, setRecords] = useState<JobHistoryRecord[]>([]);
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingReferences, setIsLoadingReferences] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [form, setForm] = useState<HistoryForm>(EMPTY_FORM);
  const [pendingAction, setPendingAction] = useState<PendingHistoryAction | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [referenceRetryKey, setReferenceRetryKey] = useState(0);
  const [status, setStatus] = useState<"active" | "inactive" | "all">("active");
  const modalRef = useRef<HTMLElement | null>(null);
  const formModalRef = useRef<HTMLElement | null>(null);
  const confirmationModalRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);

  const today = getPhilippineCurrentDate();
  const employeeName = [employee.firstname, employee.lastname]
    .filter((name): name is string => Boolean(name?.trim()))
    .join(" ");
  const orderedRecords = useMemo(
    () => [...records].sort((left, right) =>
      right.effdate.localeCompare(left.effdate) ||
      left.jobcode.localeCompare(right.jobcode),
    ),
    [records],
  );
  const statusCounts = {
    all: records.length,
    active: records.filter((record) => record.status === "Active").length,
    inactive: records.filter((record) => record.status === "Inactive").length,
  };
  const visibleRecords = !permissions.showAdminColumns
    ? orderedRecords.filter((record) => record.status !== "Inactive")
    : status === "active"
      ? orderedRecords.filter((record) => record.status === "Active")
      : status === "inactive"
        ? orderedRecords.filter((record) => record.status === "Inactive")
        : orderedRecords;
  const currentAssignment = orderedRecords.find((record) =>
    (!permissions.showAdminColumns || record.status === "Active") &&
    record.effdate <= today,
  ) ?? null;
  const historyColumnCount =
    4 +
    (permissions.showAdminColumns ? 2 : 0) +
    (permissions.canEdit || permissions.canDelete ? 1 : 0);
  const canRestore = permissions.showAdminColumns && permissions.canDelete;

  useEffect(() => {
    const controller = new AbortController();

    async function loadHistory() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const response = await fetch(
          `/api/employees/${encodeURIComponent(employee.empno)}/job-history`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load Job History. Please try again.",
          );
        }
        if (
          !isRecord(payload) ||
          !Array.isArray(payload.jobHistory) ||
          !payload.jobHistory.every((record) =>
            isValidHistoryRecord(
              record,
              employee.empno,
              permissions.showAdminColumns,
            ),
          )
        ) {
          throw new Error("The Job History response was invalid.");
        }
        setRecords(payload.jobHistory);
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoadError(
          error instanceof Error
            ? error.message
            : "Could not load Job History. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadHistory();
    return () => controller.abort();
  }, [employee.empno, permissions.showAdminColumns, refreshKey, retryKey]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadReferenceOptions() {
      setIsLoadingReferences(true);
      setReferenceError(null);
      try {
        const [jobsResponse, departmentsResponse] = await Promise.all([
          fetch("/api/jobs?status=active", {
            cache: "no-store",
            signal: controller.signal,
          }),
          fetch("/api/departments?status=active", {
            cache: "no-store",
            signal: controller.signal,
          }),
        ]);
        const [jobsPayload, departmentsPayload] = await Promise.all([
          readJsonResponse(jobsResponse),
          readJsonResponse(departmentsResponse),
        ]);
        if (!jobsResponse.ok || !departmentsResponse.ok) {
          throw new Error(
            getErrorMessage(!jobsResponse.ok ? jobsPayload : departmentsPayload) ??
              "Could not load active Jobs and Departments.",
          );
        }
        if (
          !isRecord(jobsPayload) ||
          !Array.isArray(jobsPayload.jobs) ||
          !jobsPayload.jobs.every(isJobOption) ||
          !isRecord(departmentsPayload) ||
          !Array.isArray(departmentsPayload.departments) ||
          !departmentsPayload.departments.every(isDepartmentOption)
        ) {
          throw new Error("The active Job or Department response was invalid.");
        }
        setJobs(jobsPayload.jobs);
        setDepartments(departmentsPayload.departments);
      } catch (error) {
        if (controller.signal.aborted) return;
        setReferenceError(
          error instanceof Error
            ? error.message
            : "Could not load active Jobs and Departments.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoadingReferences(false);
      }
    }

    void loadReferenceOptions();
    return () => controller.abort();
  }, [employee.empno, referenceRetryKey]);

  useEffect(() => {
    const modal = pendingAction
      ? confirmationModalRef.current
      : formMode
        ? formModalRef.current
        : modalRef.current;
    if (!modal) return;
    const activeModal: HTMLElement = modal;
    const HTMLElementConstructor = document.defaultView?.HTMLElement;
    const previouslyFocused = HTMLElementConstructor &&
      document.activeElement instanceof HTMLElementConstructor
      ? document.activeElement
      : null;
    const focusableElements = () => Array.from(
      activeModal.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    );
    focusableElements()[0]?.focus();

    function keepFocusInModal(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        if (savingRef.current) return;
        if (pendingAction) setPendingAction(null);
        else if (formMode) setFormMode(null);
        else onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = focusableElements();
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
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
  }, [formMode, onClose, pendingAction]);

  function closeForm() {
    if (savingRef.current) return;
    setFormMode(null);
    setForm(EMPTY_FORM);
    setActionError(null);
  }

  function getReferenceOptionsError(): string | null {
    if (isLoadingReferences) return "Job and Department choices are still loading.";
    if (referenceError) return referenceError;
    if (jobs.length === 0 || departments.length === 0) {
      return "There are no active Jobs or Departments available.";
    }
    return null;
  }

  function openAddForm() {
    if (!permissions.canAdd || !employeeIsActive || savingRef.current) return;
    const optionsError = getReferenceOptionsError();
    if (optionsError) {
      if (!isLoadingReferences && !referenceError) setActionError(optionsError);
      return;
    }
    setForm(EMPTY_FORM);
    setActionError(null);
    setActionSuccess(null);
    setFormMode({ action: "add" });
  }

  function openEditForm(record: JobHistoryRecord) {
    if (
      !permissions.canEdit ||
      (permissions.showAdminColumns && record.status !== "Active") ||
      savingRef.current
    ) {
      return;
    }
    const optionsError = getReferenceOptionsError();
    if (optionsError) {
      if (!isLoadingReferences && !referenceError) setActionError(optionsError);
      return;
    }
    setForm({
      jobcode: record.jobcode,
      deptcode: record.deptcode ?? "",
      effdate: record.effdate,
      salary: record.salary === null ? "" : String(record.salary),
    });
    setActionError(null);
    setActionSuccess(null);
    setFormMode({ action: "edit", source: record });
  }

  async function submitHistory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formMode || savingRef.current) return;
    if (
      (formMode.action === "add" && (!permissions.canAdd || !employeeIsActive)) ||
      (formMode.action === "edit" && !permissions.canEdit)
    ) {
      return;
    }

    const validationError = getHistoryFormError(form);
    if (validationError) {
      setActionError(validationError);
      return;
    }

    const isAdding = formMode.action === "add";
    const endpoint = isAdding
      ? `/api/employees/${encodeURIComponent(employee.empno)}/job-history`
      : `/api/employees/${encodeURIComponent(employee.empno)}/job-history/${encodeURIComponent(formMode.source.jobcode)}/${encodeURIComponent(formMode.source.effdate)}`;
    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch(endpoint, {
        method: isAdding ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobcode: form.jobcode.trim(),
          deptcode: form.deptcode.trim(),
          effdate: form.effdate,
          salary: form.salary.trim(),
        }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not save Job History. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The Job History save response was invalid.");
      }

      setFormMode(null);
      setForm(EMPTY_FORM);
      setActionSuccess(
        isAdding
          ? "Job History record added successfully."
          : "Job History record updated successfully.",
      );
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not save Job History. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function openDeleteConfirmation(record: JobHistoryRecord) {
    if (
      !permissions.canDelete ||
      (permissions.showAdminColumns && record.status !== "Active") ||
      savingRef.current
    ) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setPendingAction({ action: "delete", record });
  }

  function openRestoreConfirmation(record: JobHistoryRecord) {
    if (
      !canRestore ||
      record.status !== "Inactive" ||
      savingRef.current
    ) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setPendingAction({ action: "restore", record });
  }

  async function confirmHistoryAction() {
    const pending = pendingAction;
    if (!pending || savingRef.current) return;
    if (
      pending.action === "delete"
        ? !permissions.canDelete
        : !canRestore
    ) {
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setPendingAction(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const endpoint =
        `/api/employees/${encodeURIComponent(employee.empno)}/job-history/${encodeURIComponent(pending.record.jobcode)}/${encodeURIComponent(pending.record.effdate)}`;
      const response = await fetch(endpoint, pending.action === "restore"
        ? {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "restore" }),
        }
        : { method: "DELETE" });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            `Could not ${pending.action} Job History. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error(`The Job History ${pending.action} response was invalid.`);
      }
      if (pending.action === "restore") setStatus("active");
      setActionSuccess(
        pending.action === "restore"
          ? "Job History record restored successfully."
          : "Job History record deleted successfully.",
      );
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : `Could not ${pending.action} Job History. Please try again.`,
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function closeDialog() {
    if (savingRef.current) return;
    onClose();
  }

  return (
    <div
      className="customer-modal-layer job-history-modal-layer"
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget || savingRef.current) return;
        if (pendingAction) setPendingAction(null);
        else if (formMode) closeForm();
        else closeDialog();
      }}
    >
      <div aria-hidden="true" className="customer-modal-backdrop" />
      <section
        aria-labelledby="job-history-dialog-title"
        aria-modal="true"
        aria-busy={isLoading || isSaving}
        aria-hidden={Boolean(formMode || pendingAction)}
        className="customer-dialog job-history-dialog"
        ref={modalRef}
        role="dialog"
        tabIndex={-1}
      >
        <div className="customer-dialog-header">
          <div>
            <h2 id="job-history-dialog-title">Job History — Employee {employee.empno}</h2>
            <p className="customer-dialog-subtitle">
              {employeeName || "Promotions and transfers by effective date"}
            </p>
          </div>
          <button
            aria-label={`Close Job History for employee ${employee.empno}`}
            className="customer-dialog-close"
            disabled={isSaving}
            onClick={closeDialog}
            type="button"
          >
            ×
          </button>
        </div>

        <div className="job-history-content">
          <div className="job-history-toolbar">
            <div>
              <h3>Job History Records</h3>
              <p>Effective dates are shown newest first.</p>
            </div>
            <div className="job-history-controls">
              {permissions.showAdminColumns && (
                <div
                  aria-label="Job History status"
                  className="customer-status-tabs customer-status-tabs--segmented job-history-status-tabs"
                  role="tablist"
                >
                  {(["active", "inactive", "all"] as const).map((value) => (
                    <button
                      aria-selected={status === value}
                      className={`customer-status-tab${status === value ? " is-active" : ""}`}
                      key={value}
                      onClick={() => setStatus(value)}
                      role="tab"
                      type="button"
                    >
                      {value[0].toUpperCase() + value.slice(1)}
                      <span className="customer-status-count">
                        ({statusCounts[value]})
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {permissions.canAdd && employeeIsActive && (
                <button
                  className="button button-primary customer-add-button job-history-add-button"
                  disabled={isSaving}
                  onClick={openAddForm}
                  type="button"
                >
                  + Add History
                </button>
              )}
            </div>
          </div>

          {actionSuccess && <p className="job-history-success" role="status">{actionSuccess}</p>}
          {actionError && !formMode && !pendingAction && (
            <p className="um-error" role="alert">{actionError}</p>
          )}
          {isLoadingReferences && (
            <p className="job-history-reference-status" role="status">
              Loading active Jobs and Departments...
            </p>
          )}
          {referenceError && (
            <div className="job-history-load-error">
              <p className="um-error" role="alert">{referenceError}</p>
              <button
                className="button button-secondary"
                onClick={() => setReferenceRetryKey((current) => current + 1)}
                type="button"
              >
                Retry Jobs and Departments
              </button>
            </div>
          )}

          {isLoading ? (
            <p role="status">Loading Job History...</p>
          ) : loadError ? (
            <div className="job-history-load-error">
              <p className="um-error" role="alert">{loadError}</p>
              <button
                className="button button-secondary"
                onClick={() => setRetryKey((current) => current + 1)}
                type="button"
              >
                Retry
              </button>
            </div>
          ) : (
            <div className="table-wrap job-history-table-wrap">
              <table className={`user-management-table department-table job-history-table${permissions.showAdminColumns ? " department-admin-table" : " department-user-table"}${visibleRecords.length === 0 ? " job-history-empty-table" : ""}`}>
                <thead>
                  <tr>
                    <th scope="col">Eff Date</th>
                    <th scope="col">Job</th>
                    <th scope="col">Department</th>
                    <th scope="col">Salary</th>
                    {permissions.showAdminColumns && (
                      <>
                        <th scope="col">Status</th>
                        <th scope="col">Stamp</th>
                      </>
                    )}
                    {(permissions.canEdit || permissions.canDelete) && (
                      <th scope="col">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visibleRecords.length === 0 ? (
                    <tr>
                      <td
                        className="job-history-empty-cell"
                        colSpan={historyColumnCount}
                        role="status"
                      >
                        {records.length === 0
                          ? "No job history found."
                          : "No records match this view."}
                      </td>
                    </tr>
                  ) : visibleRecords.map((record) => {
                    const active = !permissions.showAdminColumns ||
                      record.status === "Active";
                    const isCurrent = active &&
                      currentAssignment?.empno === record.empno &&
                      currentAssignment.jobcode === record.jobcode &&
                      currentAssignment.effdate === record.effdate;
                    const isFuture = active && record.effdate > today;
                    return (
                      <tr
                        key={`${record.jobcode}-${record.effdate}`}
                        className={!active ? "customer-row--inactive" : undefined}
                      >
                        <td data-label="Effective Date">
                          <span className="department-card-label">Effective Date</span>
                          <span className="department-cell-value employee-date-value">{record.effdate}</span>
                        </td>
                        <td data-label="Job">
                          <span className="department-card-label">Job</span>
                          <span className="department-cell-value job-history-job-cell">
                            <span className="job-history-job-name">
                              {formatJob(record.jobcode, jobs)}
                            </span>
                            {isCurrent && (
                              <>
                                {" "}
                                <span className="job-history-record-marker">Current</span>
                              </>
                            )}
                            {isFuture && (
                              <>
                                {" "}
                                <span className="job-history-record-marker is-future">Future</span>
                              </>
                            )}
                          </span>
                        </td>
                        <td data-label="Department">
                          <span className="department-card-label">Department</span>
                          <span className="department-cell-value">
                            {formatDepartment(record.deptcode, departments)}
                          </span>
                        </td>
                        <td data-label="Salary">
                          <span className="department-card-label">Salary</span>
                          <span className="department-cell-value">{formatSalary(record.salary)}</span>
                        </td>
                        {permissions.showAdminColumns && (
                          <>
                            <td data-label="Status">
                              <span className="department-card-label">Status</span>
                              <span className={`customer-status-badge${!active ? " is-inactive" : ""}`}>
                                {record.status}
                              </span>
                            </td>
                            <td data-label="Stamp">
                              <span className="department-card-label">Stamp</span>
                              <span className="department-cell-value department-stamp">{record.stamp ?? ""}</span>
                            </td>
                          </>
                        )}
                        {(permissions.canEdit || permissions.canDelete) && (
                          <td data-label="Actions">
                            <span className="department-card-label">Actions</span>
                            <div className="customer-row-actions job-history-row-actions">
                              {active && permissions.canEdit && (
                                <button
                                  aria-label={`Edit Job History ${record.jobcode} effective ${record.effdate}`}
                                  className="customer-action-button"
                                  disabled={isSaving}
                                  onClick={() => openEditForm(record)}
                                  type="button"
                                >
                                  Edit
                                </button>
                              )}
                              {active && permissions.canDelete && (
                                <button
                                  aria-label={`Delete Job History ${record.jobcode} effective ${record.effdate}`}
                                  className="customer-action-button"
                                  disabled={isSaving}
                                  onClick={() => openDeleteConfirmation(record)}
                                  type="button"
                                >
                                  Delete
                                </button>
                              )}
                              {!active && canRestore && (
                                <button
                                  aria-label={`Restore Job History ${record.jobcode} effective ${record.effdate}`}
                                  className="customer-action-button"
                                  disabled={isSaving}
                                  onClick={() => openRestoreConfirmation(record)}
                                  type="button"
                                >
                                  Restore
                                </button>
                              )}
                              {!active && !canRestore && <span>—</span>}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {formMode && (
        <div
          className="customer-modal-layer job-history-editor-layer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingRef.current) closeForm();
          }}
        >
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="job-history-editor-title"
            aria-modal="true"
            aria-busy={isSaving}
            aria-label={`${formMode.action === "add" ? "Add" : "Edit"} Job History form`}
            className="customer-dialog job-history-editor-dialog"
            ref={formModalRef}
            role="dialog"
            tabIndex={-1}
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="job-history-editor-title">
                  {formMode.action === "add" ? "Add Job History" : "Edit Job History"}
                </h2>
                <p className="customer-dialog-subtitle">
                  Assignment details
                </p>
              </div>
              <button
                aria-label="Close Job History form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={closeForm}
                type="button"
              >
                ×
              </button>
            </div>
            <form
              className="job-history-form-grid"
              onSubmit={(event) => void submitHistory(event)}
            >
              <label className="customer-form-field job-history-form-full">
                <span>Employee No.</span>
                <input name="empno" readOnly value={employee.empno} />
              </label>
              <label className="customer-form-field">
                <span>Effective Date</span>
                <input
                  name="effdate"
                  onChange={(event) => setForm((value) => ({
                    ...value,
                    effdate: event.target.value,
                  }))}
                  required
                  type="date"
                  value={form.effdate}
                />
              </label>
              <label className="customer-form-field">
                <span>Salary</span>
                <input
                  inputMode="decimal"
                  max={MAX_SALARY}
                  min="0"
                  name="salary"
                  onChange={(event) => setForm((value) => ({
                    ...value,
                    salary: event.target.value,
                  }))}
                  required
                  step="0.01"
                  type="number"
                  value={form.salary}
                />
              </label>
              <label className="customer-form-field">
                <span>Job</span>
                <select
                  name="jobcode"
                  onChange={(event) => setForm((value) => ({
                    ...value,
                    jobcode: event.target.value,
                  }))}
                  required
                  value={form.jobcode}
                >
                  <option value="">Select a Job</option>
                  {jobs.map((job) => (
                    <option key={job.jobcode} value={job.jobcode}>
                      {formatJob(job.jobcode, jobs)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="customer-form-field">
                <span>Department</span>
                <select
                  name="deptcode"
                  onChange={(event) => setForm((value) => ({
                    ...value,
                    deptcode: event.target.value,
                  }))}
                  required
                  value={form.deptcode}
                >
                  <option value="">Select a Department</option>
                  {departments.map((department) => (
                    <option key={department.deptcode} value={department.deptcode}>
                      {formatDepartment(department.deptcode, departments)}
                    </option>
                  ))}
                </select>
              </label>
              {actionError && (
                <p className="um-error job-history-form-full" role="alert">
                  {actionError}
                </p>
              )}
              <div className="customer-dialog-actions department-dialog-actions job-history-form-full job-history-editor-actions">
                <button
                  className="button button-primary"
                  disabled={isSaving}
                  type="submit"
                >
                  {isSaving
                    ? "Saving..."
                    : formMode.action === "add"
                      ? "Save"
                      : "Update"}
                </button>
                <button
                  className="customer-dialog-cancel"
                  disabled={isSaving}
                  onClick={closeForm}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {pendingAction && (
        <div className="customer-modal-layer job-history-confirmation-layer">
          <div
            aria-hidden="true"
            className="customer-modal-backdrop"
            onMouseDown={() => setPendingAction(null)}
          />
          <section
            aria-labelledby="job-history-confirm-title"
            aria-modal="true"
            className="customer-dialog customer-confirmation-dialog department-dialog"
            ref={confirmationModalRef}
            role="alertdialog"
          >
            <div className="customer-dialog-header">
              <h2 id="job-history-confirm-title">
                Confirm {pendingAction.action === "restore" ? "Restore" : "Delete"}
              </h2>
            </div>
            <p className="customer-confirmation-message">
              {pendingAction.action === "restore"
                ? "Restore the Job History record"
                : "Soft-delete the Job History record"}{" "}
              for {employee.empno}, Job Code {pendingAction.record.jobcode}, effective{" "}
              {pendingAction.record.effdate}? The record and its relationships will be retained.
            </p>
            <div className="customer-dialog-actions department-dialog-actions">
              <button
                className="customer-dialog-cancel"
                disabled={isSaving}
                onClick={() => setPendingAction(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className={pendingAction.action === "restore"
                  ? "button button-primary"
                  : "customer-confirm-button is-danger"}
                disabled={isSaving}
                onClick={() => void confirmHistoryAction()}
                type="button"
              >
                {isSaving
                  ? pendingAction.action === "restore"
                    ? "Restoring..."
                    : "Deleting..."
                  : pendingAction.action === "restore"
                    ? "Restore"
                    : "Delete"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
