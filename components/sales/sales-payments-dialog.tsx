"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

type PaymentStatus = "all" | "active" | "inactive";
type PaymentRow = {
  orNo: string;
  payDate: string | null;
  amount: string | null;
  status?: "Active" | "Inactive";
  stamp?: string | null;
};
type PaymentPermissions = {
  canMutate: boolean;
  canRestore: boolean;
};
type PaymentsResponse = {
  transNo: string;
  payments: PaymentRow[];
  salesTotal: string | null;
  totalPayments: string | null;
  balance: string | null;
  salesTotalUnavailable: boolean;
  totalPaymentsUnavailable: boolean;
  balanceUnavailable: boolean;
  status: PaymentStatus;
  permissions: PaymentPermissions;
};
type PaymentAction = "delete" | "restore";
type Confirmation = {
  action: PaymentAction;
  payment: PaymentRow;
};
type PaymentForm = {
  orNo: string;
  payDate: string;
  amount: string;
};
type Props = {
  transactionNumber: string;
  customerName: string;
  salesDate: string;
  saleIsInactive: boolean;
  onClose: () => void;
};

const EMPTY_FORM: PaymentForm = {
  orNo: "",
  payDate: "",
  amount: "",
};
const PAYMENT_STATUSES = ["active", "inactive", "all"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value;
}

function isDecimal(value: unknown): value is string | null {
  return value === null ||
    (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value));
}

function isPaymentRow(value: unknown, adminView: boolean): value is PaymentRow {
  if (
    !isRecord(value) ||
    typeof value.orNo !== "string" ||
    (value.payDate !== null &&
      (typeof value.payDate !== "string" || !isValidISODate(value.payDate))) ||
    !isDecimal(value.amount)
  ) {
    return false;
  }
  if (adminView) {
    return (value.status === "Active" || value.status === "Inactive") &&
      (typeof value.stamp === "string" || value.stamp === null);
  }
  return !("status" in value) && !("stamp" in value);
}

function isPaymentsResponse(value: unknown): value is PaymentsResponse {
  if (
    !isRecord(value) ||
    typeof value.transNo !== "string" ||
    !Array.isArray(value.payments) ||
    !isDecimal(value.salesTotal) ||
    !isDecimal(value.totalPayments) ||
    !isDecimal(value.balance) ||
    typeof value.salesTotalUnavailable !== "boolean" ||
    typeof value.totalPaymentsUnavailable !== "boolean" ||
    typeof value.balanceUnavailable !== "boolean" ||
    (value.status !== "all" &&
      value.status !== "active" &&
      value.status !== "inactive")
  ) {
    return false;
  }

  const permissions = value.permissions;
  if (!isRecord(permissions)) return false;
  const canMutate = permissions.canMutate;
  const canRestore = permissions.canRestore;
  if (typeof canMutate !== "boolean" || typeof canRestore !== "boolean") return false;

  const balanceUnavailable =
    value.salesTotalUnavailable || value.totalPaymentsUnavailable;
  return value.salesTotalUnavailable === (value.salesTotal === null) &&
    value.totalPaymentsUnavailable === (value.totalPayments === null) &&
    value.balanceUnavailable === balanceUnavailable &&
    value.balanceUnavailable === (value.balance === null) &&
    value.payments.every((payment) =>
      isPaymentRow(payment, canMutate)
    );
}

function formatCurrency(value: string | null): string {
  if (value === null) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Number(value));
}

function formatDate(value: string): string {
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

function isValidPaymentAmount(value: string): boolean {
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(value);
  if (!match || (!match[2] && !match[3]) || (match[3]?.length ?? 0) > 2) {
    return false;
  }
  const integerDigits = (match[2] || "0").replace(/^0+/, "").length;
  const amount = Number(value);
  return integerDigits <= 8 &&
    Number.isFinite(amount) &&
    Math.abs(amount) <= 99999999.99;
}

export default function SalesPaymentsDialog({
  transactionNumber,
  customerName,
  salesDate,
  saleIsInactive,
  onClose,
}: Props) {
  const [apiData, setApiData] = useState<PaymentsResponse | null>(null);
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState<PaymentForm>(EMPTY_FORM);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const data = apiData;
  const showLoading = isLoading;
  const modalRef = useRef<HTMLElement | null>(null);
  const addModalRef = useRef<HTMLElement | null>(null);
  const confirmationModalRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const addFormWasOpenRef = useRef(false);
  const hasFocusedDialogRef = useRef(false);
  const paymentDialogScrollTopRef = useRef(0);
  const savingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadPayments() {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/sales/${encodeURIComponent(transactionNumber)}/payments`,
          { cache: "no-store", signal: controller.signal },
        );
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load Payments. Please try again.",
          );
        }
        if (
          !isPaymentsResponse(payload) ||
          payload.transNo !== transactionNumber ||
          payload.status !== (payload.permissions.canMutate ? "all" : "active")
        ) {
          throw new Error("The Payments response was invalid.");
        }
        setApiData(payload);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load Payments. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadPayments();
    return () => controller.abort();
  }, [refreshVersion, transactionNumber]);

  useEffect(() => {
    if (showAddForm) {
      addFormWasOpenRef.current = true;
      addModalRef.current
        ?.querySelector<HTMLInputElement>('input[name="orNo"]')
        ?.focus();
    } else if (addFormWasOpenRef.current && !isSaving) {
      addFormWasOpenRef.current = false;
      if (modalRef.current) {
        modalRef.current.scrollTop = paymentDialogScrollTopRef.current;
      }
      addButtonRef.current?.focus({ preventScroll: true });
    }
  }, [isSaving, showAddForm]);

  useEffect(() => {
    const HTMLElementConstructor = document.defaultView?.HTMLElement;
    const previouslyFocused = HTMLElementConstructor &&
      document.activeElement instanceof HTMLElementConstructor
      ? document.activeElement
      : null;
    return () => {
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, []);

  useEffect(() => {
    const modal = showAddForm ? addModalRef.current : modalRef.current;
    if (!modal) return;
    const activeModal: HTMLElement = modal;
    const getFocusableElements = () => Array.from(
      activeModal.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!hasFocusedDialogRef.current) {
      getFocusableElements()[0]?.focus();
      hasFocusedDialogRef.current = true;
    }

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
    };
  }, [showAddForm]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !confirmation &&
        !isSaving &&
        !savingRef.current
      ) {
        event.preventDefault();
        if (showAddForm) {
          setShowAddForm(false);
          setForm(EMPTY_FORM);
          setActionError(null);
        } else {
          onClose();
        }
      }
    }

    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [confirmation, isSaving, onClose, showAddForm]);

  useEffect(() => {
    if (!confirmation) return;
    const modal = confirmationModalRef.current;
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

    function keepFocusInConfirmation(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSaving && !savingRef.current) {
        event.preventDefault();
        setConfirmation(null);
        return;
      }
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

    document.addEventListener("keydown", keepFocusInConfirmation);
    return () => {
      document.removeEventListener("keydown", keepFocusInConfirmation);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [confirmation, isSaving]);

  function closeAddForm() {
    setShowAddForm(false);
    setForm(EMPTY_FORM);
    setActionError(null);
  }

  function openConfirmation(action: PaymentAction, payment: PaymentRow) {
    if (!data || isSaving || !data.permissions.canMutate) return;
    if (action === "delete" && payment.status !== "Active") return;
    if (
      action === "restore" &&
      (!data.permissions.canRestore ||
        saleIsInactive ||
        payment.status !== "Inactive")
    ) {
      return;
    }
    setActionError(null);
    setSuccess(null);
    setConfirmation({ action, payment });
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data?.permissions.canMutate || saleIsInactive || savingRef.current) return;

    const orNo = form.orNo.trim();
    const payDate = form.payDate.trim();
    const amount = form.amount.trim();
    if (Array.from(orNo).length !== 8) {
      setActionError("OR No. must contain exactly 8 characters.");
      return;
    }
    if (!isValidISODate(payDate)) {
      setActionError("Enter a valid Payment Date.");
      return;
    }
    if (!isValidPaymentAmount(amount)) {
      setActionError("Amount must fit numeric(10,2).");
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setSuccess(null);
    try {
      const response = await fetch(
        `/api/sales/${encodeURIComponent(transactionNumber)}/payments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orNo, payDate, amount }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not save the Payment. Please try again.",
        );
      }
      if (
        !isRecord(payload) ||
        payload.success !== true ||
        payload.action !== "add" ||
        payload.orNo !== orNo
      ) {
        throw new Error("The Payment save response was invalid.");
      }
      closeAddForm();
      setSuccess(`Payment ${orNo} added successfully.`);
      setStatus("active");
      setRefreshVersion((version) => version + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save the Payment. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  async function changePaymentStatus(action: PaymentAction, payment: PaymentRow) {
    if (!data?.permissions.canMutate || savingRef.current) return;
    if (action === "delete" && payment.status !== "Active") return;
    if (
      action === "restore" &&
      (!data.permissions.canRestore ||
        saleIsInactive ||
        payment.status !== "Inactive")
    ) {
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    setConfirmation(null);
    setActionError(null);
    setSuccess(null);
    try {
      const response = await fetch(
        `/api/sales/${encodeURIComponent(transactionNumber)}/payments`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, orNo: payment.orNo }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            `Could not ${action} the Payment. Please try again.`,
        );
      }
      if (
        !isRecord(payload) ||
        payload.success !== true ||
        payload.action !== action ||
        payload.orNo !== payment.orNo
      ) {
        throw new Error("The Payment status response was invalid.");
      }
      setSuccess(
        action === "delete"
          ? `Payment ${payment.orNo} deleted successfully.`
          : `Payment ${payment.orNo} restored successfully.`,
      );
      setRefreshVersion((version) => version + 1);
    } catch (mutationError) {
      setActionError(
        mutationError instanceof Error
          ? mutationError.message
          : `Could not ${action} the Payment. Please try again.`,
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  const adminView = data?.permissions.canMutate === true;
  const selectedStatus = status ?? data?.status ?? "active";
  const canAddPayment = adminView && !saleIsInactive;
  const paymentStatusCounts = adminView && data
    ? data.payments.reduce(
      (counts, payment) => {
        counts.all += 1;
        if (payment.status === "Active") counts.active += 1;
        else counts.inactive += 1;
        return counts;
      },
      { all: 0, active: 0, inactive: 0 },
    )
    : null;
  const visiblePayments = data
    ? adminView && selectedStatus !== "all"
      ? data.payments.filter((payment) =>
        selectedStatus === "active"
          ? payment.status === "Active"
          : payment.status === "Inactive"
      )
      : data.payments
    : [];

  return (
    <>
      {showAddForm ? (
        <div className="customer-modal-layer sales-payment-entry-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="sales-payment-entry-heading"
            aria-modal="true"
            aria-busy={isSaving}
            className="customer-dialog price-history-dialog sales-payment-entry-dialog"
            ref={addModalRef}
            role="dialog"
            tabIndex={-1}
          >
            <header className="sales-payment-entry-header">
              <div>
                <h2 id="sales-payment-entry-heading">Add Payment</h2>
                <p className="customer-dialog-subtitle">
                  Transaction No. {transactionNumber}
                </p>
              </div>
              <button
                aria-label="Close Add Payment"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={closeAddForm}
                type="button"
              >
                ×
              </button>
            </header>
            <div className="sales-payment-entry-content">
              {actionError && (
                <p className="um-error sales-payments-message" role="alert">
                  {actionError}
                </p>
              )}
              <form
                className="price-history-editor sales-payments-form"
                onSubmit={(event) => void submitPayment(event)}
              >
                <label className="customer-form-field">
                  <span>Official Receipt Number (OR No.)</span>
                  <input
                    autoComplete="off"
                    maxLength={8}
                    name="orNo"
                    onChange={(event) =>
                      setForm((current) => ({ ...current, orNo: event.target.value }))
                    }
                    required
                    value={form.orNo}
                  />
                </label>
                <label className="customer-form-field">
                  <span>Payment Date</span>
                  <input
                    name="payDate"
                    onChange={(event) =>
                      setForm((current) => ({ ...current, payDate: event.target.value }))
                    }
                    required
                    type="date"
                    value={form.payDate}
                  />
                </label>
                <label className="customer-form-field">
                  <span>Amount</span>
                  <input
                    inputMode="decimal"
                    max="99999999.99"
                    name="amount"
                    onChange={(event) =>
                      setForm((current) => ({ ...current, amount: event.target.value }))
                    }
                    required
                    step="0.01"
                    type="number"
                    value={form.amount}
                  />
                </label>
                <div className="customer-dialog-actions sales-payments-form-actions">
                  <button
                    className="customer-dialog-cancel"
                    disabled={isSaving}
                    onClick={closeAddForm}
                    type="button"
                  >
                    Cancel
                  </button>
                  <button
                    className="button button-primary"
                    disabled={isSaving}
                    type="submit"
                  >
                    {isSaving ? "Saving..." : "Save Payment"}
                  </button>
                </div>
              </form>
            </div>
          </section>
        </div>
      ) : (
      <div className="customer-modal-layer">
        <div aria-hidden="true" className="customer-modal-backdrop" />
        <section
          aria-labelledby="sales-payments-title"
          aria-modal="true"
          aria-busy={showLoading}
          className="customer-dialog price-history-dialog sales-payments-dialog"
          ref={modalRef}
          role="dialog"
          tabIndex={-1}
        >
          <header className="sales-payments-header">
            <h2
              className="sales-payments-dialog-title"
              id="sales-payments-title"
            >
              Payment
            </h2>
            <button
              aria-label="Close Payments"
              className="customer-dialog-close"
              disabled={isSaving}
              onClick={onClose}
              type="button"
            >
              ×
            </button>
          </header>

          <div className="sales-payments-content">
            {data && !showLoading && !error && data.permissions.canMutate && (
              <div className="sales-payments-toolbar sales-payments-toolbar-summary">
                <div
                  aria-label="Filter Payments"
                  className="customer-status-tabs customer-status-tabs--inline customer-status-tabs--segmented"
                  role="tablist"
                >
                  {PAYMENT_STATUSES.map((value) => (
                    <button
                      aria-selected={selectedStatus === value}
                      className={`customer-status-tab${selectedStatus === value ? " is-active" : ""}`}
                      disabled={isSaving}
                      key={value}
                      onClick={() => {
                        setActionError(null);
                        setStatus(value);
                      }}
                      role="tab"
                      type="button"
                    >
                      {value[0].toUpperCase() + value.slice(1)}{" "}
                      <span className="customer-status-count">
                        ({paymentStatusCounts?.[value] ?? 0})
                      </span>
                    </button>
                  ))}
                </div>
                {canAddPayment && (
                  <button
                    className="button button-primary customer-add-button price-history-add-button"
                    disabled={isSaving}
                    onClick={() => {
                      setActionError(null);
                      setSuccess(null);
                      setForm(EMPTY_FORM);
                      paymentDialogScrollTopRef.current =
                        modalRef.current?.scrollTop ?? 0;
                      setShowAddForm(true);
                    }}
                    ref={addButtonRef}
                    type="button"
                  >
                    + Add Payment
                  </button>
                )}
              </div>
            )}

            <section
              aria-labelledby="sales-payments-transaction-heading"
              className="sales-payments-transaction"
            >
              <h3
                className="sales-payments-section-title"
                id="sales-payments-transaction-heading"
              >
                Transaction Information
              </h3>
              <dl className="sales-payments-transaction-grid">
                <div>
                  <dt>Transaction No.</dt>
                  <dd>{transactionNumber}</dd>
                </div>
                <div>
                  <dt>Customer Name</dt>
                  <dd>{customerName || "Not provided"}</dd>
                </div>
                <div>
                  <dt>Sales Date</dt>
                  <dd>{formatDate(salesDate)}</dd>
                </div>
              </dl>
            </section>

            {success && (
              <p className="sales-payments-message" role="status">
                {success}
              </p>
            )}
            {error && (
              <p className="um-error sales-payments-message" role="alert">
                {error}
              </p>
            )}
            {actionError && (
              <p className="um-error sales-payments-message" role="alert">
                {actionError}
              </p>
            )}

            {data?.permissions.canMutate && saleIsInactive && (
              <p className="sales-payments-inactive-notice" role="status">
                This Sales transaction is inactive. Payments can be viewed, but new
                payments and restores are not available.
              </p>
            )}

            {showLoading && (
              <p className="sales-payments-message" role="status">
                Loading Payments...
              </p>
            )}
            {data && !showLoading && !error && (
              <>
                <section
                  aria-label="Sales and Payment totals"
                  className="sales-payments-summary"
                >
                  <div className="sales-payments-summary-card">
                    <p className="sales-payments-summary-label">Sales Total</p>
                    <p className="price-history-total sales-payments-summary-value">
                      {data.salesTotalUnavailable
                        ? "Unavailable (missing historical price)"
                        : formatCurrency(data.salesTotal)}
                    </p>
                  </div>
                  <div className="sales-payments-summary-card">
                    <p className="sales-payments-summary-label">Total Payments</p>
                    <p className="price-history-total sales-payments-summary-value">
                      {data.totalPaymentsUnavailable
                        ? "Unavailable (active Payment amount missing)"
                        : formatCurrency(data.totalPayments)}
                    </p>
                  </div>
                  <div className="sales-payments-summary-card sales-payments-summary-card-balance">
                    <p className="sales-payments-summary-label">Remaining Balance</p>
                    <p className="price-history-total sales-payments-summary-value">
                      {data.balanceUnavailable
                        ? "Unavailable"
                        : formatCurrency(data.balance)}
                    </p>
                  </div>
                </section>

                <section
                  aria-labelledby="sales-payments-records-heading"
                  className="sales-payments-records"
                >
                  <h3
                    className="sales-payments-section-title sales-payments-records-title"
                    id="sales-payments-records-heading"
                  >
                    Payment Records
                  </h3>

                  {visiblePayments.length === 0 ? (
                    <p className="sales-payments-empty" role="status">
                      No Payment records found.
                    </p>
                  ) : (
                    <div className="table-wrap price-history-table-wrap sales-payments-table-wrap">
                      <table
                        className={`user-management-table price-history-table sales-payments-table ${
                          adminView ? "customer-admin-table" : "customer-user-table"
                        }`}
                      >
                        <thead>
                          <tr>
                            <th scope="col">OR No.</th>
                            <th scope="col">Payment Date</th>
                            <th scope="col">Amount</th>
                            {adminView && (
                              <>
                                <th scope="col">Status</th>
                                <th scope="col">Stamp</th>
                                <th scope="col">Actions</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {visiblePayments.map((payment) => (
                            <tr
                              className={payment.status === "Inactive"
                                ? "customer-row--inactive"
                                : undefined}
                              key={payment.orNo}
                            >
                              <td className="record-identifier" data-label="OR No.">
                                {payment.orNo}
                              </td>
                              <td data-label="Payment Date">
                                {payment.payDate ? formatDate(payment.payDate) : "Not provided"}
                              </td>
                              <td data-label="Amount">
                                {payment.amount === null
                                  ? "Unavailable"
                                  : formatCurrency(payment.amount)}
                              </td>
                              {adminView && (
                                <>
                                  <td data-label="Status">
                                    <span
                                      className={`customer-status-badge${
                                        payment.status === "Inactive" ? " is-inactive" : ""
                                      }`}
                                    >
                                      {payment.status}
                                    </span>
                                  </td>
                                  <td data-label="Stamp">
                                    <span className="sales-stamp">
                                      {payment.stamp ?? "Not provided"}
                                    </span>
                                  </td>
                                  <td data-label="Actions">
                                    <div className="customer-row-actions">
                                      {payment.status === "Active" && (
                                        <button
                                          aria-label={`Delete Payment ${payment.orNo}`}
                                          className="customer-action-button"
                                          disabled={isSaving}
                                          onClick={() =>
                                            openConfirmation("delete", payment)
                                          }
                                          type="button"
                                        >
                                          Delete
                                        </button>
                                      )}
                                      {payment.status === "Inactive" &&
                                        data.permissions.canRestore &&
                                        !saleIsInactive && (
                                          <button
                                            aria-label={`Restore Payment ${payment.orNo}`}
                                            className="customer-action-button"
                                            disabled={isSaving}
                                            onClick={() =>
                                              openConfirmation("restore", payment)
                                            }
                                            type="button"
                                          >
                                            Restore
                                          </button>
                                        )}
                                    </div>
                                  </td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </section>
      </div>
      )}

      {!showAddForm && confirmation && (
        <div className="customer-modal-layer sales-details-confirmation-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-describedby="payment-confirmation-message"
            aria-labelledby="payment-confirmation-title"
            aria-modal="true"
            className="customer-dialog customer-confirmation-dialog sales-details-confirmation-dialog"
            ref={confirmationModalRef}
            role="dialog"
            tabIndex={-1}
          >
            <div className="customer-dialog-header customer-confirmation-header">
              <span
                aria-hidden="true"
                className={`customer-confirmation-icon${
                  confirmation.action === "delete" ? " is-danger" : ""
                }`}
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
              <h2 id="payment-confirmation-title">
                Confirm {confirmation.action === "delete" ? "Delete" : "Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message" id="payment-confirmation-message">
              {confirmation.action === "delete"
                ? `Are you sure you want to delete Payment ${confirmation.payment.orNo}? It will be marked inactive.`
                : `Are you sure you want to restore Payment ${confirmation.payment.orNo}?`}
            </p>
            <div className="customer-dialog-actions sales-details-confirmation-actions">
              <button
                className="customer-dialog-cancel"
                disabled={isSaving}
                onClick={() => setConfirmation(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className={`customer-confirm-button${
                  confirmation.action === "delete" ? " is-danger" : ""
                }`}
                disabled={isSaving}
                onClick={() =>
                  void changePaymentStatus(
                    confirmation.action,
                    confirmation.payment,
                  )
                }
                type="button"
              >
                {confirmation.action === "delete" ? "Delete" : "Restore"}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
