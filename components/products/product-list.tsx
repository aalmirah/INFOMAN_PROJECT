"use client";

import { useEffect, useState } from "react";

type ProductStatus = "all" | "active" | "inactive";
type Product = {
  prodcode: string;
  description: string | null;
  unit: string | null;
  currentPrice: number | null;
  is_deleted?: boolean;
  stamp?: string | null;
};
type ProductPermissions = { showAdminColumns: boolean };
type ProductStatusCounts = { all: number; active: number; inactive: number };
type ProductResponse = {
  products: Product[];
  status: ProductStatus;
  statusCounts: ProductStatusCounts | null;
  permissions: ProductPermissions;
};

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
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  }, [search, status]);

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
        </div>
      </div>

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
                    <span aria-label={`No actions available for ${product.prodcode}`}>-</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
