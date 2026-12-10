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
  fileURLToPath(new URL("../components/products/price-history-dialog.tsx", import.meta.url)),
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
const PriceHistoryDialog = exports.default;

async function setup(t, fetchHandler, props = {}) {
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
  await act(async () => root.render(React.createElement(PriceHistoryDialog, {
    productCode: "PC0001",
    productDescription: "Gaming PC",
    productUnit: "pc",
    inactive: false,
    onClose() {},
    onChanged() {},
    ...props,
  })));
  return dom.window.document;
}

function changeInput(input, value) {
  const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps$"));
  assert.ok(propsKey, "React input props are attached");
  input[propsKey].onChange({ target: { value } });
}

test("Price History UI lists records and completes add, edit, and soft-delete flows", async (t) => {
  const rows = [
    { effdate: "2010-07-12", unitprice: 454.54, is_deleted: false, stamp: "ADD system" },
  ];
  const requests = [];
  let changedCount = 0;
  const document = await setup(t, async (input, init = {}) => {
    const url = new URL(input, "http://localhost");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method, url: url.pathname, body });
    if (method === "GET") {
      return Response.json({
        prices: [...rows].sort((a, b) => b.effdate.localeCompare(a.effdate)),
        permissions: { showAdminColumns: true, canAdd: true, canEdit: true, canDelete: true, canRestore: true },
      });
    }
    if (method === "POST") {
      rows.push({
        effdate: body.effdate,
        unitprice: Number(body.unitprice),
        is_deleted: false,
        stamp: "ADD Verified User",
      });
    } else if (method === "PATCH") {
      const row = rows.find((price) => price.effdate === body.sourceEffdate);
      row.effdate = body.effdate;
      row.unitprice = Number(body.unitprice);
      row.stamp = "EDIT Verified User";
    } else if (method === "DELETE") {
      const row = rows.find((price) => price.effdate === body.effdate);
      row.is_deleted = true;
      row.stamp = "DELETE Verified User";
    }
    return Response.json({ success: true });
  }, { onChanged: () => { changedCount += 1; } });
  document.defaultView.confirm = () => true;

  assert.equal(document.querySelector('[role="dialog"] h2').textContent, "Price History — PC0001");
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  assert.equal(
    document.querySelector(".customer-dialog-subtitle").textContent,
    "Gaming PC · Unit: pc",
  );
  assert.ok(document.querySelector(".price-history-toolbar .price-history-filters"));
  assert.ok(document.querySelector(".price-history-toolbar .price-history-add-button"));
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  assert.equal(document.body.textContent.includes("$454.54"), true);
  assert.ok(document.querySelector(".price-history-status"));

  const addButton = [...document.querySelectorAll("button")]
    .find((button) => button.textContent.includes("Add Price"));
  await act(async () => addButton.click());
  assert.ok(document.querySelector(".price-history-editor"));
  const dateInput = document.querySelector('input[type="date"]');
  const priceInput = document.querySelector('input[type="number"]');
  assert.equal(dateInput.placeholder, "Select effective date");
  assert.equal(priceInput.placeholder, "Enter unit price");
  await act(async () => changeInput(dateInput, "2030-01-15"));
  await act(async () => changeInput(priceInput, "10.25"));
  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  assert.deepEqual(requests.find((request) => request.method === "POST").body, {
    effdate: "2030-01-15",
    unitprice: "10.25",
  });
  assert.equal(document.querySelector('[role="status"]').textContent, "Price added successfully.");

  const editButton = document.querySelector('[aria-label="Edit price effective 2010-07-12"]');
  await act(async () => editButton.click());
  await act(async () => changeInput(document.querySelector('input[type="date"]'), "2010-07-13"));
  await act(async () => changeInput(document.querySelector('input[type="number"]'), "12.5"));
  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  assert.deepEqual(requests.find((request) => request.method === "PATCH").body, {
    sourceEffdate: "2010-07-12",
    effdate: "2010-07-13",
    unitprice: "12.5",
  });

  const deleteButton = document.querySelector('[aria-label="Delete price effective 2030-01-15"]');
  await act(async () => deleteButton.click());
  assert.deepEqual(requests.find((request) => request.method === "DELETE").body, {
    effdate: "2030-01-15",
  });
  const inactiveTab = [...document.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith("Inactive"));
  await act(async () => inactiveTab.click());
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  assert.equal(document.querySelector("tbody td:nth-child(3)").textContent, "Inactive");
  assert.equal(changedCount, 3);
});

test("Price History UI only exposes granted actions", async (t) => {
  const document = await setup(t, async () => Response.json({
    prices: [
      { effdate: "2010-07-12", unitprice: 454.54, is_deleted: false, stamp: "ADD system" },
      { effdate: "2010-05-15", unitprice: 499.99, is_deleted: true, stamp: "DELETE system" },
    ],
    permissions: { showAdminColumns: true, canAdd: false, canEdit: false, canDelete: false, canRestore: false },
  }));
  assert.equal(document.querySelector('[aria-label="Edit price effective 2010-07-12"]'), null);
  assert.equal(document.querySelector('[aria-label="Delete price effective 2010-07-12"]'), null);
  assert.equal(document.querySelector('[aria-label="Restore price effective 2010-05-15"]'), null);
  assert.equal([...document.querySelectorAll("button")].some((button) =>
    button.textContent.includes("Add Price"),
  ), false);
  assert.equal(document.querySelectorAll("tbody tr").length, 2);
});

test("Price History hides status and stamp from User but shows them for Admin and Superadmin", async (t) => {
  for (const role of ["admin", "superadmin"]) {
    await t.test(role, async (roleTest) => {
      const document = await setup(roleTest, async () => Response.json({
        prices: [
          { effdate: "2010-07-12", unitprice: 454.54, is_deleted: false, stamp: "ADD system" },
        ],
        permissions: {
          showAdminColumns: true,
          canAdd: true,
          canEdit: true,
          canDelete: true,
          canRestore: true,
        },
      }));
      const headers = [...document.querySelectorAll("thead th")].map((header) =>
        header.textContent,
      );
      assert.ok(headers.includes("Status"));
      assert.ok(headers.includes("Stamp"));
      assert.equal(document.querySelector(".price-history-status") !== null, true);
      assert.equal(document.body.textContent.includes("ADD system"), true);
    });
  }

  await t.test("user", async (roleTest) => {
    const document = await setup(roleTest, async () => Response.json({
      prices: [
        { effdate: "2010-07-12", unitprice: 454.54 },
      ],
      permissions: {
        showAdminColumns: false,
        canAdd: true,
        canEdit: true,
        canDelete: true,
        canRestore: false,
      },
    }));
    const headers = [...document.querySelectorAll("thead th")].map((header) =>
      header.textContent,
    );
    assert.deepEqual(headers, ["Effective Date", "Unit Price", "Actions"]);
    assert.equal(document.querySelector(".price-history-status"), null);
    assert.equal(document.querySelector(".price-history-filters"), null);
    assert.equal(document.body.textContent.includes("Inactive"), false);
    assert.equal(document.body.textContent.includes("Active"), false);
    assert.equal(document.body.textContent.includes("Stamp"), false);
    assert.equal(document.body.textContent.includes("ADD system"), false);
  });
});

test("Price History restores an inactive record only after confirmation and refreshes", async (t) => {
  const rows = [
    { effdate: "2010-05-15", unitprice: 499.99, is_deleted: true, stamp: "DELETE system" },
  ];
  const requests = [];
  let changedCount = 0;
  let confirmCount = 0;
  const document = await setup(t, async (_input, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method, body });
    if (method === "GET") {
      return Response.json({
        prices: rows.map((row) => ({ ...row })),
        permissions: { showAdminColumns: true, canAdd: true, canEdit: true, canDelete: true, canRestore: true },
      });
    }

    assert.equal(method, "PATCH");
    assert.deepEqual(body, { action: "restore", effdate: "2010-05-15" });
    const row = rows.find((price) => price.effdate === body.effdate && price.is_deleted);
    if (!row) return Response.json({ error: "Inactive price not found." }, { status: 404 });
    row.is_deleted = false;
    row.stamp = "RESTORE Verified User";
    return Response.json({ success: true });
  }, { onChanged: () => { changedCount += 1; } });
  document.defaultView.confirm = (message) => {
    assert.equal(message, "Restore the price effective 2010-05-15?");
    confirmCount += 1;
    return confirmCount > 1;
  };

  const inactiveTab = [...document.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith("Inactive"));
  await act(async () => inactiveTab.click());
  const restoreButton = document.querySelector(
    '[aria-label="Restore price effective 2010-05-15"]',
  );
  assert.ok(restoreButton);
  const rowActions = [...restoreButton.parentElement.querySelectorAll("button")]
    .map((button) => button.textContent.trim());
  assert.deepEqual(rowActions, ["Restore"]);
  assert.equal(document.querySelector('[aria-label="Edit price effective 2010-05-15"]'), null);
  assert.equal(document.querySelector('[aria-label="Delete price effective 2010-05-15"]'), null);

  await act(async () => restoreButton.click());
  assert.equal(requests.filter((request) => request.method === "PATCH").length, 0);
  assert.equal(rows[0].is_deleted, true);

  await act(async () => restoreButton.click());
  assert.equal(requests.filter((request) => request.method === "PATCH").length, 1);
  assert.equal(requests.filter((request) => request.method === "GET").length, 2);
  assert.equal(rows[0].is_deleted, false);
  assert.equal(rows[0].effdate, "2010-05-15");
  assert.equal(rows[0].unitprice, 499.99);
  assert.equal(rows[0].stamp, "RESTORE Verified User");
  assert.equal(changedCount, 1);
  assert.equal(document.body.textContent.includes("Price restored successfully."), true);
  assert.equal(document.body.textContent.includes("No price records found."), true);
  assert.equal(
    [...document.querySelectorAll('[role="tab"]')]
      .find((tab) => tab.textContent.startsWith("Inactive")).textContent,
    "Inactive (0)",
  );
});
