"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type SalesStatus = "all" | "active" | "inactive";
type Sale = {
  transNo: string;
  salesDate: string;
  customerName: string;
  employeeName: string;
  total: number | null;
  totalUnavailable: boolean;
  is_deleted?: boolean;
  stamp?: string | null;
};
type SalesPermissions = {
  showAdminColumns: boolean;
  canAdd: boolean;
};
type StatusCounts = { all: number; active: number; inactive: number };
type SalesResponse = {
  sales: Sale[];
  status: SalesStatus;
  statusCounts: StatusCounts | null;
  permissions: SalesPermissions;
};
type CustomerOption = { custNo: string; customerName: string };
type EmployeeOption = { empNo: string; employeeName: string };
type SalesOptionsResponse = {
  customers: CustomerOption[];
  employees: EmployeeOption[];
};
type SaleForm = {
  transNo: string;
  salesDate: string;
  custNo: string;
  empNo: string;
};

const EMPTY_FORM: SaleForm = {
  transNo: "",
  salesDate: "",
  custNo: "",
  empNo: "",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSalesPermissions(value: unknown): value is SalesPermissions {
  return isRecord(value) &&
    typeof value.showAdminColumns === "boolean" &&
    typeof value.canAdd === "boolean";
}

function isStatusCounts(value: unknown): value is StatusCounts {
  return isRecord(value) &&
    Number.isSafeInteger(value.all) &&
    Number.isSafeInteger(value.active) &&
    Number.isSafeInteger(value.inactive);
}

function isSale(value: unknown, adminColumns: boolean): value is Sale {
  if (!isRecord(value)) return false;
  return typeof value.transNo === "string" &&
    typeof value.salesDate === "string" &&
    typeof value.customerName === "string" &&
    typeof value.employeeName === "string" &&
    typeof value.totalUnavailable === "boolean" &&
    (value.total === null
      ? value.totalUnavailable
      : typeof value.total === "number" &&
        Number.isFinite(value.total) &&
        !value.totalUnavailable) &&
    (adminColumns
      ? typeof value.is_deleted === "boolean" &&
        (typeof value.stamp === "string" || value.stamp === null)
      : !("is_deleted" in value) && !("stamp" in value));
}

function isSalesResponse(value: unknown): value is SalesResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.sales) ||
    !isSalesPermissions(value.permissions) ||
    (value.status !== "all" && value.status !== "active" && value.status !== "inactive")
  ) {
    return false;
  }
  const adminColumns = value.permissions.showAdminColumns;
  return (adminColumns
    ? isStatusCounts(value.statusCounts)
    : value.statusCounts === null && value.status === "active") &&
    value.sales.every((sale) => isSale(sale, adminColumns));
}

function isSalesOptionsResponse(value: unknown): value is SalesOptionsResponse {
  return isRecord(value) &&
    Array.isArray(value.customers) &&
    value.customers.every((customer) =>
      isRecord(customer) &&
      typeof customer.custNo === "string" &&
      typeof customer.customerName === "string",
    ) &&
    Array.isArray(value.employees) &&
    value.employees.every((employee) =>
      isRecord(employee) &&
      typeof employee.empNo === "string" &&
      typeof employee.employeeName === "string",
    );
}

function isSaleReservationResponse(
  value: unknown,
): value is { transNo: string } {
  return isRecord(value) &&
    typeof value.transNo === "string" &&
    /^TR\d{6}$/.test(value.transNo);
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

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

function formatSalesDate(value: string): string {
  if (!value) return "Not provided";
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export default function SalesList() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<SalesStatus | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [permissions, setPermissions] = useState<SalesPermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<StatusCounts | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [options, setOptions] = useState<SalesOptionsResponse | null>(null);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [form, setForm] = useState<SaleForm>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const modalRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);
  const optionsRequestIdRef = useRef(0);
  const reservationRef = useRef<string | null>(null);
  const reservationRequestRef = useRef<Promise<string | null> | null>(null);
  const reservationReleaseRef = useRef<Promise<void>>(Promise.resolve());

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");
  const hasFilters = search.length > 0 || status !== null;
  const sortedSales = [...sales].sort((first, second) =>
    first.transNo.localeCompare(second.transNo),
  );

  useEffect(() => {
    const controller = new AbortController();

    async function loadSales() {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams({ search });
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/sales?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load sales. Please try again.",
          );
        }
        if (!isSalesResponse(payload)) {
          throw new Error("The sales list response was invalid.");
        }
        setSales(payload.sales);
        setPermissions(payload.permissions);
        setStatusCounts(payload.statusCounts);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load sales. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadSales();
    return () => controller.abort();
  }, [refreshVersion, search, status]);

  useEffect(() => {
    if (!dialogOpen) return;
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
  }, [dialogOpen]);

  async function releaseSaleReservation(transNo: string) {
    try {
      const response = await fetch("/api/sales/options", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transNo }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok || !isRecord(payload) || payload.success !== true) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not release the transaction number.",
        );
      }
    } catch (releaseError) {
      setActionError(
        releaseError instanceof Error
          ? releaseError.message
          : "Could not release the transaction number.",
      );
    }
  }

  function closeDialog(releaseReservation = true) {
    optionsRequestIdRef.current += 1;
    const transNo = reservationRef.current;
    reservationRef.current = null;
    if (releaseReservation && transNo) {
      reservationReleaseRef.current = reservationReleaseRef.current.then(() =>
        releaseSaleReservation(transNo),
      );
    }
    setOptions(null);
    setForm(EMPTY_FORM);
    setDialogOpen(false);
    setIsLoadingOptions(false);
  }

  async function openNewSale() {
    if (!permissions?.canAdd) return;
    const requestId = optionsRequestIdRef.current + 1;
    optionsRequestIdRef.current = requestId;
    setOptions(null);
    setForm(EMPTY_FORM);
    setActionError(null);
    setActionSuccess(null);
    setIsLoadingOptions(true);
    setDialogOpen(true);

    try {
      const response = await fetch("/api/sales/options", {
        cache: "no-store",
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            "Could not load sale form options. Please try again.",
        );
      }
      if (!isSalesOptionsResponse(payload)) {
        throw new Error("The sale form options response was invalid.");
      }
      if (requestId !== optionsRequestIdRef.current) {
        return;
      }
      setOptions(payload);
    } catch (loadError) {
      if (requestId !== optionsRequestIdRef.current) return;
      setActionError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load sale form options. Please try again.",
      );
    } finally {
      if (requestId === optionsRequestIdRef.current) setIsLoadingOptions(false);
    }
  }

  async function ensureSaleReservation(requestId: number) {
    try {
      while (requestId === optionsRequestIdRef.current) {
        if (reservationRef.current) {
          setForm((current) => ({
            ...current,
            transNo: reservationRef.current ?? current.transNo,
          }));
          return;
        }

        if (reservationRequestRef.current) {
          await reservationRequestRef.current;
          continue;
        }

        const request = (async (): Promise<string | null> => {
          await reservationReleaseRef.current;
          if (requestId !== optionsRequestIdRef.current) return null;

          const response = await fetch("/api/sales/options", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
          });
          const payload = await readJsonResponse(response);
          if (!response.ok) {
            throw new Error(
              getErrorMessage(payload) ?? "Could not reserve a transaction number.",
            );
          }
          if (!isSaleReservationResponse(payload)) {
            throw new Error("The transaction number reservation response was invalid.");
          }

          if (requestId !== optionsRequestIdRef.current) {
            await releaseSaleReservation(payload.transNo);
            return null;
          }
          reservationRef.current = payload.transNo;
          return payload.transNo;
        })();
        reservationRequestRef.current = request;
        try {
          const transNo = await request;
          if (transNo) {
            setForm((current) => ({ ...current, transNo }));
          }
        } finally {
          if (reservationRequestRef.current === request) {
            reservationRequestRef.current = null;
          }
        }
        return;
      }
    } catch (reservationError) {
      if (requestId !== optionsRequestIdRef.current) return;
      setActionError(
        reservationError instanceof Error
          ? reservationError.message
          : "Could not reserve a transaction number.",
      );
    }
  }

  function updateHeaderField(
    field: "salesDate" | "custNo" | "empNo",
    value: string,
  ) {
    setForm((current) => ({ ...current, [field]: value }));
    if (value) {
      setActionError(null);
      void ensureSaleReservation(optionsRequestIdRef.current);
    }
  }

  async function submitSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options || !permissions?.canAdd || savingRef.current) return;

    const salesDate = form.salesDate.trim();
    const custNo = form.custNo.trim();
    const empNo = form.empNo.trim();
    if (
      !/^TR\d{6}$/.test(form.transNo) ||
      !isValidISODate(salesDate) ||
      !custNo ||
      !empNo
    ) {
      setActionError("Transaction No., Sales Date, Customer, and Employee are required.");
      return;
    }
    if (!options.customers.some((customer) => customer.custNo === custNo)) {
      setActionError("Choose an active customer.");
      return;
    }
    if (!options.employees.some((employee) => employee.empNo === empNo)) {
      setActionError("Choose an active employee.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transNo: form.transNo, salesDate, custNo, empNo }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not add sale. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true ||
        payload.transNo !== form.transNo) {
        throw new Error("The sale creation response was invalid.");
      }
      reservationRef.current = null;
      closeDialog(false);
      setActionSuccess(`Sale ${form.transNo} created successfully.`);
      setRefreshVersion((version) => version + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not add sale. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function clearFilters() {
    setSearch("");
    setStatus(null);
  }

  return (
    <section className="table-card sales-list-card" aria-label="Sales list" aria-busy={isLoading}>
      <div className="customer-list-heading-row">
        <h2 className="customer-section-title">Sales Management</h2>
        <div className={`customer-heading-controls${showAdminColumns ? " customer-heading-controls--admin" : ""}`}>
          {showAdminColumns && statusCounts && (
            <div className="customer-status-tabs customer-status-tabs--inline customer-status-tabs--segmented" role="tablist" aria-label="Sales status">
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
            <span className="um-visually-hidden">
              Search sales by transaction number, customer, or employee
            </span>
            <input
              className="table-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search sales..."
              type="search"
              value={search}
            />
          </label>
          {permissions?.canAdd && (
            <button
              className="button button-primary customer-add-button"
              onClick={() => void openNewSale()}
              type="button"
            >
              + New Sale
            </button>
          )}
        </div>
      </div>

      {actionError && !dialogOpen && <p className="um-error" role="alert">{actionError}</p>}
      {actionSuccess && !dialogOpen && <p role="status">{actionSuccess}</p>}
      {isLoading ? (
        <p role="status">Loading sales...</p>
      ) : error ? (
        <p className="um-error" role="alert">{error}</p>
      ) : sales.length === 0 ? (
        hasFilters ? (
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
              <p>No sales match your current search or filters.</p>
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
          <p role="status">{`No ${selectedStatus === "all" ? "sales" : `${selectedStatus} sales`} found.`}</p>
        )
      ) : (
        <div className="table-wrap">
          <table className={`user-management-table ${showAdminColumns ? "customer-admin-table" : "customer-user-table"}`}>
            <thead>
              <tr>
                <th scope="col">Trans No</th>
                <th scope="col">Sales Date</th>
                <th scope="col">Customer</th>
                <th scope="col">Employee</th>
                <th scope="col">Total</th>
                {showAdminColumns && (
                  <>
                    <th scope="col">Status</th>
                    <th scope="col">Stamp</th>
                    <th scope="col">Actions</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {sortedSales.map((sale) => (
                <tr
                  key={sale.transNo}
                  className={sale.is_deleted ? "customer-row--inactive" : undefined}
                >
                  <td className="record-identifier">{sale.transNo}</td>
                  <td>{formatSalesDate(sale.salesDate)}</td>
                  <td>{sale.customerName || "Not provided"}</td>
                  <td>{sale.employeeName || "Not provided"}</td>
                  <td>
                    {sale.totalUnavailable
                      ? "Unavailable (missing quantity or historical price)"
                      : sale.total === null
                        ? "Unavailable"
                        : formatCurrency(sale.total)}
                  </td>
                  {showAdminColumns && (
                    <>
                      <td>
                        <span className={`customer-status-badge${sale.is_deleted ? " is-inactive" : ""}`}>
                          {sale.is_deleted ? "Inactive" : "Active"}
                        </span>
                      </td>
                      <td>{sale.stamp ?? "Not provided"}</td>
                      <td />
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dialogOpen && (
        <div className="customer-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="sale-dialog-title"
            aria-modal="true"
            className="customer-dialog"
            ref={modalRef}
            role="dialog"
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="sale-dialog-title">New Sale</h2>
                <p className="customer-dialog-subtitle">Enter the sale header details.</p>
              </div>
              <button
                aria-label="Close sale form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={() => closeDialog()}
                type="button"
              >
                ×
              </button>
            </div>
            <form onSubmit={(event) => void submitSale(event)}>
              <label className="customer-form-field">
                <span>Transaction No.</span>
                <input
                  name="transNo"
                  placeholder="Auto Generated"
                  readOnly
                  required
                  value={form.transNo}
                />
              </label>
              <label className="customer-form-field">
                <span>Sales Date</span>
                <input
                  name="salesDate"
                  onChange={(event) => updateHeaderField("salesDate", event.target.value)}
                  required
                  type="date"
                  value={form.salesDate}
                />
              </label>
              <label className="customer-form-field">
                <span>Customer</span>
                <select
                  name="custNo"
                  onChange={(event) => updateHeaderField("custNo", event.target.value)}
                  required
                  value={form.custNo}
                >
                  <option value="">Select a customer</option>
                  {options?.customers.map((customer) => (
                    <option key={customer.custNo} value={customer.custNo}>
                      {customer.custNo} — {customer.customerName || "Not provided"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="customer-form-field">
                <span>Employee / Salesperson</span>
                <select
                  name="empNo"
                  onChange={(event) => updateHeaderField("empNo", event.target.value)}
                  required
                  value={form.empNo}
                >
                  <option value="">Select an employee</option>
                  {options?.employees.map((employee) => (
                    <option key={employee.empNo} value={employee.empNo}>
                      {employee.employeeName || employee.empNo}
                    </option>
                  ))}
                </select>
              </label>
              {isLoadingOptions && <p role="status">Loading customers and employees...</p>}
              {actionError && <p className="um-error" role="alert">{actionError}</p>}
              <div className="customer-dialog-actions">
                <button
                  className="button button-primary"
                  disabled={isSaving || isLoadingOptions || !options}
                  type="submit"
                >
                  {isSaving ? "Saving..." : "Save Sale"}
                </button>
                <button
                  className="customer-dialog-cancel"
                  disabled={isSaving}
                  onClick={() => closeDialog()}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}
