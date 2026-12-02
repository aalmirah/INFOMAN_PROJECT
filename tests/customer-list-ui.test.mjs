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

function listResponse(rows = customers) {
  return Response.json({
    customers: rows,
    status: "all",
    statusCounts: {
      all: rows.length,
      active: rows.filter((customer) => !customer.is_deleted).length,
      inactive: rows.filter((customer) => customer.is_deleted).length,
    },
    permissions,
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
  document.defaultView.confirm = () => true;

  const activeRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  const deleteButton = [...activeRow.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === "Delete");
  await act(async () => deleteButton.click());
  const inactiveRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent === "C0001");
  assert.equal(inactiveRow.querySelector(".customer-status-badge").textContent, "Inactive");
  assert.equal(inactiveRow.querySelector("button").textContent.trim(), "Restore");

  const restoreButton = [...inactiveRow.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === "Restore");
  await act(async () => restoreButton.click());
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
