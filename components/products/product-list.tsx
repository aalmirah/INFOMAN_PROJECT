"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import PriceHistoryDialog from "@/components/products/price-history-dialog";

type ProductStatus = "all" | "active" | "inactive";
const PRODUCT_UNITS = ["pc", "ea", "mtr", "pkg", "ltr"] as const;
type ProductUnit = (typeof PRODUCT_UNITS)[number];
type Product = {
  prodcode: string;
  description: string | null;
  unit: string | null;
  currentPrice: number | null;
  is_deleted?: boolean;
  stamp?: string | null;
};
type ProductPermissions = {
  showAdminColumns: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
};
type ProductStatusCounts = { all: number; active: number; inactive: number };
type ProductResponse = {
  products: Product[];
  status: ProductStatus;
  statusCounts: ProductStatusCounts | null;
  permissions: ProductPermissions;
};
type ProductDialog = { mode: "add" } | { mode: "edit"; prodcode: string };
type ProductConfirmation = { product: Product; action: "delete" | "restore" };
type ProductForm = { prodcode: string; description: string; unit: string };

const EMPTY_PRODUCT_FORM: ProductForm = {
  prodcode: "",
  description: "",
  unit: "",
};

function isProductUnit(value: string): value is ProductUnit {
  return PRODUCT_UNITS.some((unit) => unit === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProduct(value: unknown, adminColumns: boolean): value is Product {
  if (!isRecord(value)) return false;
  const validPrice = typeof value.currentPrice === "number" ||
    value.currentPrice === null;
  return typeof value.prodcode === "string" &&
    (typeof value.description === "string" || value.description === null) &&
    (typeof value.unit === "string" || value.unit === null) &&
    validPrice &&
    (adminColumns
      ? typeof value.is_deleted === "boolean" &&
        (typeof value.stamp === "string" || value.stamp === null)
      : !("is_deleted" in value) && !("stamp" in value));
}

function isProductStatusCounts(value: unknown): value is ProductStatusCounts {
  return isRecord(value) &&
    Number.isSafeInteger(value.all) &&
    Number.isSafeInteger(value.active) &&
    Number.isSafeInteger(value.inactive);
}

function isProductResponse(value: unknown): value is ProductResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.products) ||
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
  const adminColumns = value.permissions.showAdminColumns;
  return (adminColumns
    ? isProductStatusCounts(value.statusCounts)
    : value.statusCounts === null && value.status === "active") &&
    value.products.every((product) => isProduct(product, adminColumns));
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

function formatPrice(value: number | null): string {
  if (value === null) return "Not provided";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

export default function ProductList() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<ProductStatus | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [permissions, setPermissions] = useState<ProductPermissions | null>(null);
  const [statusCounts, setStatusCounts] = useState<ProductStatusCounts | null>(null);
  const [dialog, setDialog] = useState<ProductDialog | null>(null);
  const [confirmation, setConfirmation] = useState<ProductConfirmation | null>(null);
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_PRODUCT_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyProduct, setBusyProduct] = useState<string | null>(null);
  const modalRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");
  const hasProductFilters = search.length > 0 || status !== null;

  useEffect(() => {
    const controller = new AbortController();

    async function loadProducts() {
      setIsLoading(true);
      setError(null);
      const params = new URLSearchParams({ search });
      if (status) params.set("status", status);

      try {
        const response = await fetch(`/api/products?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load products. Please try again.",
          );
        }
        if (!isProductResponse(payload)) {
          throw new Error("The product list response was invalid.");
        }
        setProducts(payload.products);
        setPermissions(payload.permissions);
        setStatusCounts(payload.statusCounts);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load products. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadProducts();
    return () => controller.abort();
  }, [refreshVersion, search, status]);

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

  function clearProductFilters() {
    setSearch("");
    setStatus(null);
  }

  function openAddDialog() {
    setForm(EMPTY_PRODUCT_FORM);
    setActionError(null);
    setActionSuccess(null);
    setDialog({ mode: "add" });
  }

  function openEditDialog(product: Product) {
    if (!permissions?.canEdit) return;
    setForm({
      prodcode: product.prodcode,
      description: product.description ?? "",
      unit: product.unit ?? "",
    });
    setActionError(null);
    setActionSuccess(null);
    setDialog({ mode: "edit", prodcode: product.prodcode });
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog || savingRef.current) return;
    if (
      (dialog.mode === "add" && !permissions?.canAdd) ||
      (dialog.mode === "edit" && !permissions?.canEdit)
    ) {
      return;
    }

    const prodcode = dialog.mode === "edit" ? dialog.prodcode : form.prodcode.trim();
    const description = form.description.trim();
    const unit = form.unit.trim();
    if (!prodcode || Array.from(prodcode).length > 6) {
      setActionError("Product Code is required and must be at most 6 characters.");
      return;
    }
    if (!description) {
      setActionError("Description is required.");
      return;
    }
    if (Array.from(description).length > 30) {
      setActionError("Description must be at most 30 characters.");
      return;
    }
    if (unit && !isProductUnit(unit)) {
      setActionError("Choose a valid Unit: pc, ea, mtr, pkg, or ltr.");
      return;
    }

    const mode = dialog.mode;
    const payload = {
      ...(mode === "edit" ? { action: "edit" } : {}),
      prodcode,
      description: description || null,
      unit: unit || null,
    };

    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    try {
      const response = await fetch("/api/products", {
        method: mode === "add" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const responseBody = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(responseBody) ??
            `Could not ${mode === "add" ? "add" : "edit"} product. Please try again.`,
        );
      }
      if (!isRecord(responseBody) || responseBody.success !== true) {
        throw new Error("The product save response was invalid.");
      }

      setDialog(null);
      setActionSuccess(
        mode === "add" ? "Product added successfully." : "Product updated successfully.",
      );
      setRefreshVersion((version) => version + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save product. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function canChangeDeletedState(product: Product, action: "delete" | "restore") {
    if (
      !permissions?.canDelete ||
      (action === "restore" && (!showAdminColumns || product.is_deleted !== true)) ||
      (action === "delete" && product.is_deleted === true)
    ) return false;
    return true;
  }

  function openDeletedStateConfirmation(product: Product, action: "delete" | "restore") {
    if (!canChangeDeletedState(product, action)) return;
    setConfirmation({ product, action });
  }

  async function changeDeletedState(product: Product, action: "delete" | "restore") {
    if (!canChangeDeletedState(product, action)) return;

    setConfirmation(null);
    setBusyProduct(product.prodcode);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch("/api/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, prodcode: product.prodcode }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? `Could not ${action} product. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error(`The product ${action} response was invalid.`);
      }
      setActionSuccess(
        action === "delete"
          ? "Product deleted successfully."
          : "Product restored successfully.",
      );
      setRefreshVersion((version) => version + 1);
    } catch (actionErrorValue) {
      setActionError(
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : `Could not ${action} product. Please try again.`,
      );
    } finally {
      setBusyProduct(null);
    }
  }

  return (
    <section className="table-card product-list-card" aria-label="Product list" aria-busy={isLoading}>
      <div className="customer-list-heading-row">
        <h2 className="customer-section-title">Product Management</h2>
        <div className={`customer-heading-controls${showAdminColumns ? " customer-heading-controls--admin" : ""}`}>
          {showAdminColumns && statusCounts && (
            <div className="customer-status-tabs customer-status-tabs--inline customer-status-tabs--segmented" role="tablist" aria-label="Product status">
              {(["active", "inactive", "all"] as const).map((value) => (
                <button
                  key={value}
                  aria-selected={selectedStatus === value}
                  className={`customer-status-tab${selectedStatus === value ? " is-active" : ""}`}
                  onClick={() => setStatus(value)}
                  role="tab"
                  type="button"
                >
                  {value[0].toUpperCase() + value.slice(1)} ({statusCounts[value]})
                </button>
              ))}
            </div>
          )}
          <label className="um-search customer-search-field">
            <span className="um-visually-hidden">Search products by code or description</span>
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
              onClick={openAddDialog}
              type="button"
            >
              + Add Product
            </button>
          )}
        </div>
      </div>

      {actionError && !dialog && <p className="um-error" role="alert">{actionError}</p>}
      {actionSuccess && !dialog && <p role="status">{actionSuccess}</p>}
      {isLoading ? (
        <p role="status">Loading products...</p>
      ) : error ? (
        <p className="um-error" role="alert">{error}</p>
      ) : products.length === 0 ? (
        hasProductFilters ? (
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
              <p>No products match your current search or filters.</p>
              <button
                className="customer-empty-state-clear"
                onClick={clearProductFilters}
                type="button"
              >
                Clear filters
              </button>
            </div>
          </div>
        ) : (
          <p role="status">No products found.</p>
        )
      ) : (
        <div className="table-wrap">
          <table className={`user-management-table ${showAdminColumns ? "customer-admin-table" : "customer-user-table"}`}>
            <thead>
              <tr>
                <th scope="col">Prod Code</th>
                <th scope="col">Description</th>
                <th scope="col">Unit</th>
                <th scope="col">Current Price</th>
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
              {products.map((product) => (
                <tr key={product.prodcode}>
                  <td className="record-identifier">{product.prodcode}</td>
                  <td>{product.description ?? "Not provided"}</td>
                  <td>{product.unit ?? "Not provided"}</td>
                  <td>{formatPrice(product.currentPrice)}</td>
                  {showAdminColumns && (
                    <>
                      <td>
                        <span className={`customer-status-badge${product.is_deleted ? " is-inactive" : ""}`}>
                          {product.is_deleted ? "Inactive" : "Active"}
                        </span>
                      </td>
                      <td>{product.stamp ?? "Not provided"}</td>
                    </>
                  )}
                  <td>
                    <div className="customer-row-actions">
                      <button
                        aria-label={`Price History for ${product.prodcode}`}
                        className="customer-action-button"
                        onClick={() => setHistoryProduct(product)}
                        type="button"
                      >
                        Prices
                      </button>
                      {!product.is_deleted && permissions?.canEdit && (
                        <button
                          aria-label={`Edit ${product.prodcode}`}
                          className="customer-action-button"
                          disabled={busyProduct === product.prodcode}
                          onClick={() => openEditDialog(product)}
                          type="button"
                        >
                          Edit
                        </button>
                      )}
                      {!product.is_deleted && permissions?.canDelete && (
                        <button
                          aria-label={`Delete ${product.prodcode}`}
                          className="customer-action-button"
                          disabled={busyProduct === product.prodcode}
                          onClick={() => openDeletedStateConfirmation(product, "delete")}
                          type="button"
                        >
                          {busyProduct === product.prodcode ? "Saving..." : "Delete"}
                        </button>
                      )}
                      {product.is_deleted && showAdminColumns && permissions?.canDelete && (
                        <button
                          aria-label={`Restore ${product.prodcode}`}
                          className="customer-action-button"
                          disabled={busyProduct === product.prodcode}
                          onClick={() => openDeletedStateConfirmation(product, "restore")}
                          type="button"
                        >
                          {busyProduct === product.prodcode ? "Saving..." : "Restore"}
                        </button>
                      )}
                      {!permissions?.canEdit &&
                        !permissions?.canDelete &&
                        <span aria-label={`No actions available for ${product.prodcode}`}>-</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <div className="customer-modal-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-labelledby="product-dialog-title"
            aria-modal="true"
            className="customer-dialog"
            ref={modalRef}
            role="dialog"
          >
            <div className="customer-dialog-header">
              <div>
                <h2 id="product-dialog-title">
                  {dialog.mode === "add" ? "Add Product" : "Edit Product"}
                </h2>
                <p className="customer-dialog-subtitle">
                  {dialog.mode === "add"
                    ? "Enter the Product details."
                    : "Update product details"}
                </p>
              </div>
              <button
                aria-label="Close Product form"
                className="customer-dialog-close"
                disabled={isSaving}
                onClick={() => setDialog(null)}
                type="button"
              >
                ×
              </button>
            </div>
            <form onSubmit={(event) => void submitProduct(event)}>
              <label className="customer-form-field">
                <span>Product Code</span>
                <input
                  autoComplete="off"
                  maxLength={6}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, prodcode: event.target.value }))
                  }
                  placeholder="e.g. PC0001"
                  readOnly={dialog.mode === "edit"}
                  required
                  value={form.prodcode}
                />
              </label>
              <label className="customer-form-field">
                <span>Description</span>
                <input
                  maxLength={30}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, description: event.target.value }))
                  }
                  placeholder="Enter description"
                  required
                  value={form.description}
                />
              </label>
              <label className="customer-form-field">
                <span>Unit</span>
                <input
                  autoComplete="off"
                  maxLength={3}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, unit: event.target.value }))
                  }
                  placeholder="pc, ea, mtr, pkg, or ltr"
                  value={form.unit}
                />
              </label>
              {actionError && <p className="um-error" role="alert">{actionError}</p>}
              <div className="customer-dialog-actions">
                <button
                  className="button button-primary"
                  disabled={isSaving}
                  type="submit"
                >
                  {isSaving
                    ? "Saving..."
                    : dialog.mode === "add"
                      ? "Save Product"
                      : "Update Product"}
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
            aria-describedby="product-confirmation-message"
            aria-labelledby="product-confirmation-title"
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
              <h2 id="product-confirmation-title">
                {confirmation.action === "delete" ? "Confirm Delete" : "Confirm Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message" id="product-confirmation-message">
              {confirmation.action === "delete"
                ? "Are you sure you want to delete this product?"
                : "Are you sure you want to restore this product?"}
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
                onClick={() => void changeDeletedState(confirmation.product, confirmation.action)}
                type="button"
              >
                {confirmation.action === "delete" ? "Delete" : "Restore"}
              </button>
            </div>
          </section>
        </div>
      )}
      {historyProduct && (
        <PriceHistoryDialog
          inactive={historyProduct.is_deleted === true}
          onChanged={() => setRefreshVersion((version) => version + 1)}
          onClose={() => setHistoryProduct(null)}
          productCode={historyProduct.prodcode}
          productDescription={historyProduct.description}
          productUnit={historyProduct.unit}
        />
      )}
    </section>
  );
}
