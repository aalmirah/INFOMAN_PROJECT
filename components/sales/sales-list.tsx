"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import SalesDetailsDialog from "@/components/sales/sales-details-dialog";
import SalesPaymentsDialog from "@/components/sales/sales-payments-dialog";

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
type SalesConfirmation = {
  action: "delete" | "restore";
  sale: Sale;
};
type SalesPermissions = {
  showAdminColumns: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewDetails: boolean;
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
type SalesDropdownOption = { value: string; label: string };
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
    typeof value.canAdd === "boolean" &&
    typeof value.canEdit === "boolean" &&
    typeof value.canDelete === "boolean" &&
    typeof value.canViewDetails === "boolean";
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

function splitSalesStamp(value: string | null): [string, string] | null {
  if (!value) return null;
  const match = value.match(
    /^(.*?)(\s+\d{4}[-:]\d{2}-\d{2}\s+\d{1,2}:\d{2}\s+[AP]M)$/,
  );
  return match ? [match[1], match[2]] : null;
}

function renderSalesStamp(value: string | null | undefined) {
  const lines = splitSalesStamp(value ?? null);
  if (!lines) return value ?? "Not provided";
  return (
    <>
      <span>{lines[0]}</span>
      <span>{lines[1]}</span>
    </>
  );
}

function SearchableSalesDropdown({
  name,
  label,
  placeholder,
  value,
  options,
  onChange,
}: {
  name: "custNo" | "empNo";
  label: string;
  placeholder: string;
  value: string;
  options: SalesDropdownOption[];
  onChange: (value: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const selectedOption = options.find((option) => option.value === value);
  const filteredOptions = options.filter((option) =>
    `${option.value} ${option.label}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const listboxId = `sales-${name}-listbox`;

  function closeDropdown() {
    setIsOpen(false);
    setQuery("");
    setActiveIndex(-1);
  }

  function selectOption(option: SalesDropdownOption) {
    onChange(option.value);
    closeDropdown();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      closeDropdown();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setQuery("");
        setActiveIndex(
          Math.max(0, options.findIndex((option) => option.value === value)),
        );
        return;
      }
      if (filteredOptions.length === 0) return;
      setActiveIndex((current) => {
        if (event.key === "ArrowDown") {
          return current < 0 ? 0 : (current + 1) % filteredOptions.length;
        }
        return current <= 0 ? filteredOptions.length - 1 : current - 1;
      });
      return;
    }
    if (event.key === "Enter" && isOpen && activeIndex >= 0) {
      event.preventDefault();
      const option = filteredOptions[activeIndex];
      if (option) selectOption(option);
    }
  }

  return (
    <label className="customer-form-field">
      <span>{label}</span>
      <div className="sales-search-dropdown">
        <input
          aria-activedescendant={
            isOpen && activeIndex >= 0
              ? `${listboxId}-option-${activeIndex}`
              : undefined
          }
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-expanded={isOpen}
          autoComplete="off"
          name={name}
          onBlur={closeDropdown}
          onChange={(event) => {
            setQuery(event.target.value);
            setIsOpen(true);
            setActiveIndex(-1);
          }}
          onFocus={() => {
            setQuery("");
            setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          role="combobox"
          required
          value={isOpen ? query : selectedOption?.label ?? ""}
        />
        {isOpen && (
          <div
            className="sales-search-dropdown-options"
            id={listboxId}
            role="listbox"
          >
            {filteredOptions.length > 0
              ? filteredOptions.map((option, index) => (
                <div
                  aria-selected={option.value === value}
                  className="sales-search-dropdown-option"
                  data-active={index === activeIndex || undefined}
                  id={`${listboxId}-option-${index}`}
                  key={option.value}
                  onClick={() => selectOption(option)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  role="option"
                >
                  {option.label}
                </div>
              ))
              : <div className="sales-search-dropdown-empty">No matches found.</div>}
          </div>
        )}
      </div>
    </label>
  );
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
  const [confirmation, setConfirmation] = useState<SalesConfirmation | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"add" | "edit">("add");
  const [editingTransNo, setEditingTransNo] = useState<string | null>(null);
  const [detailSale, setDetailSale] = useState<Sale | null>(null);
  const [paymentSale, setPaymentSale] = useState<Sale | null>(null);
  const [options, setOptions] = useState<SalesOptionsResponse | null>(null);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [form, setForm] = useState<SaleForm>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const modalRef = useRef<HTMLElement | null>(null);
  const confirmationModalRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);
  const optionsRequestIdRef = useRef(0);
  const reservationRef = useRef<string | null>(null);
  const reservationRequestRef = useRef<Promise<string | null> | null>(null);
  const reservationReleaseRef = useRef<Promise<void>>(Promise.resolve());

  const showAdminColumns = permissions?.showAdminColumns ?? false;
  const canViewDetails = permissions?.canViewDetails ?? false;
  const canEditSales = permissions?.canEdit ?? false;
  const canDeleteSales = permissions?.canDelete ?? false;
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
    setDialogMode("add");
    setEditingTransNo(null);
    setIsLoadingOptions(false);
  }

  async function openNewSale() {
    if (!permissions?.canAdd) return;
    const requestId = optionsRequestIdRef.current + 1;
    optionsRequestIdRef.current = requestId;
    setOptions(null);
    setForm(EMPTY_FORM);
    setDialogMode("add");
    setEditingTransNo(null);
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

  async function openEditSale(sale: Sale) {
    if (!canEditSales || sale.is_deleted) return;
    const requestId = optionsRequestIdRef.current + 1;
    optionsRequestIdRef.current = requestId;
    setOptions(null);
    setForm({
      transNo: sale.transNo,
      salesDate: sale.salesDate,
      custNo: "",
      empNo: "",
    });
    setDialogMode("edit");
    setEditingTransNo(sale.transNo);
    setActionError(null);
    setActionSuccess(null);
    setIsLoadingOptions(true);
    setDialogOpen(true);

    try {
      const [headerResponse, optionsResponse] = await Promise.all([
        fetch(`/api/sales/${encodeURIComponent(sale.transNo)}`, {
          cache: "no-store",
        }),
        fetch("/api/sales/options", { cache: "no-store" }),
      ]);
      const [headerPayload, optionsPayload] = await Promise.all([
        readJsonResponse(headerResponse),
        readJsonResponse(optionsResponse),
      ]);
      if (!headerResponse.ok) {
        throw new Error(
          getErrorMessage(headerPayload) ?? "Could not load the Sales Header.",
        );
      }
      if (!optionsResponse.ok) {
        throw new Error(
          getErrorMessage(optionsPayload) ?? "Could not load active customers and employees.",
        );
      }
      if (
        !isRecord(headerPayload) ||
        headerPayload.transNo !== sale.transNo ||
        typeof headerPayload.salesDate !== "string" ||
        typeof headerPayload.custNo !== "string" ||
        typeof headerPayload.empNo !== "string" ||
        !isSalesOptionsResponse(optionsPayload)
      ) {
        throw new Error("The Sales Header response was invalid.");
      }
      if (requestId !== optionsRequestIdRef.current) return;
      setForm({
        transNo: headerPayload.transNo,
        salesDate: headerPayload.salesDate,
        custNo: headerPayload.custNo,
        empNo: headerPayload.empNo,
      });
      setOptions(optionsPayload);
    } catch (loadError) {
      if (requestId !== optionsRequestIdRef.current) return;
      setActionError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load the Sales Header.",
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
    if (value && dialogMode === "add") {
      setActionError(null);
      void ensureSaleReservation(optionsRequestIdRef.current);
    }
  }

  async function submitSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const canSubmit = dialogMode === "add" ? permissions?.canAdd : canEditSales;
    if (!options || !canSubmit || savingRef.current) return;

    const salesDate = form.salesDate.trim();
    const custNo = form.custNo.trim();
    const empNo = form.empNo.trim();
    if (
      !/^TR\d{6}$/.test(form.transNo) ||
      (dialogMode === "edit" && form.transNo !== editingTransNo) ||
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
      const isEdit = dialogMode === "edit";
      const response = await fetch(
        isEdit
          ? `/api/sales/${encodeURIComponent(form.transNo)}`
          : "/api/sales",
        {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEdit
          ? { action: "edit", salesDate, custNo, empNo }
          : { transNo: form.transNo, salesDate, custNo, empNo }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            `Could not ${isEdit ? "update" : "add"} sale. Please try again.`,
        );
      }
      if (!isRecord(payload) || payload.success !== true ||
        payload.transNo !== form.transNo ||
        (isEdit && payload.action !== "edit")) {
        throw new Error("The Sales Header save response was invalid.");
      }
      reservationRef.current = null;
      closeDialog(false);
      setActionSuccess(
        isEdit
          ? `Sale ${form.transNo} updated successfully.`
          : `Sale ${form.transNo} created successfully.`,
      );
      setRefreshVersion((version) => version + 1);
    } catch (saveError) {
      setActionError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save the Sales Header. Please try again.",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  function canChangeSalesStatus(
    action: "delete" | "restore",
    sale: Sale,
  ): boolean {
    return action === "delete"
      ? canDeleteSales && !sale.is_deleted
      : showAdminColumns && sale.is_deleted === true;
  }

  function openSalesConfirmation(action: "delete" | "restore", sale: Sale) {
    if (!canChangeSalesStatus(action, sale) || savingRef.current) return;
    setActionError(null);
    setActionSuccess(null);
    setConfirmation({ action, sale });
  }

  async function changeSalesStatus(action: "delete" | "restore", sale: Sale) {
    if (!canChangeSalesStatus(action, sale) || savingRef.current) return;

    setConfirmation(null);
    savingRef.current = true;
    setIsSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const response = await fetch(
        `/api/sales/${encodeURIComponent(sale.transNo)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ?? `Could not ${action} sale. Please try again.`,
        );
      }
      if (
        !isRecord(payload) ||
        payload.success !== true ||
        payload.action !== action ||
        payload.transNo !== sale.transNo
      ) {
        throw new Error("The Sales Header status response was invalid.");
      }
      setActionSuccess(action === "delete"
        ? `Sale ${sale.transNo} deleted successfully.`
        : `Sale ${sale.transNo} restored successfully.`);
      setRefreshVersion((version) => version + 1);
    } catch (statusError) {
      setActionError(
        statusError instanceof Error
          ? statusError.message
          : `Could not ${action} sale. Please try again.`,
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
                {!showAdminColumns && <th scope="col">Actions</th>}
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
                      <td>
                        <span className="sales-stamp">{renderSalesStamp(sale.stamp)}</span>
                      </td>
                    </>
                  )}
                  <td>
                    <div className="customer-row-actions sales-actions-layout">
                      {!sale.is_deleted && (canEditSales || canDeleteSales) && (
                        <div className="sales-actions-primary-row">
                          {canEditSales && (
                            <button
                              aria-label={`Edit sale ${sale.transNo}`}
                              className="customer-action-button sales-action-button"
                              disabled={isSaving}
                              onClick={() => void openEditSale(sale)}
                              type="button"
                            >
                              Edit
                            </button>
                          )}
                          {canDeleteSales && (
                            <button
                              aria-label={`Delete sale ${sale.transNo}`}
                              className="customer-action-button sales-action-button"
                              disabled={isSaving}
                              onClick={() => openSalesConfirmation("delete", sale)}
                              type="button"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                      {sale.is_deleted && showAdminColumns && (
                        <div className="sales-actions-primary-row">
                          <button
                            aria-label={`Restore sale ${sale.transNo}`}
                            className="customer-action-button sales-action-button"
                            disabled={isSaving}
                            onClick={() => openSalesConfirmation("restore", sale)}
                            type="button"
                          >
                            Restore
                          </button>
                        </div>
                      )}
                      <div className={
                        !sale.is_deleted && canViewDetails
                          ? "sales-actions-primary-row"
                          : "sales-actions-details-row"
                      }>
                        {!sale.is_deleted && canViewDetails && (
                          <button
                            aria-label={`View details for ${sale.transNo}`}
                            className="customer-action-button sales-action-button"
                            onClick={() => setDetailSale(sale)}
                            type="button"
                          >
                            Details
                          </button>
                        )}
                        {!sale.is_deleted && (
                          <button
                            aria-label={`View payments for ${sale.transNo}`}
                            className="customer-action-button sales-action-button"
                            onClick={() => setPaymentSale(sale)}
                            type="button"
                          >
                            Payments
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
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
                <h2 id="sale-dialog-title">
                  {dialogMode === "edit" ? "Edit Sale" : "New Sale"}
                </h2>
                <p className="customer-dialog-subtitle">
                  {dialogMode === "edit"
                    ? "Update the Sales Date, Customer, or Employee."
                    : "Enter the sale header details."}
                </p>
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
              <SearchableSalesDropdown
                label="Customer"
                name="custNo"
                onChange={(value) => updateHeaderField("custNo", value)}
                options={(options?.customers ?? []).map((customer) => ({
                  value: customer.custNo,
                  label: `${customer.custNo} — ${customer.customerName || "Not provided"}`,
                }))}
                placeholder="Search customers..."
                value={form.custNo}
              />
              <SearchableSalesDropdown
                label="Employee / Salesperson"
                name="empNo"
                onChange={(value) => updateHeaderField("empNo", value)}
                options={(options?.employees ?? []).map((employee) => ({
                  value: employee.empNo,
                  label: employee.employeeName || employee.empNo,
                }))}
                placeholder="Search employees..."
                value={form.empNo}
              />
              {isLoadingOptions && <p role="status">Loading customers and employees...</p>}
              {actionError && <p className="um-error" role="alert">{actionError}</p>}
              <div className="customer-dialog-actions">
                <button
                  className="button button-primary"
                  disabled={isSaving || isLoadingOptions || !options}
                  type="submit"
                >
                  {isSaving
                    ? "Saving..."
                    : dialogMode === "edit"
                      ? "Save Changes"
                      : "Save Sale"}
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
      {detailSale && (
        <SalesDetailsDialog
          onChanged={() => setRefreshVersion((version) => version + 1)}
          onClose={() => setDetailSale(null)}
          transactionNumber={detailSale.transNo}
        />
      )}
      {paymentSale && (
        <SalesPaymentsDialog
          customerName={paymentSale.customerName}
          onClose={() => setPaymentSale(null)}
          saleIsInactive={paymentSale.is_deleted === true}
          salesDate={paymentSale.salesDate}
          transactionNumber={paymentSale.transNo}
        />
      )}
      {confirmation && (
        <div className="customer-modal-layer sales-header-confirmation-layer">
          <div aria-hidden="true" className="customer-modal-backdrop" />
          <section
            aria-describedby="sales-header-confirmation-message"
            aria-labelledby="sales-header-confirmation-title"
            aria-modal="true"
            className="customer-dialog customer-confirmation-dialog sales-header-confirmation-dialog"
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
              <h2 id="sales-header-confirmation-title">
                {confirmation.action === "delete" ? "Confirm Delete" : "Confirm Restore"}
              </h2>
            </div>
            <p className="customer-confirmation-message" id="sales-header-confirmation-message">
              {confirmation.action === "delete"
                ? `Are you sure you want to delete Sales transaction ${confirmation.sale.transNo}? It will be marked inactive.`
                : `Are you sure you want to restore Sales transaction ${confirmation.sale.transNo}?`}
            </p>
            <div className="customer-dialog-actions sales-header-confirmation-actions">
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
                onClick={() => void changeSalesStatus(confirmation.action, confirmation.sale)}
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
