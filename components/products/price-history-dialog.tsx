"use client";

import { useEffect, useState, type FormEvent } from "react";

type PriceRecord = {
  effdate: string;
  unitprice: number;
  is_deleted?: boolean;
  stamp?: string | null;
};
type PricePermissions = {
  showAdminColumns: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canRestore: boolean;
};
type PriceResponse = { prices: PriceRecord[]; permissions: PricePermissions };
type PriceStatus = "all" | "active" | "inactive";
type PriceEditor = {
  mode: "add" | "edit";
  sourceEffdate: string | null;
  effdate: string;
  unitprice: string;
};

type Props = {
  productCode: string;
  productDescription: string | null;
  productUnit: string | null;
  inactive: boolean;
  onClose: () => void;
  onChanged: () => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPriceResponse(value: unknown): value is PriceResponse {
  if (
    !isRecord(value) ||
    !isRecord(value.permissions) ||
    typeof value.permissions.showAdminColumns !== "boolean" ||
    typeof value.permissions.canAdd !== "boolean" ||
    typeof value.permissions.canEdit !== "boolean" ||
    typeof value.permissions.canDelete !== "boolean" ||
    typeof value.permissions.canRestore !== "boolean" ||
    !Array.isArray(value.prices)
  ) {
    return false;
  }
  const showAdminColumns = value.permissions.showAdminColumns;
  return value.prices.every((price) =>
      isRecord(price) &&
      typeof price.effdate === "string" &&
      typeof price.unitprice === "number" &&
      Number.isFinite(price.unitprice) &&
      (showAdminColumns
        ? typeof price.is_deleted === "boolean" &&
          (typeof price.stamp === "string" || price.stamp === null)
        : !("is_deleted" in price) && !("stamp" in price)));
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

function formatPrice(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

function validPrice(value: string): boolean {
  if (!/^(?:\d{1,8}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value.trim())) {
    return false;
  }
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 && amount <= 99999999.99;
}

export default function PriceHistoryDialog({
  productCode,
  productDescription,
  productUnit,
  inactive,
  onClose,
  onChanged,
}: Props) {
  const [prices, setPrices] = useState<PriceRecord[]>([]);
  const [permissions, setPermissions] = useState<PricePermissions | null>(null);
  const [status, setStatus] = useState<PriceStatus>("all");
  const [editor, setEditor] = useState<PriceEditor | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadPrices() {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/products/${encodeURIComponent(productCode)}/prices`,
          { cache: "no-store", signal: controller.signal },
        );
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          throw new Error(
            getErrorMessage(payload) ?? "Could not load Price History. Please try again.",
          );
        }
        if (!isPriceResponse(payload)) {
          throw new Error("The Price History response was invalid.");
        }
        setPrices(payload.prices);
        setPermissions(payload.permissions);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load Price History. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    void loadPrices();
    return () => controller.abort();
  }, [productCode, refreshVersion]);

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const activePrices = prices.filter((price) => !price.is_deleted);
  const inactivePrices = prices.filter((price) => price.is_deleted);
  const visiblePrices = status === "active"
    ? activePrices
    : status === "inactive"
      ? inactivePrices
      : prices;
  const canAdd = permissions?.canAdd === true && !inactive;
  const canEdit = permissions?.canEdit === true && !inactive;
  const canDelete = permissions?.canDelete === true && !inactive;
  const canRestore = permissions?.canRestore === true && !inactive;

  function openAddForm() {
    if (!canAdd) return;
    setEditor({ mode: "add", sourceEffdate: null, effdate: "", unitprice: "" });
    setActionError(null);
    setSuccess(null);
  }

  function openEditForm(price: PriceRecord) {
    if (!canEdit || price.is_deleted) return;
    setEditor({
      mode: "edit",
      sourceEffdate: price.effdate,
      effdate: price.effdate,
      unitprice: price.unitprice.toFixed(2),
    });
    setActionError(null);
    setSuccess(null);
  }

  async function submitPrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || isSaving) return;
    if ((editor.mode === "add" && !canAdd) || (editor.mode === "edit" && !canEdit)) {
      return;
    }
    if (!editor.effdate) {
      setActionError("Effective Date is required.");
      return;
    }
    if (!validPrice(editor.unitprice)) {
      setActionError("Unit Price must be greater than zero and have at most two decimal places.");
      return;
    }

    setIsSaving(true);
    setActionError(null);
    setSuccess(null);
    try {
      const isEdit = editor.mode === "edit";
      const response = await fetch(
        `/api/products/${encodeURIComponent(productCode)}/prices`,
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(isEdit
            ? {
              sourceEffdate: editor.sourceEffdate,
              effdate: editor.effdate,
              unitprice: editor.unitprice,
            }
            : { effdate: editor.effdate, unitprice: editor.unitprice }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            `Could not ${isEdit ? "edit" : "add"} price. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The Price History save response was invalid.");
      }

      setEditor(null);
      setSuccess(isEdit ? "Price updated successfully." : "Price added successfully.");
      setRefreshVersion((version) => version + 1);
      onChanged();
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save price. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function deletePrice(price: PriceRecord) {
    if (!canDelete || price.is_deleted || isSaving) return;
    if (!window.confirm(`Delete the price effective ${price.effdate}?`)) return;

    setIsSaving(true);
    setActionError(null);
    setSuccess(null);
    try {
      const response = await fetch(
        `/api/products/${encodeURIComponent(productCode)}/prices`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ effdate: price.effdate }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not delete price. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The Price History delete response was invalid.");
      }

      setSuccess("Price deleted successfully.");
      setRefreshVersion((version) => version + 1);
      onChanged();
    } catch (deleteError) {
      setActionError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete price. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function restorePrice(price: PriceRecord) {
    if (!canRestore || !price.is_deleted || isSaving) return;
    if (!window.confirm(`Restore the price effective ${price.effdate}?`)) return;

    setIsSaving(true);
    setActionError(null);
    setSuccess(null);
    try {
      const response = await fetch(
        `/api/products/${encodeURIComponent(productCode)}/prices`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "restore", effdate: price.effdate }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? "Could not restore price. Please try again.",
        );
      }
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error("The Price History restore response was invalid.");
      }

      setSuccess("Price restored successfully.");
      setRefreshVersion((version) => version + 1);
      onChanged();
    } catch (restoreError) {
      setActionError(
        restoreError instanceof Error
          ? restoreError.message
          : "Could not restore price. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="customer-modal-layer">
      <div aria-hidden="true" className="customer-modal-backdrop" />
      <section
        aria-labelledby="price-history-title"
        aria-modal="true"
        className="customer-dialog price-history-dialog"
        role="dialog"
      >
        <div className="customer-dialog-header">
          <div>
            <h2 id="price-history-title">Price History — {productCode}</h2>
            <p className="customer-dialog-subtitle">
              {productDescription || "Product"} · Unit: {productUnit || "Not provided"}
            </p>
          </div>
          <button
            aria-label="Close Price History"
            className="customer-dialog-close"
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

          <div className="price-history-toolbar">
            {showAdminColumns && (
              <div className="price-history-filters" role="tablist" aria-label="Filter Price History">
                {([
                  ["active", `Active (${activePrices.length})`],
                  ["inactive", `Inactive (${inactivePrices.length})`],
                  ["all", `All (${prices.length})`],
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
            )}
            {!editor && canAdd && (
              <button
                className="button button-primary customer-add-button price-history-add-button"
                onClick={openAddForm}
                type="button"
              >
                + Add Price
              </button>
            )}
          </div>

          {editor && (
            <form className="price-history-editor" onSubmit={(event) => void submitPrice(event)}>
              <label className="customer-form-field">
                <span>Effective Date</span>
                <input
                  onChange={(event) =>
                    setEditor((current) => current && ({ ...current, effdate: event.target.value }))
                  }
                  placeholder="Select effective date"
                  required
                  type="date"
                  value={editor.effdate}
                />
              </label>
              <label className="customer-form-field">
                <span>Unit Price</span>
                <input
                  inputMode="decimal"
                  max="99999999.99"
                  min="0.01"
                  onChange={(event) =>
                    setEditor((current) => current && ({ ...current, unitprice: event.target.value }))
                  }
                  placeholder="Enter unit price"
                  required
                  step="0.01"
                  type="number"
                  value={editor.unitprice}
                />
              </label>
              <div className="customer-dialog-actions">
                <button className="button button-primary" disabled={isSaving} type="submit">
                  {isSaving
                    ? "Saving..."
                    : editor.mode === "add"
                      ? "Save Price"
                      : "Update Price"}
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
            <p role="status">Loading Price History...</p>
          ) : error ? null : visiblePrices.length === 0 ? (
            <p role="status">No price records found.</p>
          ) : (
            <div className="table-wrap price-history-table-wrap">
              <table className="user-management-table price-history-table">
                <thead>
                  <tr>
                    <th scope="col">Effective Date</th>
                    <th scope="col">Unit Price</th>
                    {showAdminColumns && <th scope="col">Status</th>}
                    {showAdminColumns && <th scope="col">Stamp</th>}
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePrices.map((price) => (
                    <tr key={price.effdate}>
                      <td>{price.effdate}</td>
                      <td>{formatPrice(price.unitprice)}</td>
                      {showAdminColumns && (
                        <td>
                          <span className={`price-history-status${price.is_deleted ? " is-inactive" : ""}`}>
                            {price.is_deleted ? "Inactive" : "Active"}
                          </span>
                        </td>
                      )}
                      {showAdminColumns && <td>{price.stamp ?? "Not provided"}</td>}
                      <td>
                        <div className="customer-row-actions">
                          {!price.is_deleted && canEdit && (
                            <button
                              aria-label={`Edit price effective ${price.effdate}`}
                              className="customer-action-button"
                              disabled={isSaving}
                              onClick={() => openEditForm(price)}
                              type="button"
                            >
                              Edit
                            </button>
                          )}
                          {!price.is_deleted && canDelete && (
                            <button
                              aria-label={`Delete price effective ${price.effdate}`}
                              className="customer-action-button"
                              disabled={isSaving}
                              onClick={() => void deletePrice(price)}
                              type="button"
                            >
                              Delete
                            </button>
                          )}
                          {price.is_deleted && canRestore && (
                            <button
                              aria-label={`Restore price effective ${price.effdate}`}
                              className="customer-action-button"
                              disabled={isSaving}
                              onClick={() => void restorePrice(price)}
                              type="button"
                            >
                              Restore
                            </button>
                          )}
                          {price.is_deleted && !canRestore && <span>-</span>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
