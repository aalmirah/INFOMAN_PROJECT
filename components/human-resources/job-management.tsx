"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type JobStatus = "all" | "active" | "inactive";
type JobAction = "edit" | "delete" | "restore";
type Job = {
  jobcode: string;
  jobdesc: string | null;
  is_deleted?: boolean;
  stamp?: string | null;
  actions: JobAction[];
};
type JobPermissions = {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  showAdminColumns: boolean;
};
type JobStatusCounts = { all: number; active: number; inactive: number };
type JobResponse = {
  jobs: Job[];
  status: JobStatus;
  statusCounts: JobStatusCounts | null;
  permissions: JobPermissions;
};
type JobDialog = { mode: "add" } | { mode: "edit"; jobcode: string };
type JobConfirmation = { job: Job; action: "delete" | "restore" };

const EMPTY_FORM = { jobcode: "", jobdesc: "" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJobAction(value: unknown): value is JobAction {
  return value === "edit" || value === "delete" || value === "restore";
}

function isJob(value: unknown, showAdminColumns: boolean): value is Job {
  if (
    !isRecord(value) ||
    typeof value.jobcode !== "string" ||
    (value.jobdesc !== null && typeof value.jobdesc !== "string") ||
    !Array.isArray(value.actions) ||
    !value.actions.every(isJobAction)
  ) {
    return false;
  }
  return showAdminColumns
    ? typeof value.is_deleted === "boolean" &&
      (typeof value.stamp === "string" || value.stamp === null) &&
      !("status" in value)
    : !("is_deleted" in value) && !("stamp" in value) && !("status" in value);
}

function isJobResponse(value: unknown): value is JobResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.jobs) ||
    !isRecord(value.permissions) ||
    (value.status !== "all" &&
      value.status !== "active" &&
      value.status !== "inactive")
  ) {
    return false;
  }
  const permissions = value.permissions;
  const showAdminColumns = permissions.showAdminColumns;
  if (
    typeof permissions.canAdd !== "boolean" ||
    typeof permissions.canEdit !== "boolean" ||
    typeof permissions.canDelete !== "boolean" ||
    typeof showAdminColumns !== "boolean"
  ) {
    return false;
  }

  const validCounts = isRecord(value.statusCounts) &&
    Number.isSafeInteger(value.statusCounts.all) &&
    Number.isSafeInteger(value.statusCounts.active) &&
    Number.isSafeInteger(value.statusCounts.inactive);
  return (showAdminColumns
    ? validCounts
    : value.statusCounts === null && value.status === "active") &&
    value.jobs.every((job) => isJob(job, showAdminColumns));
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

function hasAction(job: Job, action: JobAction): boolean {
  return job.actions.includes(action);
}

export default function JobManagement() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [permissions, setPermissions] = useState<JobPermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<JobStatusCounts | null>(null);
  const [dialog, setDialog] = useState<JobDialog | null>(null);
  const [confirmation, setConfirmation] = useState<JobConfirmation | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyJob, setBusyJob] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const savingRef = useRef(false);
  const modalRef = useRef<HTMLElement | null>(null);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");
  const hasFilters = Boolean(search) || status !== null;

  useEffect(() => {
    const controller = new AbortController();

    async function loadJobs() {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams({ search });
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/jobs?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load jobs. Please try again.",
          );
        }
        if (!isJobResponse(payload)) {
          throw new Error("The job list response was invalid.");
        }
        setJobs(payload.jobs);
        setPermissions(payload.permissions);
        setStatusCounts(payload.statusCounts);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load jobs. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadJobs();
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

  function openEditDialog(job: Job) {
    if (!hasAction(job, "edit")) return;
    setForm({ jobcode: job.jobcode, jobdesc: job.jobdesc ?? "" });
    setActionError(null);
    setDialog({ mode: "edit", jobcode: job.jobcode });
  }

  async function submitJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || savingRef.current) return;
    if (
      (dialog.mode === "add" && !permissions?.canAdd) ||
      (dialog.mode === "edit" && !permissions?.canEdit)
    ) {
      return;
    }

    const jobcode = dialog.mode === "edit" ? dialog.jobcode : form.jobcode.trim();
    const jobdesc = form.jobdesc.trim();
    if (!jobcode || Array.from(jobcode).length > 4) {
      setActionError("Job Code is required and must be at most 4 characters.");
      return;
    }
    if (!jobdesc || Array.from(jobdesc).length > 20) {
      setActionError("Job Description is required and must be at most 20 characters.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/jobs", {
        method: dialog.mode === "add" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          dialog.mode === "add"
            ? { jobcode, jobdesc }
            : { action: "edit", jobcode, jobdesc },
        ),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not save job. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The job save response was invalid.");
      }

      setDialog(null);
      setActionSuccess(dialog.mode === "add"
        ? "Job added successfully."
        : "Job updated successfully.");
      setRefreshKey((current) => current + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save job. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function openStateConfirmation(job: Job, action: "delete" | "restore") {
    if (!hasAction(job, action)) return;
    setActionError(null);
    setConfirmation({ job, action });
  }

  async function changeJobState(job: Job, action: "delete" | "restore") {
    if (busyJob || !hasAction(job, action)) return;
    setConfirmation(null);
    setBusyJob(job.jobcode);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/jobs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, jobcode: job.jobcode }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? `Could not ${action} job. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error(`The job ${action} response was invalid.`);
      }
      setActionSuccess(action === "delete"
        ? "Job deleted successfully."
        : "Job restored successfully.");
      setRefreshKey((current) => current + 1);
    } catch (stateError) {
      setActionError(
        stateError instanceof Error
          ? stateError.message
          : `Could not ${action} job. Please try again.`,
      );
    } finally {
      setBusyJob(null);
    }
  }

  function clearFilters() {
    setSearch("");
    setStatus(null);
  }

  return (
    <section
      aria-label="Job list"
      aria-busy={isLoading}
      className="table-card customer-list-card department-list-card job-list-card"
      role="tabpanel"
    >
      <div className="customer-list-heading-row department-list-heading-row">
        <h2 className="customer-section-title department-section-title">Jobs</h2>
        <div className={`customer-heading-controls department-heading-controls${showAdminColumns ? " customer-heading-controls--admin" : ""}`}>
          {statusCounts && (
            <div
              aria-label="Job status"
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
              Search jobs by code or description
            </span>
            <input
              className="table-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by code or description..."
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
              + Add Job
            </button>
          )}
        </div>
      </div>

      {actionError && !dialog && !confirmation && (
        <p className="um-error" role="alert">{actionError}</p>
      )}
      {actionSuccess && <p role="status">{actionSuccess}</p>}
      {isLoading ? (
        <p role="status">Loading jobs...</p>
      ) : error ? (
        <p className="um-error" role="alert">{error}</p>
      ) : jobs.length === 0 ? (
        hasFilters ? (
          <div className="table-wrap customer-empty-state-wrap">
            <div className="customer-empty-state" role="status">
              <h3>No matching records found</h3>
              <p>No jobs match your current search or filters.</p>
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
            {`No ${selectedStatus === "all" ? "jobs" : `${selectedStatus} jobs`} found.`}
          </p>
        )
      ) : (
        <div className="table-wrap department-table-wrap">
          <table className={`user-management-table department-table ${showAdminColumns ? "department-admin-table" : "department-user-table"}`}>
            <thead>
              <tr>
                <th scope="col">Job Code</th>
                <th scope="col">Job Description</th>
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
              {jobs.map((job) => {
                const inactive = job.is_deleted === true ||
                  hasAction(job, "restore");
                return (
                  <tr
                    key={job.jobcode}
                    className={inactive ? "customer-row--inactive" : undefined}
                  >
                    <td data-label="Job Code">
                      <span className="department-card-label">Job Code</span>
                      <span className="department-cell-value record-identifier">{job.jobcode}</span>
                    </td>
                    <td data-label="Job Description">
                      <span className="department-card-label">Job Description</span>
                      <span className="department-cell-value">{job.jobdesc ?? ""}</span>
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
                          <span className="department-cell-value department-stamp">{job.stamp ?? ""}</span>
                        </td>
                      </>
                    )}
                    <td data-label="Actions">
                      <span className="department-card-label">Actions</span>
                      <div className="customer-row-actions department-row-actions">
                        {hasAction(job, "edit") && (
                          <button
                            className="customer-action-button"
                            disabled={busyJob === job.jobcode}
                            onClick={() => openEditDialog(job)}
                            type="button"
                          >
                            Edit
                          </button>
                        )}
                        {hasAction(job, "delete") && (
                          <button
                            className="customer-action-button"
                            disabled={busyJob === job.jobcode}
                            onClick={() => openStateConfirmation(job, "delete")}
                            type="button"
                          >
                            {busyJob === job.jobcode ? "Saving..." : "Delete"}
                          </button>
                        )}
                        {hasAction(job, "restore") && (
                          <button
                            className="customer-action-button"
                            disabled={busyJob === job.jobcode}
                            onClick={() => openStateConfirmation(job, "restore")}
                            type="button"
                          >
                            {busyJob === job.jobcode ? "Saving..." : "Restore"}
                          </button>
                        )}
                        {job.actions.length === 0 && <span>—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <div className="customer-modal-layer department-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="job-dialog-title"
            aria-modal="true"
            className="customer-dialog department-dialog"
            ref={modalRef}
            role="dialog"
            tabIndex={-1}
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="job-dialog-title">
                  {dialog.mode === "add" ? "Add Job" : "Edit Job"}
                </h2>
                <p className="customer-dialog-subtitle">
                  Job code and description
                </p>
              </div>
              <button
                aria-label="Close job form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={() => setDialog(null)}
                type="button"
              >
                ×
              </button>
            </div>
            <form onSubmit={(event) => void submitJob(event)}>
              <label className="customer-form-field">
                <span>Job Code</span>
                <input
                  autoComplete="off"
                  disabled={dialog.mode === "edit"}
                  maxLength={4}
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    jobcode: event.target.value,
                  }))}
                  placeholder="e.g. J001"
                  required
                  value={form.jobcode}
                />
              </label>
              <label className="customer-form-field">
                <span>Job Description</span>
                <input
                  onChange={(event) => setForm((current) => ({
                    ...current,
                    jobdesc: event.target.value,
                  }))}
                  maxLength={20}
                  placeholder="Enter job description"
                  required
                  value={form.jobdesc}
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
                      ? "Save Job"
                      : "Update Job"}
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
            aria-describedby="job-confirmation-message"
            aria-labelledby="job-confirmation-title"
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
              <h2 id="job-confirmation-title">
                {confirmation.action === "delete"
                  ? "Confirm Delete"
                  : "Confirm Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message department-confirmation-message" id="job-confirmation-message">
              {confirmation.action === "delete"
                ? "Are you sure you want to delete this job? It will be marked inactive."
                : "Are you sure you want to restore this job?"}
            </p>
            {actionError && <p className="um-error" role="alert">{actionError}</p>}
            <div className="customer-dialog-actions department-dialog-actions">
              <button
                className="customer-dialog-cancel"
                disabled={busyJob !== null}
                onClick={() => setConfirmation(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className={`customer-confirm-button${confirmation.action === "delete" ? " is-danger" : ""}`}
                disabled={busyJob !== null}
                onClick={() => void changeJobState(
                  confirmation.job,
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
