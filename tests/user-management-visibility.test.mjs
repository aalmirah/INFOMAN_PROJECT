import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";

const require = createRequire(import.meta.url);
const profiles = [
  { id: "user-1", role: "user", first_name: "Regular" },
  { id: "user-2", role: "user", first_name: "Other" },
  { id: "admin", role: "admin", first_name: "Admin" },
  { id: "superadmin", role: "superadmin", first_name: "Superadmin" },
].map((profile) => ({
  last_name: "Test",
  email: `${profile.id}@example.invalid`,
  approval_status: "approved",
  is_active: true,
  is_blocked: false,
  must_change_password: false,
  created_at: "2026-01-01T00:00:00Z",
  ...profile,
}));
let nextRightId = 1;
const rightsModules = [
  ["CUSTOMER", "Customer", 2],
  ["PRODUCT", "Product", 6],
  ["HR", "Human Resources", 13],
  ["SALES", "Sales", 7],
  ["REPORTS", "Reports", 7],
].map(([code, name, count]) => {
  const accessId = nextRightId++;
  return {
    code,
    name,
    access: { id: accessId, label: "Module Access" },
    rights: Array.from({ length: count }, () => {
      const id = nextRightId++;
      return { id, label: `Right ${id}` };
    }),
  };
});

function loadHandler(role, directory = profiles) {
  const source = fs.readFileSync(
    fileURLToPath(new URL("../app/api/user-management/route.ts", import.meta.url)),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};

  function createQuery() {
    let rows = directory;
    return {
      select() {
        return this;
      },
      order() {
        return this;
      },
      eq(column, value) {
        rows = rows.filter((row) => row[column] === value);
        return this;
      },
      in(column, values) {
        rows = rows.filter((row) => values.includes(row[column]));
        return this;
      },
      neq(column, value) {
        rows = rows.filter((row) => row[column] !== value);
        return this;
      },
      or(value) {
        const search = value.match(/^first_name\.ilike\.\*(.*?)\*/)?.[1];
        assert.ok(search);
        rows = rows.filter((row) =>
          [row.first_name, row.last_name, row.email].some((field) =>
            field.toLowerCase().includes(search.toLowerCase()),
          ),
        );
        return this;
      },
      async range(from, to) {
        return { data: rows.slice(from, to + 1), count: rows.length, error: null };
      },
    };
  }

  const dependencies = {
    "@/lib/supabase/admin": {
      getSupabaseAdminClient: () => ({ from: () => createQuery() }),
    },
    "@/lib/auth/user-management": {
      getUserManagementActor: async () => ({ actor: { id: "actor", role } }),
    },
    "@/lib/auth/superadmin": {
      isLastActiveSuperadmin: async () => false,
    },
    "@/lib/user-management/request": {},
  };
  vm.runInNewContext(compiled, {
    exports,
    require: (name) => {
      if (!Object.hasOwn(dependencies, name)) {
        throw new Error(`Unexpected dependency: ${name}`);
      }
      return dependencies[name];
    },
    Response,
    URL,
    console,
    process,
  });
  return exports.GET;
}

function loadUserManagementComponent() {
  const rightsLibrarySource = fs.readFileSync(
    fileURLToPath(new URL("../lib/user-management/rights.ts", import.meta.url)),
    "utf8",
  );
  const rightsDialogSource = fs.readFileSync(
    fileURLToPath(new URL("../components/user-management/rights-dialog.tsx", import.meta.url)),
    "utf8",
  );
  const permissionsSource = fs.readFileSync(
    fileURLToPath(new URL("../lib/user-management/permissions.ts", import.meta.url)),
    "utf8",
  );
  const componentSource = fs.readFileSync(
    fileURLToPath(new URL("../components/user-management/user-management.tsx", import.meta.url)),
    "utf8",
  );
  const compilerOptions = {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2017,
  };
  const rightsLibrary = {};
  const rightsDialog = {};
  const permissions = {};
  const component = {};
  const compile = (source, exports, dependencies = {}) => {
    const compiled = ts.transpileModule(source, { compilerOptions }).outputText;
    vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(
      exports,
      (name) => Object.hasOwn(dependencies, name)
        ? dependencies[name]
        : require(name),
    );
  };

  compile(rightsLibrarySource, rightsLibrary);
  compile(rightsDialogSource, rightsDialog, {
    "@/lib/user-management/rights": rightsLibrary,
  });
  compile(permissionsSource, permissions);
  compile(componentSource, component, {
    "@/lib/user-management/permissions": permissions,
    "@/components/user-management/rights-dialog": rightsDialog,
    "next/navigation": { useRouter: () => ({ refresh() {}, replace() {} }) },
  });
  return component.default;
}

async function list(get, query = "") {
  const response = await get(new Request(`http://localhost/api/user-management${query}`));
  return { status: response.status, body: await response.json() };
}

async function renderUserManagement(
  t,
  user,
  {
    actorRole = "admin",
    deferListRefresh = false,
    unblockedStatus = "active",
    pendingAccounts = [],
  } = {},
) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  dom.window.confirm = () => true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  let listFetchCount = 0;
  let pendingFetchCount = 0;
  const rightsSaveCalls = [];
  let releaseListRefresh;
  const deferredListRefresh = new Promise((resolve) => {
    releaseListRefresh = resolve;
  });
  const makeListResponse = () => Response.json({
      users: [{ ...user }],
      actorRole,
      actorId: actorRole,
      actorIsLastActiveSuperadmin: false,
      rightsEnabled: true,
      page: 1,
      pageSize: 25,
      total: 1,
      totalPages: 1,
    });
  globalThis.fetch = async (url, init = {}) => {
    const requestUrl = String(url);
    if (requestUrl.endsWith("/rights")) {
      if (init.method === "PUT") {
        rightsSaveCalls.push(JSON.parse(init.body));
        return Response.json({ changed: 2 });
      }
      return Response.json({ modules: rightsModules, selected: [1, 3] });
    }
    if (requestUrl === "/api/superadmin/pending") {
      pendingFetchCount += 1;
      return Response.json({ pending: pendingAccounts });
    }
    if (requestUrl.startsWith("/api/user-management/") && init.method === "PATCH") {
      const { isBlocked } = JSON.parse(init.body);
      user.accountStatus = isBlocked ? "blocked" : unblockedStatus;
      return Response.json({ success: true, status: user.accountStatus });
    }
    listFetchCount += 1;
    if (deferListRefresh && listFetchCount > 1) return deferredListRefresh;
    return makeListResponse();
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.querySelector("main"));
  t.after(async () => {
    releaseListRefresh(makeListResponse());
    await act(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      root.unmount();
    });
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
    globalThis.fetch = oldFetch;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  });

  const UserManagement = loadUserManagementComponent();
  await act(async () => {
    root.render(React.createElement(UserManagement, { sidebar: null }));
  });
  return {
    document: dom.window.document,
    get listFetchCount() { return listFetchCount; },
    get pendingFetchCount() { return pendingFetchCount; },
    rightsSaveCalls,
    resolveListRefresh() { releaseListRefresh(makeListResponse()); },
  };
}

test("blocked User Rights action opens the assigned modules and rights checklist", async (t) => {
  const { document } = await renderUserManagement(t, {
    id: "blocked-user",
    firstName: "Blocked",
    lastName: "User",
    email: "blocked@example.invalid",
    role: "user",
    accountStatus: "blocked",
    rightsEligible: true,
    createdAt: "2026-01-01T00:00:00Z",
  });
  const actions = [...document.querySelectorAll(".um-actions button")]
    .map((button) => button.textContent.trim());
  assert.deepEqual(actions, ["Unblock", "Rights", "Edit"]);

  const rightsButton = [...document.querySelectorAll(".um-actions button")]
    .find((button) => button.textContent.trim() === "Rights");
  assert.ok(rightsButton);
  await act(async () => {
    rightsButton.click();
    await new Promise((resolve) => setImmediate(resolve));
  });

  assert.equal(document.querySelector("#um-rights-title").textContent, "Rights — Blocked User");
  assert.equal(document.querySelector("#um-rights-email").textContent, "blocked@example.invalid");
  assert.deepEqual(
    [...document.querySelectorAll(".um-rights-module strong")]
      .map((module) => module.textContent),
    ["Customer", "Product", "Human Resources", "Sales", "Reports"],
  );
  const assignedRights = [...document.querySelectorAll(".um-rights-options input[type=checkbox]")];
  assert.equal(assignedRights.length, 35);
  assert.equal(assignedRights[0].checked, false);
  assert.equal(assignedRights[1].checked, true);
});

test("unblocked manageable User actions appear in the required order", async (t) => {
  const { document } = await renderUserManagement(t, {
    id: "active-user",
    firstName: "Active",
    lastName: "User",
    email: "active@example.invalid",
    role: "user",
    accountStatus: "active",
    rightsEligible: true,
    createdAt: "2026-01-01T00:00:00Z",
  });
  const actions = [...document.querySelectorAll(".um-actions button")]
    .map((button) => button.textContent.trim());
  assert.deepEqual(actions, ["Block", "Rights", "Edit"]);
});

async function assertRightsCanBeSaved(t, actorRole) {
  const rendered = await renderUserManagement(t, {
    id: `${actorRole}-target-user`,
    firstName: "Target",
    lastName: "User",
    email: "target@example.invalid",
    role: "user",
    accountStatus: "active",
    rightsEligible: true,
    createdAt: "2026-01-01T00:00:00Z",
  }, { actorRole });
  const { document } = rendered;
  const rightsButton = [...document.querySelectorAll(".um-actions button")]
    .find((button) => button.textContent.trim() === "Rights");
  assert.ok(rightsButton, `${actorRole} should see Rights for an eligible User`);

  await act(async () => {
    rightsButton.click();
    await new Promise((resolve) => setImmediate(resolve));
  });
  const checkboxes = [...document.querySelectorAll(".um-rights-options input[type=checkbox]")];
  await act(async () => checkboxes[0].click());
  await act(async () => checkboxes[1].click());
  await act(async () => {
    [...document.querySelectorAll(".um-rights-footer button")]
      .find((button) => button.textContent.trim() === "Save Rights")
      .click();
    await new Promise((resolve) => setImmediate(resolve));
  });

  assert.deepEqual(rendered.rightsSaveCalls[0].expected, [1, 3]);
  assert.deepEqual([...rendered.rightsSaveCalls[0].selected].sort((a, b) => a - b), [1, 2]);
  assert.match(document.body.textContent, /Rights saved\./);
}

test("Admin can edit and save rights for a regular User", async (t) => {
  await assertRightsCanBeSaved(t, "admin");
});

test("Superadmin can edit and save rights for a regular User", async (t) => {
  await assertRightsCanBeSaved(t, "superadmin");
});

test("Add User opens the shared modal with a User-only role and pending status", async (t) => {
  const { document } = await renderUserManagement(t, {
    id: "active-user",
    firstName: "Active",
    lastName: "User",
    email: "active@example.invalid",
    role: "user",
    accountStatus: "active",
    rightsEligible: true,
    createdAt: "2026-01-01T00:00:00Z",
  });
  const addButton = document.querySelector(".app-header button");
  assert.equal(addButton.textContent.trim(), "+ Add User");
  assert.ok(addButton.classList.contains("customer-add-button"));

  await act(async () => {
    addButton.click();
    await new Promise((resolve) => setImmediate(resolve));
  });

  const dialog = document.querySelector('dialog[aria-labelledby="um-add-title"]');
  assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector("h2").textContent, "Add User");
  assert.equal(dialog.querySelector(".um-account-dialog-header p").textContent, "Account details");
  assert.deepEqual(
    [...dialog.querySelectorAll(".um-account-dialog-content label > span")]
      .map((label) => label.textContent),
    ["First Name", "Last Name", "Email", "Role", "Status"],
  );
  assert.deepEqual(
    [...dialog.querySelectorAll("select")[0].options].map((option) => option.value),
    ["user"],
  );
  assert.equal(dialog.querySelectorAll("select")[1].value, "pending");
  assert.equal(dialog.querySelectorAll("select")[1].disabled, true);
  assert.equal(dialog.querySelector('input[type="email"]').readOnly, false);
  assert.deepEqual(
    [...dialog.querySelectorAll(".um-account-dialog-footer button")]
      .map((button) => button.textContent.trim()),
    ["Save User", "Cancel"],
  );
});

test("Edit User uses the shared modal and retains Superadmin role and status options", async (t) => {
  const { document } = await renderUserManagement(t, {
    id: "active-user",
    firstName: "Active",
    lastName: "User",
    email: "active@example.invalid",
    role: "user",
    accountStatus: "active",
    rightsEligible: true,
    createdAt: "2026-01-01T00:00:00Z",
  }, { actorRole: "superadmin" });
  const editButton = [...document.querySelectorAll(".um-actions button")]
    .find((button) => button.textContent.trim() === "Edit");
  assert.ok(editButton);

  await act(async () => {
    editButton.click();
    await new Promise((resolve) => setImmediate(resolve));
  });

  const dialog = document.querySelector('dialog[aria-labelledby="um-edit-title"]');
  assert.equal(dialog.open, true);
  assert.equal(dialog.querySelector("h2").textContent, "Edit User");
  assert.equal(dialog.querySelector(".um-account-dialog-header p").textContent, "Account details");
  assert.deepEqual(
    [...dialog.querySelectorAll(".um-account-dialog-content label > span")]
      .map((label) => label.textContent),
    ["First Name", "Last Name", "Email", "Role", "Status"],
  );
  assert.equal(dialog.querySelector('input[type="email"]').readOnly, true);
  assert.deepEqual(
    [...dialog.querySelectorAll("select")[0].options].map((option) => option.value),
    ["superadmin", "admin", "user"],
  );
  assert.deepEqual(
    [...dialog.querySelectorAll("select")[1].options].map((option) => option.value),
    ["active", "inactive", "blocked", "rejected"],
  );
});

async function assertBlockToggleRefresh(
  t,
  { initialStatus, actionLabel, expectedStatus, expectedStatusLabel, expectedAction, unblockedStatus },
) {
  const user = {
    id: "toggle-user",
    firstName: "Toggle",
    lastName: "User",
    email: "toggle@example.invalid",
    role: "user",
    accountStatus: initialStatus,
    rightsEligible: initialStatus === "active" ||
      (initialStatus === "blocked" && unblockedStatus === "active"),
    createdAt: "2026-01-01T00:00:00Z",
  };
  const rendered = await renderUserManagement(t, user, {
    deferListRefresh: true,
    unblockedStatus,
  });
  const { document } = rendered;
  const actionButton = [...document.querySelectorAll(".um-actions button")]
    .find((button) => button.textContent.trim() === actionLabel);
  assert.ok(actionButton, `${actionLabel} button should be rendered`);

  await act(async () => {
    actionButton.click();
    await new Promise((resolve) => setImmediate(resolve));
  });

  assert.equal(
    document.querySelector(".status-badge").textContent.trim(),
    expectedStatusLabel,
    document.body.textContent,
  );
  assert.equal(
    [...document.querySelectorAll(".um-actions button")][0].textContent.trim(),
    expectedAction,
  );
  assert.equal(rendered.listFetchCount, 2, "the canonical directory should also refresh");

  await act(async () => {
    rendered.resolveListRefresh();
    await new Promise((resolve) => setImmediate(resolve));
  });
  assert.equal(document.querySelector(".status-badge").textContent.trim(), expectedStatusLabel);
  assert.equal(user.accountStatus, expectedStatus);
}

test("Block immediately updates the directory while its refresh is pending", async (t) => {
  await assertBlockToggleRefresh(t, {
    initialStatus: "active",
    actionLabel: "Block",
    expectedStatus: "blocked",
    expectedStatusLabel: "Blocked",
    expectedAction: "Unblock",
  });
});

test("Unblock immediately updates the directory while its refresh is pending", async (t) => {
  await assertBlockToggleRefresh(t, {
    initialStatus: "blocked",
    actionLabel: "Unblock",
    expectedStatus: "active",
    expectedStatusLabel: "Active",
    expectedAction: "Block",
  });
});

test("Unblock preserves the API's mapped status for a disapproved account", async (t) => {
  await assertBlockToggleRefresh(t, {
    initialStatus: "blocked",
    actionLabel: "Unblock",
    expectedStatus: "rejected",
    expectedStatusLabel: "Disapproved",
    expectedAction: "Block",
    unblockedStatus: "rejected",
  });
});

const pendingAccounts = [{
    id: "pending-user",
    firstName: "Pending",
    lastName: "Person",
    email: "pending@example.invalid",
    createdAt: "2026-01-01T00:00:00Z",
  }];

async function assertPendingApprovalsVisible(t, actorRole) {
  const rendered = await renderUserManagement(t, {
    id: "active-user",
    firstName: "Active",
    lastName: "User",
    email: "active@example.invalid",
    role: "user",
    accountStatus: "active",
    rightsEligible: true,
    createdAt: "2026-01-01T00:00:00Z",
  }, { actorRole, pendingAccounts });
  await act(async () => new Promise((resolve) => setImmediate(resolve)));
  assert.ok(rendered.document.querySelector("#um-pending-title"));
  assert.ok(rendered.pendingFetchCount >= 1);
  const pendingActions = [...rendered.document.querySelectorAll(".um-pending .um-actions button")]
    .map((button) => button.textContent.trim());
  assert.deepEqual(pendingActions, ["Approve", "Reject"]);
}

test("Admin can view and act on pending User approvals", async (t) => {
  await assertPendingApprovalsVisible(t, "admin");
});

test("Superadmin can view and act on pending User approvals", async (t) => {
  await assertPendingApprovalsVisible(t, "superadmin");
});

test("Admin cannot manage Admin accounts in the directory", async (t) => {
  const { document } = await renderUserManagement(t, {
    id: "target-admin",
    firstName: "Target",
    lastName: "Account",
    email: "target@example.invalid",
    role: "admin",
    accountStatus: "active",
    rightsEligible: false,
    createdAt: "2026-01-01T00:00:00Z",
  }, { actorRole: "admin" });
  assert.deepEqual(
    [...document.querySelectorAll(".um-actions button")].map((button) =>
      button.textContent.trim()),
    [],
  );
  assert.ok(document.querySelector('[aria-label="No actions available"]'));
});

test("Admin cannot manage Superadmin accounts in the directory", async (t) => {
  const { document } = await renderUserManagement(t, {
    id: "target-superadmin",
    firstName: "Target",
    lastName: "Account",
    email: "target@example.invalid",
    role: "superadmin",
    accountStatus: "active",
    rightsEligible: false,
    createdAt: "2026-01-01T00:00:00Z",
  }, { actorRole: "admin" });
  assert.deepEqual(
    [...document.querySelectorAll(".um-actions button")].map((button) =>
      button.textContent.trim()),
    [],
  );
  assert.ok(document.querySelector('[aria-label="No actions available"]'));
});

async function assertSuperadminCanManageTarget(t, role) {
  const { document } = await renderUserManagement(t, {
    id: `target-${role}`,
    firstName: "Target",
    lastName: "Account",
    email: "target@example.invalid",
    role,
    accountStatus: "active",
    rightsEligible: false,
    createdAt: "2026-01-01T00:00:00Z",
  }, { actorRole: "superadmin" });
  assert.deepEqual(
    [...document.querySelectorAll(".um-actions button")].map((button) =>
      button.textContent.trim()),
    ["Block", "Edit"],
  );
}

test("Superadmin can manage Admin accounts in the directory", async (t) => {
  await assertSuperadminCanManageTarget(t, "admin");
});

test("Superadmin can manage other Superadmin accounts in the directory", async (t) => {
  await assertSuperadminCanManageTarget(t, "superadmin");
});

test("Admin all-list includes Admin accounts while User filter remains restricted", async () => {
  const get = loadHandler("admin");
  const all = await list(get);
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.users.map((user) => user.id), [
    "user-1", "user-2", "admin",
  ]);
  assert.equal(all.body.total, 3);

  const users = await list(get, "?role=user");
  assert.equal(users.status, 200);
  assert.deepEqual(users.body.users.map((user) => user.id), ["user-1", "user-2"]);
  assert.equal(users.body.total, 2);

  const search = await list(get, "?search=Admin");
  assert.equal(search.status, 200);
  assert.deepEqual(search.body.users.map((user) => user.id), ["admin"]);
  assert.equal(search.body.total, 1);
});

test("Admin cannot request Admin or Superadmin role filters", async () => {
  const get = loadHandler("admin");
  for (const role of ["admin", "superadmin"]) {
    const result = await list(get, `?role=${role}`);
    assert.equal(result.status, 403);
    assert.equal(result.body.error, "You cannot view that role.");
  }
});

test("Pending profiles stay out of the user directory", async () => {
  const pending = { ...profiles[0], id: "pending-user", approval_status: "pending" };
  const get = loadHandler("superadmin", [...profiles, pending]);

  const allUsers = await list(get);
  assert.equal(allUsers.status, 200);
  assert.equal(allUsers.body.total, profiles.length);
  assert.equal(
    allUsers.body.users.some((user) => user.id === pending.id),
    false,
  );

  const pendingFilter = await list(get, "?status=pending");
  assert.equal(pendingFilter.status, 200);
  assert.equal(pendingFilter.body.total, 0);
  assert.deepEqual(pendingFilter.body.users, []);
});

test("password setup does not restrict Rights eligibility or change displayed status", async () => {
  const directory = [{ ...profiles[0], must_change_password: true }];
  const result = await list(loadHandler("admin", directory));
  assert.equal(result.body.users[0].accountStatus, "active");
  assert.equal(result.body.users[0].rightsEligible, true);
});

test("rights eligibility includes eligible blocked Users and excludes ineligible accounts", async () => {
  const directory = [
    { ...profiles[0], id: "active-user" },
    { ...profiles[0], id: "blocked-user", is_blocked: true },
    { ...profiles[0], id: "inactive-user", is_active: false },
    { ...profiles[0], id: "rejected-user", approval_status: "rejected" },
    { ...profiles[0], id: "password-user", must_change_password: true },
    { ...profiles[2], id: "admin-user" },
  ];
  const result = await list(loadHandler("superadmin", directory));
  assert.equal(result.status, 200);
  assert.deepEqual(
    Object.fromEntries(result.body.users.map((user) => [user.id, user.rightsEligible])),
    {
      "active-user": true,
      "blocked-user": true,
      "inactive-user": false,
      "rejected-user": false,
      "password-user": true,
      "admin-user": false,
    },
  );
});

test("Admin pagination includes Admin accounts but excludes Superadmins", async () => {
  const directory = [
    profiles[2],
    ...Array.from({ length: 26 }, (_, index) => ({
      ...profiles[0],
      id: `user-${index + 1}`,
    })),
    profiles[3],
  ];
  const result = await list(loadHandler("admin", directory), "?page=2");
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 27);
  assert.equal(result.body.totalPages, 2);
  assert.deepEqual(result.body.users.map((user) => user.id), ["user-25", "user-26"]);
});

test("Superadmin retains access to all directory roles", async () => {
  const get = loadHandler("superadmin");
  const all = await list(get);
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.users.map((user) => user.id), [
    "user-1", "user-2", "admin", "superadmin",
  ]);
  assert.equal(all.body.total, 4);

  const admins = await list(get, "?role=admin");
  assert.equal(admins.status, 200);
  assert.deepEqual(admins.body.users.map((user) => user.id), ["admin"]);
});
