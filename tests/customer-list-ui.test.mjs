import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = fs.readFileSync(
  fileURLToPath(new URL("../components/customers/customer-list.tsx", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2017,
  },
}).outputText;
const exports = {};
vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(
  exports,
  (name) => require(name),
);
const CustomerList = exports.default;

const customers = [
  { custno: "C0001", custname: "Globus Medical", address: "Main Street", payterm: "30D", stamp: "Added", is_deleted: false },
  { custno: "C0002", custname: "Inactive Customer", address: "Old Street", payterm: "COD", stamp: "Deleted", is_deleted: true },
];

const permissions = {
  canAdd: true,
  canEdit: true,
  canDelete: true,
  showAdminColumns: true,
};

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
  await act(async () => {
    root.render(React.createElement(CustomerList));
  });
  return dom.window.document;
}

function listResponse(rows = customers, responsePermissions = permissions) {
  return Response.json({
    customers: rows,
    status: "all",
    statusCounts: {
      all: rows.length,
      active: rows.filter((customer) => !customer.is_deleted).length,
      inactive: rows.filter((customer) => customer.is_deleted).length,
    },
    permissions: responsePermissions,
  });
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
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
}

test("Customer Module Access keeps search available without showing CRUD actions", async (t) => {
  const document = await setup(t, async () => listResponse(customers, {
    canAdd: false,
    canEdit: false,
    canDelete: false,
    showAdminColumns: false,
  }));
  const search = document.querySelector('input[type="search"]');
  assert.ok(search);
  assert.equal(search.disabled, false);
  await act(async () => setValue(search, "Globus"));
  assert.equal(search.value, "Globus");

  const buttonLabels = [...document.querySelectorAll("button")]
    .map((item) => item.textContent.trim());
  assert.equal(buttonLabels.includes("+ Add Customer"), false);
  assert.equal(buttonLabels.includes("Edit"), false);
  assert.equal(buttonLabels.includes("Delete"), false);
});

test("Add Customer submits once and refreshes the list with mutations enabled", async (t) => {
  let resolveSave;
  const pendingSave = new Promise((resolve) => { resolveSave = resolve; });
  const calls = [];
  const document = await setup(t, async (url, options) => {
    if (!options.method) return listResponse();
    calls.push({ method: options.method, body: JSON.parse(options.body) });
    return pendingSave;
  });

  assert.equal(button(document, "+ Add Customer").disabled, false);
  assert.equal(button(document, "Delete").disabled, false);
  assert.equal(button(document, "Restore").disabled, false);
  await act(async () => button(document, "+ Add Customer").click());
  const formOverlay = document.querySelector(".customer-modal-layer");
  const formBackdrop = document.querySelector(".customer-modal-backdrop");
  assert.ok(formOverlay);
  assert.ok(formBackdrop);
  assert.equal(formBackdrop.getAttribute("aria-hidden"), "true");
  assert.equal(formOverlay.contains(document.activeElement), true);
  button(document, "+ Add Customer").focus();
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  assert.equal(formOverlay.contains(document.activeElement), true);
  assert.equal(document.querySelector("#customer-dialog-title").textContent, "Add Customer");

  const fields = document.querySelectorAll(".customer-form-field input");
  const paymentTerms = fields[3];
  assert.equal(fields[0].placeholder, "e.g. C0001");
  assert.equal(fields[1].getAttribute("maxLength"), null);
  assert.equal(fields[1].required, true);
  assert.equal(paymentTerms.required, true);
  assert.equal(paymentTerms.value, "");
  assert.equal(paymentTerms.type, "text");
  assert.equal(paymentTerms.maxLength, 3);
  assert.equal(paymentTerms.placeholder, "e.g. COD, 30D, 45D");
  const longCustomerName = "North American Advanced Biomedical Solutions";
  await act(async () => {
    setValue(fields[0], "C0003");
    setValue(fields[1], longCustomerName);
    setValue(fields[2], "New Address");
    setValue(paymentTerms, "60D");
  });

  await act(async () => submitForm(document));
  assert.match(document.querySelector('[role="alert"]').textContent, /COD, 30D, or 45D/);
  assert.equal(calls.length, 0);

  await act(async () => {
    setValue(paymentTerms, "30D");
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
    body: {
      custno: "C0003",
      custname: longCustomerName,
      address: "New Address",
      payterm: "30D",
    },
  });

  await act(async () => {
    resolveSave(Response.json({ success: true }, { status: 201 }));
    await pendingSave;
  });
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.match(document.querySelector('[role="status"]').textContent, /added successfully/i);
});

test("Customer status tabs preserve filtering and search behavior", async (t) => {
  const requests = [];
  const document = await setup(t, async (input) => {
    const params = new URL(input, "http://localhost").searchParams;
    requests.push(new URLSearchParams(params));
    const status = params.get("status") ?? "all";
    const rows = status === "active"
      ? customers.filter((customer) => !customer.is_deleted)
      : status === "inactive"
        ? customers.filter((customer) => customer.is_deleted)
        : customers;
    return listResponse(rows);
  });
  assert.equal(
    document.querySelector('input[type="search"]').placeholder,
    "Search by code or name...",
  );
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  assert.equal(document.querySelector("tbody tr td").classList.contains("record-identifier"), true);
  assert.deepEqual(tabs.map((tab) => tab.textContent.trim()), [
    "Active (1)",
    "Inactive (1)",
    "All (2)",
  ]);
  assert.equal(
    document.querySelector(".customer-status-tabs").classList.contains("customer-status-tabs--segmented"),
    true,
  );

  await act(async () => tabs[1].click());
  const search = document.querySelector('input[type="search"]');
  await act(async () => setValue(search, "Inactive"));
  await act(async () => tabs[2].click());
  await act(async () => tabs[0].click());

  assert.deepEqual(
    requests.map((params) => [
      params.get("status") ?? "all",
      params.get("search"),
    ]),
    [
      ["all", ""],
      ["inactive", ""],
      ["inactive", "Inactive"],
      ["all", "Inactive"],
      ["active", "Inactive"],
    ],
  );
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
});

test("Customer search and status empty states can clear all filters", async (t) => {
  const requests = [];
  const document = await setup(t, async (input) => {
    const params = new URL(input, "http://localhost").searchParams;
    const search = params.get("search") ?? "";
    const status = params.get("status") ?? "all";
    requests.push({ search, status: params.get("status") });
    const rows = customers.filter((customer) => {
      const matchesStatus = status === "active"
        ? !customer.is_deleted
        : status === "inactive"
          ? customer.is_deleted
          : true;
      const matchesSearch = !search ||
        [customer.custno, customer.custname, customer.address]
          .some((value) => value?.toLowerCase().includes(search.toLowerCase()));
      return matchesStatus && matchesSearch;
    });
    return listResponse(rows);
  });

  assert.equal(document.querySelector(".customer-empty-state"), null);
  const search = document.querySelector('input[type="search"]');
  await act(async () => setValue(search, "No such customer"));
  assert.equal(document.querySelector(".customer-empty-state h3").textContent, "No matching records found");
  assert.equal(
    document.querySelector(".customer-empty-state p").textContent,
    "No customers match your current search or filters.",
  );
  assert.ok(document.querySelector(".customer-empty-state-wrap"));
  await act(async () => button(document, "Clear filters").click());
  assert.equal(search.value, "");
  assert.equal(document.querySelector(".customer-empty-state"), null);

  const inactiveTab = [...document.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith("Inactive"));
  await act(async () => inactiveTab.click());
  await act(async () => setValue(search, "Globus"));
  assert.equal(document.querySelector(".customer-empty-state") !== null, true);
  await act(async () => button(document, "Clear filters").click());
  assert.equal(search.value, "");
  assert.equal(document.querySelector(".customer-empty-state"), null);
  assert.equal(
    [...document.querySelectorAll('[role="tab"]')]
      .find((tab) => tab.textContent.startsWith("All"))
      .getAttribute("aria-selected"),
    "true",
  );
  assert.deepEqual(requests.map(({ search: term, status }) => [term, status]), [
    ["", null],
    ["No such customer", null],
    ["", null],
    ["", "inactive"],
    ["Globus", "inactive"],
    ["", null],
  ]);
});

test("Delete and Restore refresh customer status", async (t) => {
  const rows = customers.map((customer) => ({ ...customer }));
  const calls = [];
  const document = await setup(t, async (_url, options) => {
    if (!options.method) return listResponse(rows);
    const body = JSON.parse(options.body);
    calls.push(body);
    const customer = rows.find((row) => row.custno === body.custno);
    customer.is_deleted = body.action === "delete";
    return Response.json({ success: true });
  });

  const activeRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  const deleteButton = [...activeRow.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === "Delete");
  await act(async () => deleteButton.click());
  let confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.ok(confirmation);
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Delete");
  assert.equal(confirmation.contains(document.activeElement), true);
  assert.equal(
    confirmation.querySelector("#customer-confirmation-message").textContent,
    "Are you sure you want to delete this customer?",
  );
  assert.equal(calls.length, 0);

  await act(async () => confirmation.querySelector(".customer-dialog-cancel").click());
  assert.equal(document.querySelector(".customer-confirmation-dialog"), null);
  assert.equal(calls.length, 0);

  const activeRowAgain = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  await act(async () => {
    [...activeRowAgain.querySelectorAll("button")]
      .find((item) => item.textContent.trim() === "Delete")
      .click();
  });
  confirmation = document.querySelector(".customer-confirmation-dialog");
  await act(async () => confirmation.querySelector(".customer-confirm-button").click());

  const inactiveRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  assert.equal(inactiveRow.querySelector(".customer-status-badge").textContent, "Inactive");
  assert.equal(inactiveRow.querySelector("button").textContent.trim(), "Restore");

  let restoreButton = [...inactiveRow.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === "Restore");
  await act(async () => restoreButton.click());
  confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.ok(confirmation);
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Restore");
  assert.equal(
    confirmation.querySelector("#customer-confirmation-message").textContent,
    "Are you sure you want to restore this customer?",
  );
  assert.equal(calls.length, 1);
  await act(async () => confirmation.querySelector(".customer-dialog-cancel").click());
  assert.equal(document.querySelector(".customer-confirmation-dialog"), null);
  assert.equal(calls.length, 1);

  const inactiveRowAgain = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  restoreButton = [...inactiveRowAgain.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === "Restore");
  await act(async () => restoreButton.click());
  confirmation = document.querySelector(".customer-confirmation-dialog");
  await act(async () => confirmation.querySelector(".customer-confirm-button").click());

  const restoredRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  assert.equal(restoredRow.querySelector(".customer-status-badge").textContent, "Active");
  assert.equal(restoredRow.querySelector("button").textContent.trim(), "Edit");
  assert.deepEqual(calls, [
    { action: "delete", custno: "C0001" },
    { action: "restore", custno: "C0001" },
  ]);
});

test("Edit Customer submits only editable fields through PATCH and reports save errors", async (t) => {
  const calls = [];
  const document = await setup(t, async (_url, options) => {
    if (!options.method) return listResponse();
    calls.push({ method: options.method, body: JSON.parse(options.body) });
    return Response.json({ error: "Customer could not be updated." }, { status: 502 });
  });

  await act(async () => button(document, "Edit").click());
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  assert.equal(document.querySelector("#customer-dialog-title").textContent, "Edit Customer");
  const fields = document.querySelectorAll(".customer-form-field input");
  const paymentTerms = fields[3];
  assert.equal(fields[0].disabled, true);
  assert.equal(paymentTerms.value, "30D");
  assert.equal(paymentTerms.type, "text");
  await act(async () => {
    setValue(fields[1], "Updated Customer");
    setValue(fields[2], "Updated Address");
    setValue(paymentTerms, "45D");
  });
  await act(async () => submitForm(document));

  assert.deepEqual(calls, [{
    method: "PATCH",
    body: {
      action: "edit",
      custno: "C0001",
      custname: "Updated Customer",
      address: "Updated Address",
      payterm: "45D",
    },
  }]);
  assert.match(document.querySelector('[role="alert"]').textContent, /could not be updated/i);
  assert.equal(document.querySelector('[role="dialog"]') !== null, true);
});

test("Edit Customer accepts and saves names longer than 20 characters", async (t) => {
  const calls = [];
  const document = await setup(t, async (_url, options) => {
    if (!options.method) return listResponse();
    calls.push({ method: options.method, body: JSON.parse(options.body) });
    return Response.json({ success: true });
  });
  const longCustomerName = "North American Advanced Biomedical Solutions";

  await act(async () => button(document, "Edit").click());
  const fields = document.querySelectorAll(".customer-form-field input");
  assert.equal(fields[1].getAttribute("maxLength"), null);
  await act(async () => {
    setValue(fields[1], longCustomerName);
  });
  await act(async () => submitForm(document));

  assert.deepEqual(calls, [{
    method: "PATCH",
    body: {
      action: "edit",
      custno: "C0001",
      custname: longCustomerName,
      address: "Main Street",
      payterm: "30D",
    },
  }]);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.match(document.querySelector('[role="status"]').textContent, /updated successfully/i);
});
