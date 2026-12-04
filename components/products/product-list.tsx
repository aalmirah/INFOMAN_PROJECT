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
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_PRODUCT_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyProduct, setBusyProduct] = useState<string | null>(null);
  const savingRef = useRef(false);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const selectedStatus = status ?? (showAdminColumns ? "all" : "active");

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

  async function changeDeletedState(product: Product, action: "delete" | "restore") {
    if (
      !permissions?.canDelete ||
      (action === "restore" && (!showAdminColumns || product.is_deleted !== true)) ||
      (action === "delete" && product.is_deleted === true)
    ) return;
    const message = action === "delete"
      ? `Delete ${product.prodcode}?`
      : `Restore ${product.prodcode}?`;
    if (!window.confirm(message)) return;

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
            <div className="customer-status-tabs customer-status-tabs--inline" role="tablist" aria-label="Product status">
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
              placeholder="Search products..."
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
        <p role="status">
          {search
            ? "No products match your search and status."
            : "No products found."}
        </p>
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
                  <td>{product.prodcode}</td>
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
                          onClick={() => void changeDeletedState(product, "delete")}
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
                          onClick={() => void changeDeletedState(product, "restore")}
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
        <div className="customer-modal-overlay">
          <section
            aria-labelledby="product-dialog-title"
            aria-modal="true"
            className="customer-dialog"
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
                  placeholder="Optional"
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
