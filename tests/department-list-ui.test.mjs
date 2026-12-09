import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const source = fs.readFileSync(
  fileURLToPath(new URL("../components/human-resources/department-management.tsx", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2017,
  },
}).outputText;
const jobSource = fs.readFileSync(
  fileURLToPath(new URL("../components/human-resources/job-management.tsx", import.meta.url)),
  "utf8",
);
const compiledJob = ts.transpileModule(jobSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2017,
  },
}).outputText;
const jobExports = {};
vm.runInThisContext(`(function(exports, require) { ${compiledJob}\n})`)(jobExports, require);
const exports = {};
vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(
  exports,
  (name) => name === "@/components/human-resources/job-management"
    ? { default: jobExports.default }
    : name === "@/components/human-resources/employee-management"
      ? { default: () => null }
    : require(name),
);
const DepartmentManagement = exports.default;

const initialRows = [
  { deptcode: "ACT", deptname: "Engineering", is_deleted: false, stamp: "ADD Alex Admin 2026-12-01 09:00 AM" },
  { deptcode: "BR1", deptname: "Old Department", is_deleted: true, stamp: "DELETE Alex Admin 2026-12-02 09:00 AM" },
];

function responseFor(role, rows, status) {
  const permissions = {
    canAdd: true,
    canEdit: true,
    canDelete: true,
    showAdminColumns: role !== "user",
  };
  const departments = rows.map((row) => {
    const actions = row.is_deleted === false
      ? ["edit", "delete"]
      : ["restore"];
    return role === "user"
      ? { deptcode: row.deptcode, deptname: row.deptname, actions }
      : { ...row, actions };
  });
  return Response.json({
    departments,
    status,
    statusCounts: { all: rows.length, active: 1, inactive: rows.length - 1 },
    permissions,
  });
}

async function setup(t, fetchHandler) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.fetch = fetchHandler;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.querySelector("main"));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
    globalThis.fetch = oldFetch;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  });
  await act(async () => root.render(React.createElement(DepartmentManagement)));
  return dom.window.document;
}

function button(document, text) {
  const result = [...document.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === text);
  assert.ok(result, `Missing button: ${text}`);
  return result;
}

function setValue(input, value) {
  const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps$"));
  assert.ok(propsKey, "React input props are attached");
  input[propsKey].onChange({ target: { value } });
}

function submitForm(document) {
  document.querySelector(".customer-dialog form").dispatchEvent(
    new document.defaultView.Event("submit", { bubbles: true, cancelable: true }),
  );
}

test("Department UI renders role-specific columns and internal HR tabs", async (t) => {
  const adminDocument = await setup(
    t,
    async (input) => responseFor(
      "admin",
      initialRows.filter((row) => {
        const status = new URL(input, "http://localhost").searchParams.get("status") ?? "all";
        return status === "all" ||
          (status === "active" ? row.is_deleted === false : row.is_deleted === true);
      }),
      new URL(input, "http://localhost").searchParams.get("status") ?? "all",
    ),
  );
  assert.deepEqual(
    [...adminDocument.querySelectorAll("thead th")].map((th) => th.textContent),
    ["Department Code", "Department Name", "Status", "Stamp", "Actions"],
  );
  assert.equal(
    adminDocument.querySelector('input[type="search"]').placeholder,
    "Search by code or name...",
  );
  assert.deepEqual(
    [...adminDocument.querySelector("tbody tr").cells].map((cell) => cell.dataset.label),
    ["Department Code", "Department Name", "Status", "Stamp", "Actions"],
  );
  assert.equal(
    adminDocument.querySelector("tbody tr td:first-child .record-identifier").textContent,
    initialRows[0].deptcode,
  );
  assert.deepEqual(
    [...adminDocument.querySelectorAll(".hr-section-tabs [role=tab]")].map((tab) => tab.textContent.trim()),
    ["Employees", "Jobs", "Departments"],
  );
  assert.deepEqual(
    [...adminDocument.querySelectorAll(".customer-status-tabs [role=tab]")].map((tab) => tab.textContent.trim()),
    ["Active (1)", "Inactive (1)", "All (2)"],
  );
});

test("User Department table omits Status and Stamp and HR tabs stay internal", async (t) => {
  const userDocument = await setup(
    t,
    async (input) => {
      if (new URL(input, "http://localhost").pathname === "/api/jobs") {
        return Response.json({
          jobs: [{ jobcode: "J001", jobdesc: "Engineer", actions: [] }],
          status: "active",
          statusCounts: null,
          permissions: {
            canAdd: false,
            canEdit: false,
            canDelete: false,
            showAdminColumns: false,
          },
        });
      }
      return responseFor(
        "user",
        initialRows.filter((row) => {
          const status = new URL(input, "http://localhost").searchParams.get("status") ?? "active";
          return status === "all" ||
            (status === "active" ? row.is_deleted === false : row.is_deleted === true);
        }),
        new URL(input, "http://localhost").searchParams.get("status") ?? "active",
      );
    },
  );
  assert.deepEqual(
    [...userDocument.querySelectorAll("thead th")].map((th) => th.textContent),
    ["Department Code", "Department Name", "Actions"],
  );
  assert.deepEqual(
    [...userDocument.querySelector("tbody tr").cells].map((cell) => cell.dataset.label),
    ["Department Code", "Department Name", "Actions"],
  );
  assert.equal(userDocument.querySelector("thead").textContent.includes("Status"), false);
  assert.equal(userDocument.querySelector("thead").textContent.includes("Stamp"), false);
  assert.equal(userDocument.querySelector("tbody").textContent.includes("ADD"), false);
  assert.deepEqual(
    [...userDocument.querySelectorAll(".hr-section-tabs [role=tab]")].map((tab) => tab.textContent.trim()),
    ["Employees", "Jobs", "Departments"],
  );
  await act(async () => button(userDocument, "Jobs").click());
  assert.equal(userDocument.querySelector('[role="tabpanel"] h2').textContent, "Jobs");
  assert.equal(
    userDocument.querySelector('[role="tabpanel"] tbody tr td .record-identifier').textContent,
    "J001",
  );
});

test("Add Department accepts 20-character names and prevents duplicate submissions", async (t) => {
  let resolveSave;
  const pendingSave = new Promise((resolve) => { resolveSave = resolve; });
  const calls = [];
  const document = await setup(t, async (_url, options) => {
    if (!options.method) return responseFor("admin", initialRows, "all");
    calls.push({ method: options.method, body: JSON.parse(options.body) });
    return pendingSave;
  });

  await act(async () => button(document, "+ Add Department").click());
  const fields = document.querySelectorAll(".customer-form-field input");
  assert.equal(fields[0].maxLength, 3);
  assert.equal(fields[1].maxLength, 20);
  assert.equal(fields[1].placeholder, "Enter department name");
  assert.equal(fields[1].required, true);
  const maximumName = "A".repeat(20);
  await act(async () => {
    setValue(fields[0], "PAY");
    setValue(fields[1], maximumName);
  });
  await act(async () => {
    submitForm(document);
    await Promise.resolve();
  });
  assert.equal(button(document, "Saving...").disabled, true);
  await act(async () => {
    submitForm(document);
    await Promise.resolve();
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    method: "POST",
    body: { deptcode: "PAY", deptname: maximumName },
  });

  await act(async () => {
    resolveSave(Response.json({ success: true }, { status: 201 }));
    await pendingSave;
  });
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.match(document.querySelector('[role="status"]').textContent, /added successfully/i);
});

test("Department form rejects over-limit code/name and empty names without sending requests", async (t) => {
  let mutationCalls = 0;
  const document = await setup(t, async (_url, options) => {
    if (options.method) mutationCalls += 1;
    return responseFor("admin", initialRows, "all");
  });
  await act(async () => button(document, "+ Add Department").click());
  const [code, name] = document.querySelectorAll(".customer-form-field input");
  await act(async () => {
    setValue(code, "LONG");
    setValue(name, "Operations");
  });
  await act(async () => submitForm(document));
  assert.match(document.querySelector('[role="alert"]').textContent, /3 characters/i);
  assert.equal(mutationCalls, 0);

  await act(async () => {
    setValue(code, "TMP");
    setValue(name, "  ");
  });
  await act(async () => submitForm(document));
  assert.match(document.querySelector('[role="alert"]').textContent, /required/i);
  assert.equal(mutationCalls, 0);

  await act(async () => {
    setValue(code, "TMP");
    setValue(name, "A".repeat(21));
  });
  await act(async () => submitForm(document));
  assert.match(document.querySelector('[role="alert"]').textContent, /20 characters/i);
  assert.equal(mutationCalls, 0);
});

test("Edit, Delete, and Restore use the expected API operations and confirmation dialogs", async (t) => {
  const rows = initialRows.map((row) => ({ ...row }));
  const calls = [];
  const document = await setup(t, async (input, options) => {
    if (!options.method) {
      const params = new URL(input, "http://localhost").searchParams;
      const status = params.get("status") ?? "all";
      const search = params.get("search") ?? "";
      const selected = rows.filter((row) =>
        (status === "all" ||
          (status === "active" ? row.is_deleted === false : row.is_deleted === true)) &&
        (!search || row.deptcode.toLowerCase().includes(search.toLowerCase()) ||
          row.deptname.toLowerCase().includes(search.toLowerCase())),
      );
      return responseFor("admin", selected, status);
    }

    const body = JSON.parse(options.body);
    calls.push({ method: options.method, body });
    const row = rows.find((item) => item.deptcode === body.deptcode);
    if (body.action === "edit") row.deptname = body.deptname;
    if (body.action === "delete") row.is_deleted = true;
    if (body.action === "restore") row.is_deleted = false;
    row.stamp = `${body.action.toUpperCase()} Alex Admin 2026-12-07 01:00 PM`;
    return Response.json({ success: true });
  });

  await act(async () => button(document, "Edit").click());
  const nameInput = document.querySelectorAll(".customer-form-field input")[1];
  await act(async () => setValue(nameInput, "Updated Department"));
  await act(async () => submitForm(document));
  assert.deepEqual(calls[0], {
    method: "PATCH",
    body: { action: "edit", deptcode: "ACT", deptname: "Updated Department" },
  });

  let activeRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].querySelector(".department-cell-value").textContent === "ACT");
  await act(async () => button(activeRow, "Delete").click());
  let confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Delete");
  assert.match(confirmation.textContent, /delete this department.*marked inactive/i);
  assert.equal(
    confirmation.querySelector(".customer-confirmation-icon").classList.contains("is-danger"),
    true,
  );
  assert.deepEqual(
    [...confirmation.querySelectorAll("button")].map((item) => item.textContent.trim()),
    ["Cancel", "Delete"],
  );
  await act(async () => button(confirmation, "Delete").click());
  await act(async () => Promise.resolve());
  assert.deepEqual(calls[1], {
    method: "PATCH",
    body: { action: "delete", deptcode: "ACT" },
  });

  const inactiveRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].querySelector(".department-cell-value").textContent === "ACT");
  assert.equal(inactiveRow.querySelector(".customer-status-badge").textContent, "Inactive");
  await act(async () => button(inactiveRow, "Restore").click());
  confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Restore");
  assert.match(confirmation.textContent, /restore this department/i);
  assert.equal(
    confirmation.querySelector(".customer-confirmation-icon").classList.contains("is-danger"),
    false,
  );
  assert.deepEqual(
    [...confirmation.querySelectorAll("button")].map((item) => item.textContent.trim()),
    ["Cancel", "Restore"],
  );
  await act(async () => button(confirmation, "Restore").click());
  await act(async () => Promise.resolve());
  assert.deepEqual(calls[2], {
    method: "PATCH",
    body: { action: "restore", deptcode: "ACT" },
  });
  activeRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].querySelector(".department-cell-value").textContent === "ACT");
  assert.equal(activeRow.querySelector(".customer-status-badge").textContent, "Active");
});
