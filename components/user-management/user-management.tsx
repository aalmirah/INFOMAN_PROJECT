"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  canManageProfile,
  canShowRightsButton,
} from "@/lib/user-management/permissions";
import RightsDialog from "@/components/user-management/rights-dialog";

type UserRole = "user" | "admin" | "superadmin";
type AccountStatus = "active" | "pending" | "rejected" | "inactive" | "blocked";
type EditableStatus = Exclude<AccountStatus, "pending">;

type ManagedUser = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  role: UserRole;
  accountStatus: AccountStatus;
  rightsEligible: boolean;
  createdAt: string;
};

type UserListResponse = {
  users: ManagedUser[];
  actorRole: "admin" | "superadmin";
  actorId: string;
  actorIsLastActiveSuperadmin: boolean | null;
  rightsEnabled: boolean;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

type EditForm = {
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;
  status: EditableStatus;
};

type PendingAccount = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  createdAt: string;
};

const EMPTY_LIST: UserListResponse = {
  users: [],
  actorRole: "admin",
  actorId: "",
  actorIsLastActiveSuperadmin: null,
  rightsEnabled: false,
  page: 1,
  pageSize: 25,
  total: 0,
  totalPages: 0,
};

function getErrorMessage(value: unknown, fallback: string): string {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return fallback;
}

function isManagedUser(value: unknown): value is ManagedUser {
  if (typeof value !== "object" || value === null) return false;
  const user = value as Record<string, unknown>;
  return (
    typeof user.id === "string" &&
    (typeof user.firstName === "string" || user.firstName === null) &&
    (typeof user.lastName === "string" || user.lastName === null) &&
    (typeof user.email === "string" || user.email === null) &&
    (user.role === "user" ||
      user.role === "admin" ||
      user.role === "superadmin") &&
    (user.accountStatus === "active" ||
      user.accountStatus === "pending" ||
      user.accountStatus === "rejected" ||
      user.accountStatus === "inactive" ||
      user.accountStatus === "blocked") &&
    typeof user.rightsEligible === "boolean" &&
    typeof user.createdAt === "string"
  );
}

function isUserListResponse(value: unknown): value is UserListResponse {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return (
    Array.isArray(result.users) &&
    result.users.every(isManagedUser) &&
    (result.actorRole === "admin" || result.actorRole === "superadmin") &&
    typeof result.actorId === "string" &&
    (typeof result.actorIsLastActiveSuperadmin === "boolean" ||
      result.actorIsLastActiveSuperadmin === null) &&
    typeof result.rightsEnabled === "boolean" &&
    typeof result.page === "number" &&
    typeof result.pageSize === "number" &&
    typeof result.total === "number" &&
    typeof result.totalPages === "number"
  );
}

function displayName(user: ManagedUser): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || "—";
}

function initials(user: ManagedUser): string {
  const first = user.firstName?.trim().charAt(0) ?? "";
  const last = user.lastName?.trim().charAt(0) ?? "";
  return `${first}${last}`.toUpperCase() || "?";
}

function statusLabel(status: AccountStatus): string {
  if (status === "rejected") return "Disapproved";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function isAccountStatus(value: unknown): value is AccountStatus {
  return value === "active" ||
    value === "pending" ||
    value === "rejected" ||
    value === "inactive" ||
    value === "blocked";
}

export default function UserManagement({ sidebar }: { sidebar: ReactNode }) {
  const router = useRouter();
  const addDialog = useRef<HTMLDialogElement>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<UserListResponse>(EMPTY_LIST);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newUser, setNewUser] = useState({
    firstName: "",
    lastName: "",
    email: "",
  });
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [editForm, setEditForm] = useState<EditForm>({
    firstName: "",
    lastName: "",
    email: "",
    role: "user",
    status: "active",
  });
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAccount[]>([]);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [rightsUser, setRightsUser] = useState<ManagedUser | null>(null);

  useEffect(() => {
    if (showAddForm && !addDialog.current?.open) {
      addDialog.current?.showModal();
    }
  }, [showAddForm]);

  useEffect(() => {
    if (editingUser && !editDialog.current?.open) {
      editDialog.current?.showModal();
    }
  }, [editingUser]);

  useEffect(() => {
    if (list.actorRole !== "superadmin") return;
    const controller = new AbortController();
    fetch("/api/superadmin/pending", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data: unknown = await response.json();
        if (!response.ok) {
          throw new Error(getErrorMessage(data, "Could not load pending accounts."));
        }
        const rows = (data as { pending?: unknown }).pending;
        setPending(Array.isArray(rows) ? (rows as PendingAccount[]) : []);
        setPendingError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPendingError(
          error instanceof Error ? error.message : "Could not load pending accounts.",
        );
      });
    return () => controller.abort();
  }, [list.actorRole, refreshKey]);

  async function runAccountAction(
    userId: string,
    action: "approve" | "reject",
    label: string,
  ) {
    if (action === "reject" && !window.confirm(`Are you sure you want to reject ${label}?`)) {
      return;
    }
    setBusyUserId(userId);
    setNotice(null);
    setLoadError(null);
    setPendingError(null);
    try {
      const response = await fetch(`/api/superadmin/users/${userId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        throw new Error(getErrorMessage(data, "Could not complete this action."));
      }
      const message = (data as { message?: unknown }).message;
      setNotice(typeof message === "string" ? message : "Done.");
      setIsLoading(true);
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Could not complete this action.",
      );
    } finally {
      setBusyUserId(null);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextSearch = searchInput.trim();
      if (nextSearch !== search) {
        setIsLoading(true);
        setLoadError(null);
        setSearch(nextSearch);
        setPage(1);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, searchInput]);

  const loadUsers = useCallback(async (signal?: AbortSignal) => {
    const query = new URLSearchParams({
      page: String(page),
      role: roleFilter,
      status: statusFilter,
      search,
    });

    const response = await fetch(`/api/user-management?${query}`, {
      cache: "no-store",
      signal,
    });
    const data: unknown = await response.json();
    if (!response.ok) {
      throw new Error(
        getErrorMessage(data, "Could not load users. Please try again."),
      );
    }
    if (!isUserListResponse(data)) {
      throw new Error("The server returned an invalid user list.");
    }
    return data;
  }, [page, roleFilter, search, statusFilter]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchUsers = async () => {
      try {
        const users = await loadUsers(controller.signal);
        if (controller.signal.aborted) return;
        setList(users);
        setLoadError(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoadError(
          error instanceof Error
            ? error.message
            : "Could not load users. Please try again.",
        );
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    void fetchUsers();
    return () => controller.abort();
  }, [loadUsers, refreshKey]);

  const roleOptions = useMemo(
    () =>
      list.actorRole === "superadmin"
        ? [
            ["all", "All roles"],
            ["user", "User"],
            ["admin", "Admin"],
            ["superadmin", "Superadmin"],
          ]
        : [["all", "All roles"], ["user", "User"]],
    [list.actorRole],
  );

  async function addUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAddError(null);
    setNotice(null);
    setIsAdding(true);
    try {
      const response = await fetch("/api/user-management", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newUser),
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          getErrorMessage(data, "Could not add user. Please try again."),
        );
      }
      setNewUser({ firstName: "", lastName: "", email: "" });
      setShowAddForm(false);
      setIsLoading(true);
      setLoadError(null);
      setRoleFilter("all");
      setStatusFilter("all");
      setSearchInput("");
      setSearch("");
      setPage(1);
      setRefreshKey((key) => key + 1);
      setNotice("User added as a pending account.");
    } catch (error) {
      setAddError(
        error instanceof Error
          ? error.message
          : "Could not add user. Please try again.",
      );
    } finally {
      setIsAdding(false);
    }
  }

  function beginEdit(user: ManagedUser) {
    setNotice(null);
    setEditError(null);
    setEditingUser(user);
    setEditForm({
      firstName: user.firstName ?? "",
      lastName: user.lastName ?? "",
      email: user.email ?? "",
      role: user.role,
      status: user.accountStatus === "pending" ? "active" : user.accountStatus,
    });
  }

  async function saveEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUser) return;
    setIsSavingEdit(true);
    setNotice(null);
    setLoadError(null);
    setEditError(null);
    try {
      const response = await fetch(`/api/user-management/${editingUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editForm),
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          getErrorMessage(data, "Could not update this account. Please try again."),
        );
      }
      const isSelf = editingUser.id === list.actorId;
      setEditingUser(null);
      setNotice("Account details updated.");
      setIsLoading(true);
      setRefreshKey((key) => key + 1);
      if (isSelf && (editForm.role === "user" || editForm.status !== "active")) {
        router.replace("/session");
      } else if (isSelf) {
        router.refresh();
      }
    } catch (error) {
      setEditError(
        error instanceof Error
          ? error.message
          : "Could not update this account. Please try again.",
      );
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function toggleBlocked(user: ManagedUser) {
    const isBlocking = user.accountStatus !== "blocked";
    const action = isBlocking ? "block" : "unblock";
    const name = displayName(user);
    if (
      !window.confirm(
        `Are you sure you want to ${action} ${name} (${user.email ?? "no email"})?`,
      )
    ) {
      return;
    }

    setBusyUserId(user.id);
    setNotice(null);
    setLoadError(null);
    try {
      const response = await fetch(`/api/user-management/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isBlocked: isBlocking }),
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          getErrorMessage(data, `Could not ${action} user. Please try again.`),
        );
      }
      if (
        typeof data !== "object" ||
        data === null ||
        Array.isArray(data) ||
        !("status" in data)
      ) {
        throw new Error("The server returned an invalid account status.");
      }
      const updatedStatus = data.status;
      if (!isAccountStatus(updatedStatus)) {
        throw new Error("The server returned an invalid account status.");
      }
      setList((current) => ({
        ...current,
        users: current.users.map((currentUser) =>
          currentUser.id === user.id
            ? { ...currentUser, accountStatus: updatedStatus }
            : currentUser,
        ),
      }));
      setNotice(`User ${isBlocking ? "blocked" : "unblocked"}.`);
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : `Could not ${action} user. Please try again.`,
      );
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <div className="app-shell">
      {sidebar}

      <main className="app-main">
        <header className="app-header">
          <div>
            <p className="eyebrow">Administration</p>
            <h1>User Management</h1>
          </div>
          <button
            className="button button-primary customer-add-button"
            onClick={() => {
              setShowAddForm(true);
              setAddError(null);
            }}
            type="button"
          >
            + Add User
          </button>
        </header>

        {list.actorRole === "superadmin" && (
          <section className="table-card um-pending" aria-labelledby="um-pending-title">
            <div className="table-toolbar">
              <div>
                <h2 id="um-pending-title">Pending approvals</h2>
                <p className="form-help">
                  Approve to activate an account, or reject to remove it.
                </p>
              </div>
            </div>
            {pendingError && <p className="um-error-banner" role="alert">{pendingError}</p>}
            {pending.length === 0 ? (
              <p className="um-state-cell">No accounts are waiting for approval.</p>
            ) : (
              <div className="table-wrap">
                <table className="user-management-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Registered</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.map((account) => {
                      const label =
                        [account.firstName, account.lastName].filter(Boolean).join(" ") ||
                        account.email ||
                        "this account";
                      const isBusy = busyUserId === account.id;
                      return (
                        <tr key={account.id}>
                          <td><strong>{label}</strong></td>
                          <td>{account.email || "—"}</td>
                          <td>{new Date(account.createdAt).toLocaleDateString()}</td>
                          <td>
                            <div className="um-actions">
                              <button
                                className="table-action um-action-button"
                                disabled={isBusy}
                                onClick={() => void runAccountAction(account.id, "approve", label)}
                                type="button"
                              >
                                Approve
                              </button>
                              <button
                                className="table-action um-action-button danger-action"
                                disabled={isBusy}
                                onClick={() => void runAccountAction(account.id, "reject", label)}
                                type="button"
                              >
                                Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <section className="table-card" aria-labelledby="um-directory-title">
          <div className="table-toolbar">
            <div>
              <h2 id="um-directory-title">User directory</h2>
              <p className="form-help">
                {list.actorRole === "superadmin"
                  ? "Manage user access and account details."
                  : "Manage User accounts."}
              </p>
            </div>
            <div className="table-filters">
              <label className="um-search">
                <span className="um-visually-hidden">Search users by name or email</span>
                <input
                  className="table-search"
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value.trim() !== search) {
                      setIsLoading(true);
                      setLoadError(null);
                    }
                    setSearchInput(value);
                  }}
                  placeholder="Search users by name or email..."
                  type="search"
                  value={searchInput}
                />
              </label>
              <label>
                <span className="um-visually-hidden">Filter by role</span>
                <select
                  className="role-filter"
                  onChange={(event) => {
                    setIsLoading(true);
                    setLoadError(null);
                    setRoleFilter(event.target.value);
                    setPage(1);
                  }}
                  value={roleFilter}
                >
                  {roleOptions.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="um-visually-hidden">Filter by account status</span>
                <select
                  className="role-filter"
                  onChange={(event) => {
                    setIsLoading(true);
                    setLoadError(null);
                    setStatusFilter(event.target.value);
                    setPage(1);
                  }}
                  value={statusFilter}
                >
                  <option value="all">All statuses</option>
                  <option value="active">Active</option>
                  <option value="rejected">Disapproved</option>
                  <option value="inactive">Inactive</option>
                  <option value="blocked">Blocked</option>
                </select>
              </label>
            </div>
          </div>

          {notice && (
            <p className="um-notice" role="status">{notice}</p>
          )}

          {loadError && (
            <div className="um-error-banner" role="alert">
              <span>{loadError}</span>
              <button
                className="um-retry-button"
                onClick={() => {
                  setIsLoading(true);
                  setLoadError(null);
                  setRefreshKey((key) => key + 1);
                }}
                type="button"
              >
                Try again
              </button>
            </div>
          )}

          <div className="table-wrap" aria-busy={isLoading}>
            <table className="user-management-table">
              <caption className="um-visually-hidden">
                User account directory
              </caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td className="um-state-cell" colSpan={5}>Loading users...</td>
                  </tr>
                ) : list.users.length === 0 ? (
                  <tr>
                    <td className="um-state-cell" colSpan={5}>
                      {loadError ? "Users could not be loaded." : "No users found."}
                    </td>
                  </tr>
                ) : (
                  list.users.map((user) => {
                    const actor = { id: list.actorId, role: list.actorRole };
                    const canManage = canManageProfile(actor, user);
                    const canBlock =
                      canManage &&
                      !(list.actorRole === "superadmin" && user.id === list.actorId);
                    const canOpenRights =
                      list.rightsEnabled &&
                      canShowRightsButton(
                        actor,
                        user,
                      );
                    const isBusy = busyUserId === user.id;
                    return (
                      <tr key={user.id}>
                        <td>
                          <div className="user-cell">
                            <span className="avatar" aria-hidden="true">
                              {initials(user)}
                            </span>
                            <div className="um-user-details">
                              <strong>{displayName(user)}</strong>
                            </div>
                          </div>
                        </td>
                        <td>{user.email || "—"}</td>
                        <td>
                          <span className={`role-badge role-${user.role}`}>
                            {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
                          </span>
                        </td>
                        <td>
                          <span className={`status-badge status-${user.accountStatus}`}>
                            {statusLabel(user.accountStatus)}
                          </span>
                        </td>
                        <td>
                          {canManage || canOpenRights ? (
                            <div className="um-actions">
                              {canBlock && (
                                <button
                                  className={`table-action um-action-button ${
                                    user.accountStatus === "blocked"
                                      ? ""
                                      : "danger-action"
                                  }`}
                                  disabled={isBusy}
                                  onClick={() => void toggleBlocked(user)}
                                  type="button"
                                >
                                  {user.accountStatus === "blocked"
                                    ? "Unblock"
                                    : "Block"}
                                </button>
                              )}
                              {canOpenRights && (
                                <button
                                  className="table-action um-action-button"
                                  disabled={isBusy}
                                  onClick={() => setRightsUser(user)}
                                  type="button"
                                >
                                  Rights
                                </button>
                              )}
                              {canManage && (
                                <button
                                  className="table-action um-action-button"
                                  disabled={isBusy}
                                  onClick={() => beginEdit(user)}
                                  type="button"
                                >
                                  Edit
                                </button>
                              )}
                            </div>
                          ) : <span aria-label="No actions available">-</span>}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <footer className="um-pagination">
            <p>
              {list.total === 0
                ? "No accounts"
                : `${list.total} account${list.total === 1 ? "" : "s"}`}
            </p>
            <div>
              <button
                className="um-page-button"
                disabled={isLoading || page <= 1}
                onClick={() => {
                  setIsLoading(true);
                  setLoadError(null);
                  setPage((current) => Math.max(1, current - 1));
                }}
                type="button"
              >
                Previous
              </button>
              <span>
                Page {list.totalPages === 0 ? 0 : page} of {list.totalPages}
              </span>
              <button
                className="um-page-button"
                disabled={isLoading || page >= list.totalPages}
                onClick={() => {
                  setIsLoading(true);
                  setLoadError(null);
                  setPage((current) => Math.min(list.totalPages, current + 1));
                }}
                type="button"
              >
                Next
              </button>
            </div>
          </footer>
        </section>
        {showAddForm && (
          <dialog
            aria-labelledby="um-add-title"
            aria-modal="true"
            className="um-account-dialog"
            onCancel={(event) => {
              event.preventDefault();
              if (!isAdding) setShowAddForm(false);
            }}
            ref={addDialog}
          >
            <header className="um-account-dialog-header">
              <div>
                <h2 id="um-add-title">Add User</h2>
                <p>Account details</p>
              </div>
              <button
                aria-label="Close Add User dialog"
                className="um-account-dialog-close"
                disabled={isAdding}
                onClick={() => setShowAddForm(false)}
                type="button"
              >
                ×
              </button>
            </header>
            <form onSubmit={addUser}>
              <div className="um-account-dialog-content">
                <label className="um-field">
                  <span>First Name</span>
                  <input
                    autoComplete="given-name"
                    maxLength={80}
                    onChange={(event) =>
                      setNewUser((current) => ({
                        ...current,
                        firstName: event.target.value,
                      }))
                    }
                    required
                    value={newUser.firstName}
                  />
                </label>
                <label className="um-field">
                  <span>Last Name</span>
                  <input
                    autoComplete="family-name"
                    maxLength={80}
                    onChange={(event) =>
                      setNewUser((current) => ({
                        ...current,
                        lastName: event.target.value,
                      }))
                    }
                    required
                    value={newUser.lastName}
                  />
                </label>
                <label className="um-field um-account-full-field">
                  <span>Email</span>
                  <input
                    autoComplete="email"
                    maxLength={320}
                    onChange={(event) =>
                      setNewUser((current) => ({
                        ...current,
                        email: event.target.value,
                      }))
                    }
                    required
                    type="email"
                    value={newUser.email}
                  />
                </label>
                <label className="um-field">
                  <span>Role</span>
                  <select defaultValue="user">
                    <option value="user">User</option>
                  </select>
                </label>
                <label className="um-field">
                  <span>Status</span>
                  <select defaultValue="pending" disabled>
                    <option value="pending">Pending approval</option>
                  </select>
                </label>
                {addError && <p className="um-error" role="alert">{addError}</p>}
              </div>
              <footer className="um-account-dialog-footer">
                <button
                  className="button button-primary"
                  disabled={isAdding}
                  type="submit"
                >
                  {isAdding ? "Saving..." : "Save User"}
                </button>
                <button
                  className="button button-secondary"
                  disabled={isAdding}
                  onClick={() => setShowAddForm(false)}
                  type="button"
                >
                  Cancel
                </button>
              </footer>
            </form>
          </dialog>
        )}
        {rightsUser && (
          <RightsDialog
            userId={rightsUser.id}
            userName={displayName(rightsUser)}
            userEmail={rightsUser.email ?? "—"}
            onClose={() => setRightsUser(null)}
            onSaved={() => setNotice("Rights saved.")}
          />
        )}
        {editingUser && (
          <dialog
            aria-labelledby="um-edit-title"
            aria-modal="true"
            className="um-account-dialog"
            onCancel={(event) => {
              event.preventDefault();
              if (!isSavingEdit) setEditingUser(null);
            }}
            ref={editDialog}
          >
            <header className="um-account-dialog-header">
              <div>
                <h2 id="um-edit-title">Edit User</h2>
                <p>Account details</p>
              </div>
              <button
                aria-label="Close edit dialog"
                className="um-account-dialog-close"
                disabled={isSavingEdit}
                onClick={() => setEditingUser(null)}
                type="button"
              >
                ×
              </button>
            </header>
            <form onSubmit={(event) => void saveEdit(event)}>
              <div className="um-account-dialog-content">
                <label className="um-field">
                  <span>First Name</span>
                  <input
                    autoComplete="given-name"
                    maxLength={80}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        firstName: event.target.value,
                      }))
                    }
                    required
                    value={editForm.firstName}
                  />
                </label>
                <label className="um-field">
                  <span>Last Name</span>
                  <input
                    autoComplete="family-name"
                    maxLength={80}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        lastName: event.target.value,
                      }))
                    }
                    required
                    value={editForm.lastName}
                  />
                </label>
                <label className="um-field um-account-full-field">
                  <span>Email</span>
                  <input
                    autoComplete="email"
                    maxLength={320}
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        email: event.target.value,
                      }))
                    }
                    required
                    type="email"
                    value={editForm.email}
                  />
                </label>
                <label className="um-field">
                  <span>Role</span>
                  <select
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        role: event.target.value as UserRole,
                      }))
                    }
                    value={editForm.role}
                  >
                    {(list.actorRole === "superadmin"
                      ? ["superadmin", "admin", "user"]
                      : ["user"]
                    ).map((role) => (
                      <option
                        disabled={
                          editingUser.id === list.actorId &&
                          list.actorIsLastActiveSuperadmin !== false &&
                          role !== "superadmin"
                        }
                        key={role}
                        value={role}
                      >
                        {role.charAt(0).toUpperCase() + role.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="um-field">
                  <span>Status</span>
                  <select
                    onChange={(event) =>
                      setEditForm((current) => ({
                        ...current,
                        status: event.target.value as EditableStatus,
                      }))
                    }
                    value={editForm.status}
                  >
                    {([
                      ["active", "Active"],
                      ["inactive", "Inactive"],
                      ["blocked", "Blocked"],
                      ["rejected", "Disapproved"],
                    ] as const).map(([status, label]) => (
                      <option
                        disabled={
                          editingUser.id === list.actorId &&
                          (status === "blocked" ||
                            (list.actorIsLastActiveSuperadmin !== false &&
                              status !== "active"))
                        }
                        key={status}
                        value={status}
                      >
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {editError && <p className="um-error" role="alert">{editError}</p>}
              </div>
              <footer className="um-account-dialog-footer">
                <button
                  className="button button-primary"
                  disabled={isSavingEdit}
                  type="submit"
                >
                  {isSavingEdit ? "Saving..." : "Save changes"}
                </button>
                <button
                  className="button button-secondary"
                  disabled={isSavingEdit}
                  onClick={() => setEditingUser(null)}
                  type="button"
                >
                  Cancel
                </button>
              </footer>
            </form>
          </dialog>
        )}
      </main>
    </div>
  );
}
