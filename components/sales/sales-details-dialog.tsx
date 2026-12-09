"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

type DetailStatus = "all" | "active" | "inactive";
type Detail = {
  prodCode: string;
  productDescription: string;
  quantity: string;
  unitPrice: string | null;
  lineTotal: string | null;
  is_deleted?: boolean;
  stamp?: string | null;
};
type ProductOption = {
  prodCode: string;
  description: string;
  unit: string | null;
  unitPrice: string | null;
};
type Permissions = {
  showAdminColumns: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canRestore: boolean;
};
type StatusCounts = { all: number; active: number; inactive: number };
type SalesDetailsResponse = {
  sale: {
    transNo: string;
    salesDate: string;
    customerName: string;
    employeeName: string;
  };
  details: Detail[];
  total: string | null;
  totalUnavailable: boolean;
  status: DetailStatus;
  statusCounts: StatusCounts | null;
  permissions: Permissions;
  products: ProductOption[];
};
type Editor = {
  mode: "add" | "edit";
  prodCode: string;
  quantity: string;
};
type StatusConfirmation = {
  action: "delete" | "restore";
  detail: Detail;
};

type Props = {
  transactionNumber: string;
  onClose: () => void;
  onChanged: () => void;
};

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

function isStatusCounts(value: unknown): value is StatusCounts {
  return isRecord(value) &&
    Number.isSafeInteger(value.all) &&
    Number.isSafeInteger(value.active) &&
    Number.isSafeInteger(value.inactive);
}

function isPermissions(value: unknown): value is Permissions {
  return isRecord(value) &&
    typeof value.showAdminColumns === "boolean" &&
    typeof value.canAdd === "boolean" &&
    typeof value.canEdit === "boolean" &&
    typeof value.canDelete === "boolean" &&
    typeof value.canRestore === "boolean";
}

function isDetailsResponse(value: unknown): value is SalesDetailsResponse {
  if (
    !isRecord(value) ||
    !isRecord(value.sale) ||
    typeof value.sale.transNo !== "string" ||
    typeof value.sale.salesDate !== "string" ||
    typeof value.sale.customerName !== "string" ||
    typeof value.sale.employeeName !== "string" ||
    !Array.isArray(value.details) ||
    (value.total !== null && typeof value.total !== "string") ||
    typeof value.totalUnavailable !== "boolean" ||
    (value.status !== "all" && value.status !== "active" && value.status !== "inactive") ||
    !isPermissions(value.permissions) ||
    !Array.isArray(value.products)
  ) {
    return false;
  }
  const adminView = value.permissions.showAdminColumns;
  return (adminView
    ? isStatusCounts(value.statusCounts)
    : value.statusCounts === null && value.status === "active") &&
    value.details.every((detail) =>
      isRecord(detail) &&
      typeof detail.prodCode === "string" &&
      typeof detail.productDescription === "string" &&
      typeof detail.quantity === "string" &&
      (typeof detail.unitPrice === "string" || detail.unitPrice === null) &&
      (typeof detail.lineTotal === "string" || detail.lineTotal === null) &&
      (adminView
        ? typeof detail.is_deleted === "boolean" &&
          (typeof detail.stamp === "string" || detail.stamp === null)
        : !("is_deleted" in detail) && !("stamp" in detail)),
    ) &&
    value.products.every((product) =>
      isRecord(product) &&
      typeof product.prodCode === "string" &&
      typeof product.description === "string" &&
      (typeof product.unit === "string" || product.unit === null) &&
      (typeof product.unitPrice === "string" || product.unitPrice === null),
    );
}

function incrementInteger(value: string): string {
  const digits = value.split("");
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    if (digits[index] !== "9") {
      digits[index] = String(Number(digits[index]) + 1);
      return digits.join("");
    }
    digits[index] = "0";
  }
  return `1${digits.join("")}`;
}

function formatCurrency(value: string): string {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [wholePart, fractionPart = ""] = unsigned.split(".");
  let whole = wholePart.replace(/^0+(?=\d)/, "") || "0";
  let cents = Number(fractionPart.padEnd(3, "0").slice(0, 2));
  if ((fractionPart[2] ?? "0") >= "5") cents += 1;
  if (cents === 100) {
    whole = incrementInteger(whole);
    cents = 0;
  }
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-$" : "$"}${groupedWhole}.${String(cents).padStart(2, "0")}`;
}

function validQuantity(value: string): boolean {
  if (!/^(?:\d{1,8}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value.trim())) {
    return false;
  }
  const quantity = Number(value);
  return Number.isFinite(quantity) && quantity >= 0 && quantity <= 99999999.99;
}

function formatQuantity(value: string): string {
  return value
    .replace(/(\.\d*?[1-9])0+$/, "$1")
    .replace(/\.0+$/, "");
}

function ProductDropdown({
  products,
  value,
  disabled,
  onChange,
}: {
  products: ProductOption[];
  value: string;
  disabled: boolean;
  onChange: (prodCode: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const selectedIndex = products.findIndex((product) => product.prodCode === value);
  const listboxId = "sales-detail-product-listbox";
  const selectedProduct = products[selectedIndex];

  function closeDropdown() {
    setIsOpen(false);
    setActiveIndex(-1);
  }

  function openDropdown(initialIndex = selectedIndex >= 0 ? selectedIndex : 0) {
    setIsOpen(true);
    setActiveIndex(products.length > 0 ? initialIndex : -1);
  }

  function selectProduct(product: ProductOption) {
    onChange(product.prodCode);
    closeDropdown();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      closeDropdown();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (!isOpen) {
        openDropdown();
      } else if (activeIndex >= 0 && products[activeIndex]) {
        selectProduct(products[activeIndex]);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        openDropdown(
          selectedIndex >= 0
            ? selectedIndex
            : event.key === "ArrowDown"
              ? 0
              : products.length - 1,
        );
        return;
      }
      if (products.length === 0) return;
      setActiveIndex((current) => {
        if (current < 0) {
          return event.key === "ArrowDown" ? 0 : products.length - 1;
        }
        return event.key === "ArrowDown"
          ? (current + 1) % products.length
          : (current - 1 + products.length) % products.length;
      });
      return;
    }
    if (isOpen && event.key === "Home") {
      event.preventDefault();
      setActiveIndex(products.length > 0 ? 0 : -1);
    } else if (isOpen && event.key === "End") {
      event.preventDefault();
      setActiveIndex(products.length - 1);
    }
  }

  return (
    <div className="sales-detail-product-dropdown">
      <input
        aria-activedescendant={
          isOpen && activeIndex >= 0
            ? `${listboxId}-option-${activeIndex}`
            : undefined
        }
        aria-controls={listboxId}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-label="Product"
        aria-required="true"
        autoComplete="off"
        className="sales-detail-product-trigger"
        disabled={disabled}
        onBlur={closeDropdown}
        onClick={() => isOpen ? closeDropdown() : openDropdown()}
        onKeyDown={handleKeyDown}
        readOnly
        role="combobox"
        value={selectedProduct
          ? `${selectedProduct.prodCode} — ${selectedProduct.description || "Not provided"}${selectedProduct.unit ? ` (${selectedProduct.unit})` : ""}`
          : ""}
        placeholder="Select a product"
      />
      <svg
        aria-hidden="true"
        className="sales-detail-product-chevron"
        fill="none"
        viewBox="0 0 24 24"
      >
        <path d="m6 9 6 6 6-6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      </svg>
      {isOpen && (
        <div className="sales-detail-product-options" id={listboxId} role="listbox">
          {products.length > 0
            ? products.map((product, index) => (
              <div
                aria-selected={product.prodCode === value}
                className="sales-detail-product-option"
                data-active={index === activeIndex || undefined}
                data-product-code={product.prodCode}
                id={`${listboxId}-option-${index}`}
                key={product.prodCode}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  selectProduct(product);
                }}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                role="option"
              >
                {product.prodCode} — {product.description || "Not provided"}
                {product.unit ? ` (${product.unit})` : ""}
              </div>
            ))
            : <div className="sales-detail-product-empty">No active products available.</div>}
        </div>
      )}
    </div>
  );
}

export default function SalesDetailsDialog({
  transactionNumber,
  onClose,
  onChanged,
}: Props) {
  const [data, setData] = useState<SalesDetailsResponse | null>(null);
  const [status, setStatus] = useState<DetailStatus>("active");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<StatusConfirmation | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const savingRef = useRef(false);
  const confirmationModalRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDetails() {
      setIsLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams({ status });
        const response = await fetch(
          `/api/sales/${encodeURIComponent(transactionNumber)}/details?${query}`,
          { cache: "no-store", signal: controller.signal },
        );
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load Sales Details. Please try again.",
          );
        }
        if (!isDetailsResponse(payload)) {
          throw new Error("The Sales Details response was invalid.");
        }
        if (
          payload.permissions.showAdminColumns &&
          status === "active" &&
          refreshVersion === 0
        ) {
          setStatus("all");
        }
        setData(payload);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load Sales Details. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadDetails();
    return () => controller.abort();
  }, [transactionNumber, status, refreshVersion]);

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
  }, [confirmation]);

  const permissions = data?.permissions;
  const visibleActions = permissions?.showAdminColumns === true ||
    permissions?.canAdd === true ||
    permissions?.canEdit === true ||
    permissions?.canDelete === true;

  function openAddForm() {
    if (!permissions?.canAdd || isSaving) return;
    setEditor({ mode: "add", prodCode: "", quantity: "1" });
    setActionError(null);
    setSuccess(null);
  }

  function openEditForm(detail: Detail) {
    if (!permissions?.canEdit || detail.is_deleted || isSaving) return;
    setEditor({
      mode: "edit",
      prodCode: detail.prodCode,
      quantity: formatQuantity(detail.quantity),
    });
    setActionError(null);
    setSuccess(null);
  }

  async function submitDetail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || savingRef.current) return;
    if (
      (editor.mode === "add" && !permissions?.canAdd) ||
      (editor.mode === "edit" && !permissions?.canEdit)
    ) {
      return;
    }
    if (!editor.prodCode) {
      setActionError("Select a product.");
      return;
    }
    if (!validQuantity(editor.quantity)) {
      setActionError("Quantity must be between 0 and 99999999.99 with at most two decimal places.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setSuccess(null);
    const isAdd = editor.mode === "add";
    try {
      const response = await fetch(
        `/api/sales/${encodeURIComponent(transactionNumber)}/details`,
        {
          method: isAdd ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(isAdd
            ? { prodCode: editor.prodCode, quantity: editor.quantity }
            : {
              action: "edit",
              prodCode: editor.prodCode,
              quantity: editor.quantity,
            }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            `Could not ${isAdd ? "add" : "edit"} detail line. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The Sales Detail save response was invalid.");
      }
      setEditor(null);
      setSuccess(isAdd ? "Detail line added successfully." : "Detail line updated successfully.");
      setRefreshVersion((version) => version + 1);
      onChanged();
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save the detail line. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  async function changeStatus(action: "delete" | "restore", detail: Detail) {
    if (!data || savingRef.current) return;
    if (action === "delete" && (!data.permissions.canDelete || detail.is_deleted)) return;
    if (action === "restore" && (!data.permissions.canRestore || !detail.is_deleted)) return;
    const actionLabel = action === "delete" ? "soft-delete" : "restore";

    setConfirmation(null);
    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setSuccess(null);
    try {
      const response = await fetch(
        `/api/sales/${encodeURIComponent(transactionNumber)}/details`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, prodCode: detail.prodCode }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            `Could not ${actionLabel} detail line. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The Sales Detail action response was invalid.");
      }
      setSuccess(action === "delete"
        ? "Detail line deleted successfully."
        : "Detail line restored successfully.");
      setRefreshVersion((version) => version + 1);
      onChanged();
    } catch (mutationError) {
      setActionError(
        mutationError instanceof Error
          ? mutationError.message
          : `Could not ${actionLabel} the detail line. Please try again.`,
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function openStatusConfirmation(action: "delete" | "restore", detail: Detail) {
    if (!data || isSaving) return;
    if (action === "delete" && (!data.permissions.canDelete || detail.is_deleted)) return;
    if (action === "restore" && (!data.permissions.canRestore || !detail.is_deleted)) return;
    setConfirmation({ action, detail });
  }

  const adminView = permissions?.showAdminColumns === true;
  const details = data?.details ?? [];
  const counts = data?.statusCounts;

  return (
    <>
    <div className="customer-modal-layer">
      <div aria-hidden="true" className="customer-modal-backdrop" />
      <section
        aria-labelledby="sales-details-title"
        aria-modal="true"
        className="customer-dialog price-history-dialog"
        role="dialog"
      >
        <div className="customer-dialog-header">
          <div>
            <h2 id="sales-details-title">Sales Details — {transactionNumber}</h2>
            <p className="customer-dialog-subtitle">
              {data
                ? `${data.sale.salesDate || "Sales date unavailable"} · ${data.sale.customerName} · ${data.sale.employeeName}`
                : "Loading sale information..."}
            </p>
          </div>
          <button
            aria-label="Close Sales Details"
            className="customer-dialog-close"
            disabled={isSaving}
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </div>

        <div className="price-history-content">
          {success && <p role="status">{success}</p>}
          {error && <p className="um-error" role="alert">{error}</p>}
          {actionError && <p className="um-error" role="alert">{actionError}</p>}

          {adminView && counts && (
            <div className="price-history-toolbar">
              <div className="price-history-filters" role="tablist" aria-label="Filter Sales Details">
                {([
                  ["active", `Active (${counts.active})`],
                  ["inactive", `Inactive (${counts.inactive})`],
                  ["all", `All (${counts.all})`],
                ] as const).map(([value, label]) => (
                  <button
                    aria-selected={status === value}
                    className={`price-history-filter${status === value ? " is-active" : ""}`}
                    key={value}
                    onClick={() => setStatus(value)}
                    role="tab"
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
              {!editor && permissions?.canAdd && (
                <button
                  className="button button-primary customer-add-button price-history-add-button"
                  disabled={isSaving}
                  onClick={openAddForm}
                  type="button"
                >
                  + Add Line
                </button>
              )}
            </div>
          )}

          {!adminView && !editor && permissions?.canAdd && (
            <button
              className="button button-primary customer-add-button price-history-add-button"
              disabled={isSaving}
              onClick={openAddForm}
              type="button"
            >
              + Add Line
            </button>
          )}

          {editor && (
            <form className="price-history-editor" onSubmit={(event) => void submitDetail(event)}>
              <label className="customer-form-field">
                <span>Product</span>
                <ProductDropdown
                  disabled={isSaving || editor.mode === "edit"}
                  onChange={(prodCode) =>
                    setEditor((current) => current && ({ ...current, prodCode }))
                  }
                  products={editor.mode === "add"
                    ? data?.products ?? []
                    : [{
                      prodCode: editor.prodCode,
                      description: details.find((detail) => detail.prodCode === editor.prodCode)
                        ?.productDescription ?? "",
                      unit: null,
                      unitPrice: details.find((detail) => detail.prodCode === editor.prodCode)
                        ?.unitPrice ?? null,
                    }]}
                  value={editor.prodCode}
                />
                {editor.mode === "add" && editor.prodCode && (
                  <small>
                    {data?.products.find((product) => product.prodCode === editor.prodCode)
                      ?.unitPrice === null
                      ? "No historical price is available for this sale date."
                      : `Historical unit price: ${formatCurrency(
                        data?.products.find((product) => product.prodCode === editor.prodCode)
                            ?.unitPrice ?? "0",
                      )}`}
                  </small>
                )}
              </label>
              <label className="customer-form-field">
                <span>Quantity</span>
                <input
                  inputMode="decimal"
                  max="99999999.99"
                  min="0"
                  onChange={(event) =>
                    setEditor((current) => current && ({ ...current, quantity: event.target.value }))
                  }
                  required
                  step="0.01"
                  type="number"
                  value={editor.quantity}
                />
              </label>
              <div className="customer-dialog-actions">
                <button className="button button-primary" disabled={isSaving} type="submit">
                  {isSaving
                    ? "Saving..."
                    : editor.mode === "add"
                      ? "Add Line"
                      : "Save Changes"}
                </button>
                <button
                  className="customer-dialog-cancel"
                  disabled={isSaving}
                  onClick={() => setEditor(null)}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {isLoading ? (
            <p role="status">Loading Sales Details...</p>
          ) : error ? null : details.length === 0 ? (
            <p role="status">
              {adminView && status !== "all"
                ? `No ${status} detail lines found.`
                : "No detail lines found."}
            </p>
          ) : (
            <>
              <div className="table-wrap price-history-table-wrap">
                <table className="user-management-table">
                  <thead>
                    <tr>
                      <th scope="col">Product</th>
                      <th scope="col">Quantity</th>
                      <th scope="col">Unit Price</th>
                      <th scope="col">Line Total</th>
                      {adminView && (
                        <>
                          <th scope="col">Status</th>
                          <th scope="col">Stamp</th>
                        </>
                      )}
                      {visibleActions && <th scope="col">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {details.map((detail) => (
                      <tr
                        className={detail.is_deleted ? "customer-row--inactive" : undefined}
                        key={detail.prodCode}
                      >
                        <td>
                          <span className="record-identifier">{detail.prodCode}</span>
                          {detail.productDescription && ` — ${detail.productDescription}`}
                        </td>
                        <td>{formatQuantity(detail.quantity)}</td>
                        <td>
                          {detail.unitPrice === null
                            ? "Unavailable (no historical price)"
                            : formatCurrency(detail.unitPrice)}
                        </td>
                        <td>
                          {detail.lineTotal === null
                            ? "Unavailable"
                            : formatCurrency(detail.lineTotal)}
                        </td>
                        {adminView && (
                          <>
                            <td>
                              <span className={`customer-status-badge${detail.is_deleted ? " is-inactive" : ""}`}>
                                {detail.is_deleted ? "Inactive" : "Active"}
                              </span>
                            </td>
                            <td>{detail.stamp ?? "Not provided"}</td>
                          </>
                        )}
                        {visibleActions && (
                          <td>
                            <div className="customer-row-actions">
                              {!detail.is_deleted && permissions?.canEdit && (
                                <button
                                  aria-label={`Edit ${detail.prodCode}`}
                                  className="customer-action-button"
                                  disabled={isSaving}
                                  onClick={() => openEditForm(detail)}
                                  type="button"
                                >
                                  Edit
                                </button>
                              )}
                              {!detail.is_deleted && permissions?.canDelete && (
                                <button
                                  aria-label={`Delete ${detail.prodCode}`}
                                  className="customer-action-button"
                                  disabled={isSaving}
                                  onClick={() => openStatusConfirmation("delete", detail)}
                                  type="button"
                                >
                                  Delete
                                </button>
                              )}
                              {detail.is_deleted && permissions?.canRestore && (
                                <button
                                  aria-label={`Restore ${detail.prodCode}`}
                                  className="customer-action-button"
                                  disabled={isSaving}
                                  onClick={() => openStatusConfirmation("restore", detail)}
                                  type="button"
                                >
                                  Restore
                                </button>
                              )}
                              {detail.is_deleted && !permissions?.canRestore && <span>-</span>}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
              {data && !isLoading && !error && (
                <p className="price-history-total" role="status">
                  Sale Total: {data.totalUnavailable || data.total === null
                    ? "Unavailable (missing historical price)"
                    : formatCurrency(data.total)}
                </p>
              )}
        </div>
      </section>
    </div>
    {confirmation && (
      <div className="customer-modal-layer sales-details-confirmation-layer">
        <div aria-hidden="true" className="customer-modal-backdrop" />
        <section
          aria-describedby="sales-detail-confirmation-message"
          aria-labelledby="sales-detail-confirmation-title"
          aria-modal="true"
          className="customer-dialog customer-confirmation-dialog sales-details-confirmation-dialog"
          ref={confirmationModalRef}
          role="dialog"
          tabIndex={-1}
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
            <h2 id="sales-detail-confirmation-title">
              {confirmation.action === "delete" ? "Confirm Delete" : "Confirm Restore"}
            </h2>
          </div>
          <p className="customer-confirmation-message" id="sales-detail-confirmation-message">
            {confirmation.action === "delete"
              ? `Are you sure you want to delete detail line ${confirmation.detail.prodCode}? It will be marked inactive.`
              : `Are you sure you want to restore detail line ${confirmation.detail.prodCode}?`}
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
              className={`customer-confirm-button${confirmation.action === "delete" ? " is-danger" : ""}`}
              disabled={isSaving}
              onClick={() => void changeStatus(confirmation.action, confirmation.detail)}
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
