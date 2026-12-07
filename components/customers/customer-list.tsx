"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type PaymentTerm = "COD" | "30D" | "45D";
type CustomerStatus = "all" | "active" | "inactive";
type Customer = {
  custno: string;
  custname: string | null;
  address: string | null;
  payterm: PaymentTerm | null;
  is_deleted?: boolean;
  stamp?: string | null;
};
type CustomerInput = {
  custno: string;
  custname: string;
  address: string;
  payterm: string;
};
type CustomerPermissions = {
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  showAdminColumns: boolean;
};
type StatusCounts = { all: number; active: number; inactive: number };
type CustomerConfirmation = {
  customer: Customer;
  action: "delete" | "restore";
};
type CustomerResponse = {
  customers: Customer[];
  status: CustomerStatus;
  statusCounts: StatusCounts | null;
  permissions: CustomerPermissions;
};
type CustomerDialog = { mode: "add" } | { mode: "edit"; customer: Customer };

const EMPTY_CUSTOMER: CustomerInput = {
  custno: "",
  custname: "",
  address: "",
  payterm: "",
};

const CUSTOMER_CREATE_EDIT_ENABLED = true;
const CUSTOMER_DELETE_RESTORE_ENABLED = true;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCustomerPermissions(value: unknown): value is CustomerPermissions {
  return isRecord(value) &&
    typeof value.canAdd === "boolean" &&
    typeof value.canEdit === "boolean" &&
    typeof value.canDelete === "boolean" &&
    typeof value.showAdminColumns === "boolean";
}

function isPaymentTerm(value: unknown): value is PaymentTerm {
  return value === "COD" || value === "30D" || value === "45D";
}

function isCustomer(value: unknown, adminColumns: boolean): value is Customer {
  if (!isRecord(value)) return false;
  const validStamp = !("stamp" in value) ||
    typeof value.stamp === "string" ||
    value.stamp === null;
  const validDeletionState = !("is_deleted" in value) ||
    typeof value.is_deleted === "boolean";
  return typeof value.custno === "string" &&
    (typeof value.custname === "string" || value.custname === null) &&
    (typeof value.address === "string" || value.address === null) &&
    (value.payterm === null || isPaymentTerm(value.payterm)) &&
    validStamp &&
    validDeletionState &&
    (adminColumns
      ? "stamp" in value && typeof value.is_deleted === "boolean"
      : !("stamp" in value) && !("is_deleted" in value));
}

function isStatusCounts(value: unknown): value is StatusCounts {
  return isRecord(value) &&
    Number.isSafeInteger(value.all) &&
    Number.isSafeInteger(value.active) &&
    Number.isSafeInteger(value.inactive);
}

function isCustomerResponse(value: unknown): value is CustomerResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.customers) ||
    !isCustomerPermissions(value.permissions) ||
    (value.status !== "all" && value.status !== "active" && value.status !== "inactive")
  ) {
    return false;
  }

  const { customers, permissions } = value;
  const validCounts = permissions.showAdminColumns
    ? isStatusCounts(value.statusCounts)
    : value.statusCounts === null && value.status === "active";
  return validCounts &&
    customers.every((customer) =>
      isCustomer(customer, permissions.showAdminColumns),
    );
}

function getErrorMessage(value: unknown): string | null {
  if (!isRecord(value) || typeof value.error !== "string") return null;
  return value.error;
}

async function readJsonResponse(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export default function CustomerList() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<CustomerStatus | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [permissions, setPermissions] = useState<CustomerPermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<StatusCounts | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [dialog, setDialog] = useState<CustomerDialog | null>(null);
  const [confirmation, setConfirmation] = useState<CustomerConfirmation | null>(null);
  const modalRef = useRef<HTMLElement | null>(null);
  const [form, setForm] = useState<CustomerInput>(EMPTY_CUSTOMER);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [busyCustomer, setBusyCustomer] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");
  const canShowActions = Boolean(permissions?.canEdit || permissions?.canDelete);

  useEffect(() => {
    const controller = new AbortController();

    async function loadCustomers() {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams({ search });
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/customers?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload: unknown = await readJsonResponse(response);

        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load customers. Please try again.",
          );
        }
        if (!isCustomerResponse(payload)) {
          throw new Error("The customer list response was invalid.");
        }
        setCustomers(payload.customers);
        setPermissions(payload.permissions);
        setStatusCounts(payload.statusCounts);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load customers. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadCustomers();
    return () => controller.abort();
  }, [search, status, refreshKey]);

  useEffect(() => {
    if (!dialog && !confirmation) return;
    const modal = modalRef.current;
    if (!modal) return;
    const activeModal: HTMLElement = modal;

    const HTMLElementConstructor = document.defaultView?.HTMLElement;
    const previouslyFocused = HTMLElementConstructor &&
      document.activeElement instanceof HTMLElementConstructor
      ? document.activeElement
      : null;
    const getFocusableElements = () => Array.from(
      activeModal.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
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

  function clearCustomerFilters() {
    setSearch("");
    setStatus(null);
  }

  function openAddDialog() {
    if (!CUSTOMER_CREATE_EDIT_ENABLED || !permissions?.canAdd) return;
    setForm(EMPTY_CUSTOMER);
    setActionError(null);
    setActionSuccess(null);
    setDialog({ mode: "add" });
  }

  function openEditDialog(customer: Customer) {
    if (!CUSTOMER_CREATE_EDIT_ENABLED || !permissions?.canEdit) return;
    setForm({
      custno: customer.custno,
      custname: customer.custname ?? "",
      address: customer.address ?? "",
      payterm: customer.payterm ?? "",
    });
    setActionError(null);
    setActionSuccess(null);
    setDialog({ mode: "edit", customer });
  }

  async function submitCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hasPermission = dialog?.mode === "add"
      ? permissions?.canAdd
      : permissions?.canEdit;
    if (!CUSTOMER_CREATE_EDIT_ENABLED || !dialog || !hasPermission || savingRef.current) return;

    const payterm = form.payterm.trim();
    if (!isPaymentTerm(payterm)) {
      setActionError("Payment Terms must be COD, 30D, or 45D.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/customers", {
        method: dialog.mode === "add" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          dialog.mode === "add"
            ? { ...form, payterm }
            : { action: "edit", ...form, payterm },
        ),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not save customer. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The customer save response was invalid.");
      }

      setDialog(null);
      setActionSuccess(dialog.mode === "add"
        ? "Customer added successfully."
        : "Customer updated successfully.");
      setRefreshKey((current) => current + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save customer. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function canChangeDeletedState(customer: Customer, action: "delete" | "restore") {
    if (
      !CUSTOMER_DELETE_RESTORE_ENABLED ||
      !permissions?.canDelete ||
      (action === "restore" && (!showAdminColumns || customer.is_deleted !== true)) ||
      (action === "delete" && customer.is_deleted === true)
    ) return false;
    return true;
  }

  function openDeletedStateConfirmation(customer: Customer, action: "delete" | "restore") {
    if (!canChangeDeletedState(customer, action)) return;
    setConfirmation({ customer, action });
  }

  async function changeDeletedState(customer: Customer, action: "delete" | "restore") {
    if (!canChangeDeletedState(customer, action)) return;

    setConfirmation(null);
    setBusyCustomer(customer.custno);
    setActionError(null);
    try {
      const response = await fetch("/api/customers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, custno: customer.custno }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? `Could not ${action} customer. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error(`The customer ${action} response was invalid.`);
      }
      setRefreshKey((current) => current + 1);
    } catch (actionErrorValue) {
      setActionError(
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : `Could not ${action} customer. Please try again.`,
      );
    } finally {
      setBusyCustomer(null);
    }
  }

  const customerNoun = selectedStatus === "all" ? "customers" : `${selectedStatus} customers`;
  const hasCustomerFilters = search.length > 0 || status !== null;

  return (
    <section className="table-card customer-list-card" aria-label="Customer list" aria-busy={isLoading}>
      <div className="customer-list-heading-row">
        <h2 className="customer-section-title">Customer Management</h2>
        <div className={`customer-heading-controls${showAdminColumns ? " customer-heading-controls--admin" : ""}`}>
          {showAdminColumns && statusCounts && (
            <div className="customer-status-tabs customer-status-tabs--inline customer-status-tabs--segmented" role="tablist" aria-label="Customer status">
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
          <label className="um-search customer-search-field">
            <span className="um-visually-hidden">Search customers by number, name, or address</span>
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
              className="button button-primary customer-add-button"
              disabled={!CUSTOMER_CREATE_EDIT_ENABLED}
              onClick={openAddDialog}
              type="button"
            >
              + Add Customer
            </button>
          )}
        </div>
      </div>

      {actionError && !dialog && <p className="um-error" role="alert">{actionError}</p>}
      {actionSuccess && !dialog && <p role="status">{actionSuccess}</p>}
      {isLoading ? (
        <p role="status">Loading customers...</p>
      ) : error ? (
        <p className="um-error" role="alert">{error}</p>
      ) : customers.length === 0 ? (
        hasCustomerFilters ? (
          <div className="table-wrap customer-empty-state-wrap">
            <div className="customer-empty-state" role="status">
              <svg
                aria-hidden="true"
                className="customer-empty-state-icon"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle cx="10.8" cy="10.8" r="7.2" stroke="currentColor" strokeWidth="2" />
                <path d="m16.2 16.2 4.3 4.3" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
              </svg>
              <h3>No matching records found</h3>
              <p>No customers match your current search or filters.</p>
              <button
                className="customer-empty-state-clear"
                onClick={clearCustomerFilters}
                type="button"
              >
                Clear filters
              </button>
            </div>
          </div>
        ) : (
          <p role="status">{`No ${customerNoun} found.`}</p>
        )
      ) : (
        <div className="table-wrap">
          <table className={`user-management-table ${showAdminColumns ? "customer-admin-table" : "customer-user-table"}`}>
            <thead>
              <tr>
                <th scope="col">Cust no</th>
                <th scope="col">Customer name</th>
                <th scope="col">Address</th>
                <th scope="col">Pay terms</th>
                {showAdminColumns && (
                  <>
                    <th scope="col">Status</th>
                    <th scope="col">Stamp</th>
                  </>
                )}
                {canShowActions && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {customers.map((customer) => {
                const isDeleted = customer.is_deleted === true;
                return (
                  <tr
                    key={customer.custno}
                    className={isDeleted ? "customer-row--inactive" : undefined}
                  >
                    <td className="record-identifier">{customer.custno}</td>
                    <td>{customer.custname ?? "Not provided"}</td>
                    <td>{customer.address ?? "Not provided"}</td>
                    <td>{customer.payterm ?? "Not provided"}</td>
                    {showAdminColumns && (
                      <>
                        <td>
                          <span className={`customer-status-badge${isDeleted ? " is-inactive" : ""}`}>
                            {isDeleted ? "Inactive" : "Active"}
                          </span>
                        </td>
                        <td>{customer.stamp ?? "Not provided"}</td>
                      </>
                    )}
                    {canShowActions && (
                      <td>
                        <div className="customer-row-actions">
                          {!isDeleted && permissions?.canEdit && (
                            <button
                              className="customer-action-button"
                              disabled={!CUSTOMER_CREATE_EDIT_ENABLED || busyCustomer === customer.custno}
                              onClick={() => openEditDialog(customer)}
                              type="button"
                            >
                              Edit
                            </button>
                          )}
                          {!isDeleted && permissions?.canDelete && (
                            <button
                              className="customer-action-button"
                              disabled={!CUSTOMER_DELETE_RESTORE_ENABLED || busyCustomer === customer.custno}
                              onClick={() => openDeletedStateConfirmation(customer, isDeleted ? "restore" : "delete")}
                              type="button"
                            >
                              {busyCustomer === customer.custno
                                ? "Saving..."
                                : "Delete"}
                            </button>
                          )}
                          {isDeleted && showAdminColumns && permissions?.canDelete && (
                            <button
                              className="customer-action-button"
                              disabled={!CUSTOMER_DELETE_RESTORE_ENABLED || busyCustomer === customer.custno}
                              onClick={() => openDeletedStateConfirmation(customer, "restore")}
                              type="button"
                            >
                              {busyCustomer === customer.custno ? "Saving..." : "Restore"}
                            </button>
                          )}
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

      {dialog && (
        <div className="customer-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="customer-dialog-title"
            aria-modal="true"
            className="customer-dialog"
            ref={modalRef}
            role="dialog"
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="customer-dialog-title">
                  {dialog.mode === "add" ? "Add Customer" : "Edit Customer"}
                </h2>
                <p className="customer-dialog-subtitle">
                  {dialog.mode === "add"
                    ? "Enter new customer details"
                    : "Update customer details"}
                </p>
              </div>
              <button
                aria-label="Close customer form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={() => setDialog(null)}
                type="button"
              >
                ×
              </button>
            </div>
            <form onSubmit={(event) => void submitCustomer(event)}>
              <label className="customer-form-field">
                <span>Customer No.</span>
                <input
                  autoComplete="off"
                  disabled={dialog.mode === "edit"}
                  maxLength={5}
                  onChange={(event) => setForm((current) => ({ ...current, custno: event.target.value }))}
                  placeholder="e.g. C0001"
                  required
                  value={form.custno}
                />
              </label>
              <label className="customer-form-field">
                <span>Customer Name</span>
                <input
                  onChange={(event) => setForm((current) => ({ ...current, custname: event.target.value }))}
                  placeholder="Company or person name"
                  required
                  value={form.custname}
                />
              </label>
              <label className="customer-form-field">
                <span>Address</span>
                <input
                  maxLength={50}
                  onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))}
                  placeholder="Full address"
                  required
                  value={form.address}
                />
              </label>
              <label className="customer-form-field">
                <span>Payment Terms</span>
                <input
                  maxLength={3}
                  onChange={(event) => setForm((current) => ({ ...current, payterm: event.target.value }))}
                  placeholder="e.g. COD, 30D, 45D"
                  required
                  type="text"
                  value={form.payterm}
                />
              </label>
              {actionError && <p className="um-error" role="alert">{actionError}</p>}
              <div className="customer-dialog-actions">
                <button
                  className="button button-primary"
                  disabled={!CUSTOMER_CREATE_EDIT_ENABLED || isSaving}
                  type="submit"
                >
                  {isSaving
                    ? "Saving..."
                    : dialog.mode === "add"
                      ? "Save Customer"
                      : "Update Customer"}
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
        <div className="customer-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-describedby="customer-confirmation-message"
            aria-labelledby="customer-confirmation-title"
            aria-modal="true"
            className="customer-dialog customer-confirmation-dialog"
            ref={modalRef}
            role="dialog"
          >
            <div className="customer-dialog-header customer-confirmation-header">
              <span
                aria-hidden="true"
                className={`customer-confirmation-icon${confirmation.action === "delete" ? " is-danger" : ""}`}
              >
                {confirmation.action === "delete" ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
                    <path d="M3 6h18" />
                    <path d="M8 6V4h8v2" />
                    <path d="m19 6-1 14H6L5 6" />
                    <path d="M10 11v5M14 11v5" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                )}
              </span>
              <h2 id="customer-confirmation-title">
                {confirmation.action === "delete" ? "Confirm Delete" : "Confirm Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message" id="customer-confirmation-message">
              {confirmation.action === "delete"
                ? "Are you sure you want to delete this customer?"
                : "Are you sure you want to restore this customer?"}
            </p>
            <div className="customer-dialog-actions">
              <button
                className="customer-dialog-cancel"
                onClick={() => setConfirmation(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className={`customer-confirm-button${confirmation.action === "delete" ? " is-danger" : ""}`}
                onClick={() => void changeDeletedState(confirmation.customer, confirmation.action)}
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
