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
  fileURLToPath(new URL("../components/products/product-list.tsx", import.meta.url)),
  "utf8",
);
const priceHistorySource = fs.readFileSync(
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
const compiledPriceHistory = ts.transpileModule(priceHistorySource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2017,
  },
}).outputText;
const priceHistoryExports = {};
vm.runInThisContext(`(function(exports, require) { ${compiledPriceHistory}\n})`)(
  priceHistoryExports,
  require,
);
const exports = {};
vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(
  exports,
  (name) => name === "@/components/products/price-history-dialog"
    ? { default: priceHistoryExports.default }
    : require(name),
);
const ProductList = exports.default;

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
  globalThis.fetch = typeof fetchHandler === "function"
    ? fetchHandler
    : async () => Response.json(fetchHandler);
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
  await act(async () => root.render(React.createElement(ProductList)));
  return dom.window.document;
}

function changeInput(input, value) {
  const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps$"));
  assert.ok(propsKey, "React input props are attached");
  input[propsKey].onChange({ target: { value } });
}

test("regular product table renders exactly the five required columns", async (t) => {
  const document = await setup(t, {
    products: [{
      prodcode: "PC0001",
      description: "CyberpowerPC Gamer",
      unit: "ea",
      currentPrice: 454.54,
    }],
    status: "active",
    statusCounts: null,
    permissions: { showAdminColumns: false, canAdd: false, canEdit: false, canDelete: false },
  });
  const headers = [...document.querySelectorAll("thead th")].map((th) => th.textContent);
  assert.deepEqual(headers, ["Prod Code", "Description", "Unit", "Current Price", "Actions"]);
  assert.equal(
    document.querySelector('input[type="search"]').placeholder,
    "Search by code or name...",
  );
  assert.equal(document.querySelector("tbody tr td").classList.contains("record-identifier"), true);
  assert.equal(document.body.textContent.includes("$454.54"), true);
});

test("admin product table renders status and stamp in the required order", async (t) => {
  const document = await setup(t, {
    products: [{
      prodcode: "PC0001",
      description: "CyberpowerPC Gamer",
      unit: "ea",
      currentPrice: 454.54,
      is_deleted: false,
      stamp: "ADD system 2026-11-30",
    }],
    status: "all",
    statusCounts: { all: 3, active: 2, inactive: 1 },
    permissions: { showAdminColumns: true, canAdd: false, canEdit: false, canDelete: false },
  });
  const headers = [...document.querySelectorAll("thead th")].map((th) => th.textContent);
  assert.deepEqual(headers, [
    "Prod Code",
    "Description",
    "Unit",
    "Current Price",
    "Status",
    "Stamp",
    "Actions",
  ]);
  assert.equal(document.querySelector(".customer-status-badge").textContent, "Active");
  assert.equal(document.querySelector("select"), null);
  assert.deepEqual(
    [...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent),
    ["Active (2)", "Inactive (1)", "All (3)"],
  );
  assert.ok(document.querySelector(".customer-status-tabs--segmented"));
});

test("Product row actions are ordered Prices, Edit, then Delete", async (t) => {
  const document = await setup(t, {
    products: [{
      prodcode: "PC0001",
      description: "CyberpowerPC Gamer",
      unit: "ea",
      currentPrice: 454.54,
      is_deleted: false,
      stamp: "ADD system 2026-11-30",
    }],
    status: "all",
    statusCounts: { all: 1, active: 1, inactive: 0 },
    permissions: { showAdminColumns: true, canAdd: false, canEdit: true, canDelete: true },
  });
  const actions = document.querySelector(".customer-row-actions");
  assert.deepEqual(
    [...actions.querySelectorAll("button")].map((button) => button.textContent.trim()),
    ["Prices", "Edit", "Delete"],
  );
});

test("status selection and search are sent together to the product API", async (t) => {
  const requests = [];
  const activeProduct = {
    prodcode: "AK0001",
    description: "HP Pavilion DV6000",
    unit: "pc",
    currentPrice: 12,
    is_deleted: false,
    stamp: "EDIT admin 2026-11-30",
  };
  const inactiveProduct = {
    prodcode: "OLD001",
    description: "Deleted product",
    unit: "ea",
    currentPrice: null,
    is_deleted: true,
    stamp: "DELETE admin 2026-11-30",
  };
  const document = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    requests.push(url.searchParams);
    const status = url.searchParams.get("status") ?? "all";
    const search = url.searchParams.get("search") ?? "";
    const available = status === "active"
      ? [activeProduct]
      : status === "inactive"
        ? [inactiveProduct]
        : [activeProduct, inactiveProduct];
    return Response.json({
      products: available.filter((product) =>
        !search ||
        product.prodcode.toLowerCase().includes(search.toLowerCase()) ||
        product.description.toLowerCase().includes(search.toLowerCase()),
      ),
      status,
      statusCounts: { all: 3, active: 2, inactive: 1 },
      permissions: { showAdminColumns: true, canAdd: false, canEdit: false, canDelete: false },
    });
  });

  const inactiveTab = [...document.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith("Inactive"));
  await act(async () => inactiveTab.click());
  const search = document.querySelector('input[type="search"]');
  await act(async () => changeInput(search, "Deleted"));

  assert.equal(requests[1].get("status"), "inactive");
  assert.equal(requests[1].get("search"), "");
  assert.equal(requests[2].get("status"), "inactive");
  assert.equal(requests[2].get("search"), "Deleted");
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr")].map((row) => row.cells[0].textContent),
    ["OLD001"],
  );
});

test("Product empty state clears search and explicit status filters", async (t) => {
  const requests = [];
  const document = await setup(t, async (input) => {
    const params = new URL(input, "http://localhost").searchParams;
    requests.push({
      search: params.get("search"),
      status: params.get("status"),
    });
    return Response.json({
      products: [],
      status: params.get("status") ?? "all",
      statusCounts: { all: 0, active: 0, inactive: 0 },
      permissions: { showAdminColumns: true, canAdd: false, canEdit: false, canDelete: false },
    });
  });

  assert.equal(document.querySelector(".customer-empty-state"), null);
  const search = document.querySelector('input[type="search"]');
  await act(async () => changeInput(search, "No such product"));
  assert.equal(
    document.querySelector(".customer-empty-state h3").textContent,
    "No matching records found",
  );
  assert.equal(
    document.querySelector(".customer-empty-state p").textContent,
    "No products match your current search or filters.",
  );

  const inactiveTab = [...document.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith("Inactive"));
  await act(async () => inactiveTab.click());
  assert.ok(document.querySelector(".customer-empty-state"));
  await act(async () => document.querySelector(".customer-empty-state-clear").click());

  assert.equal(search.value, "");
  assert.equal(document.querySelector(".customer-empty-state"), null);
  assert.deepEqual(requests.slice(-3), [
    { search: "No such product", status: null },
    { search: "No such product", status: "inactive" },
    { search: "", status: null },
  ]);
});

test("Add Product requires a Description, trims fields, and exposes only allowed units", async (t) => {
  const requests = [];
  const products = [];
  const document = await setup(t, async (input, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, body: init.body ? JSON.parse(init.body) : null });
    if (method === "POST") {
      products.push({
        prodcode: "NEW001",
        description: "New product",
        unit: null,
        currentPrice: null,
        is_deleted: false,
        stamp: "ADD Verified User",
      });
      return Response.json({ success: true }, { status: 201 });
    }
    return Response.json({
      products,
      status: "all",
      statusCounts: { all: products.length, active: products.length, inactive: 0 },
      permissions: { showAdminColumns: true, canAdd: true, canEdit: true, canDelete: false },
    });
  });

  await act(async () => document.querySelector(".customer-add-button").click());
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  const productCode = document.querySelector('input[maxlength="6"]');
  const description = document.querySelector('input[maxlength="30"]');
  const unit = document.querySelector('input[maxlength="3"]');
  assert.equal(productCode.required, true);
  assert.equal(description.required, true);
  assert.equal(unit.required, false);
  assert.equal(unit.placeholder, "pc, ea, mtr, pkg, or ltr");
  await act(async () => changeInput(productCode, " NEW001 "));
  await act(async () => changeInput(description, "   "));

  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });

  assert.equal(requests.length, 1);
  assert.match(document.querySelector('[role="alert"]').textContent, /Description is required/);

  await act(async () => changeInput(description, " New product "));
  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });

  assert.equal(requests[1].method, "POST");
  assert.deepEqual(requests[1].body, {
    prodcode: "NEW001",
    description: "New product",
    unit: null,
  });
  assert.equal("actorName" in requests[1].body, false);
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test("Edit Product follows the Customer dialog design and keeps Product Code read-only", async (t) => {
  const requests = [];
  const products = [
    {
      prodcode: "PC0001",
      description: "Active item",
      unit: "pc",
      currentPrice: 10,
      is_deleted: false,
      stamp: "ADD user",
    },
    {
      prodcode: "OLD001",
      description: "Inactive item",
      unit: "ea",
      currentPrice: null,
      is_deleted: true,
      stamp: "DELETE user",
    },
  ];
  const document = await setup(t, async (input, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, body: init.body ? JSON.parse(init.body) : null });
    if (method === "PATCH") {
      products[0].description = "Updated item";
      products[0].unit = "mtr";
      return Response.json({ success: true });
    }
    return Response.json({
      products,
      status: "all",
      statusCounts: { all: 2, active: 1, inactive: 1 },
      permissions: { showAdminColumns: true, canAdd: false, canEdit: true, canDelete: false },
    });
  });

  assert.equal(document.querySelector(".customer-add-button"), null);
  assert.equal(document.querySelector('[aria-label="Edit OLD001"]'), null);
  const editButton = document.querySelector('[aria-label="Edit PC0001"]');
  assert.equal(editButton.className, "customer-action-button");
  await act(async () => editButton.click());
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  assert.equal(dialog.className, "customer-dialog");
  assert.equal(document.querySelector(".customer-dialog-header").className, "customer-dialog-header");
  assert.equal(document.querySelector(".customer-dialog-subtitle").textContent, "Update product details");
  assert.equal(document.querySelector(".customer-dialog-actions").className, "customer-dialog-actions");
  assert.deepEqual(
    [...document.querySelectorAll(".customer-form-field > span")].map((label) => label.textContent),
    ["Product Code", "Description", "Unit"],
  );
  const productCode = document.querySelector('input[maxlength="6"]');
  assert.equal(productCode.readOnly, true);
  assert.equal(productCode.disabled, false);
  assert.equal(productCode.placeholder, "e.g. PC0001");
  const description = document.querySelector('input[maxlength="30"]');
  assert.equal(description.required, true);
  const unit = document.querySelector('input[maxlength="3"]');
  assert.equal(unit.required, false);
  assert.equal(unit.placeholder, "pc, ea, mtr, pkg, or ltr");
  const buttons = [...document.querySelectorAll(".customer-dialog-actions button")];
  assert.deepEqual(buttons.map((button) => button.textContent.trim()), ["Update Product", "Cancel"]);
  assert.equal(buttons[1].className, "customer-dialog-cancel");

  await act(async () => changeInput(description, "x".repeat(31)));
  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  assert.match(document.querySelector('[role="alert"]').textContent, /Description must be at most 30 characters/);
  assert.equal(document.querySelector('[role="dialog"]') !== null, true);

  await act(async () => changeInput(description, "   "));
  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  assert.match(document.querySelector('[role="alert"]').textContent, /Description is required/);
  assert.equal(requests.length, 1);

  await act(async () => changeInput(description, "Updated item"));
  await act(async () => changeInput(unit, "mtr"));
  await act(async () => {
    document.querySelector("form").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });

  assert.equal(requests[1].method, "PATCH");
  assert.deepEqual(requests[1].body, {
    action: "edit",
    prodcode: "PC0001",
    description: "Updated item",
    unit: "mtr",
  });
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test("Delete and Restore refresh Product status and preserve row data", async (t) => {
  const rows = [
    {
      prodcode: "PC0001",
      description: "Preserved product",
      unit: "ea",
      currentPrice: 454.54,
      is_deleted: false,
      stamp: "ADD user",
    },
  ];
  const calls = [];
  const document = await setup(t, async (_url, options = {}) => {
    if (!options.method) {
      return Response.json({
        products: rows,
        status: "all",
        statusCounts: { all: 1, active: rows.filter((row) => !row.is_deleted).length, inactive: rows.filter((row) => row.is_deleted).length },
        permissions: { showAdminColumns: true, canAdd: false, canEdit: true, canDelete: true },
      });
    }
    const body = JSON.parse(options.body);
    calls.push(body);
    const product = rows.find((row) => row.prodcode === body.prodcode);
    product.is_deleted = body.action === "delete";
    product.stamp = body.action === "delete" ? "DELETE admin" : "RESTORE admin";
    return Response.json({ success: true });
  });
  let nativeConfirmCalls = 0;
  document.defaultView.confirm = () => {
    nativeConfirmCalls += 1;
    return true;
  };

  const activeRow = document.querySelector("tbody tr");
  await act(async () => activeRow.querySelector('[aria-label="Delete PC0001"]').click());
  let confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.ok(confirmation);
  assert.ok(document.querySelector(".customer-modal-backdrop"));
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Delete");
  assert.equal(
    confirmation.querySelector("#product-confirmation-message").textContent,
    "Are you sure you want to delete this product?",
  );
  assert.equal(calls.length, 0);
  await act(async () => confirmation.querySelector(".customer-dialog-cancel").click());
  assert.equal(document.querySelector(".customer-confirmation-dialog"), null);
  assert.equal(calls.length, 0);

  await act(async () => {
    document.querySelector("tbody tr").querySelector('[aria-label="Delete PC0001"]').click();
  });
  confirmation = document.querySelector(".customer-confirmation-dialog");
  await act(async () => confirmation.querySelector(".customer-confirm-button").click());
  assert.equal(rows[0].is_deleted, true);
  assert.equal(rows[0].description, "Preserved product");
  assert.equal(rows[0].unit, "ea");
  assert.equal(rows[0].currentPrice, 454.54);
  assert.equal(document.querySelector(".customer-status-badge").textContent, "Inactive");
  assert.equal(document.querySelector('[aria-label="Restore PC0001"]') !== null, true);

  await act(async () => document.querySelector('[aria-label="Restore PC0001"]').click());
  confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.ok(confirmation);
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Restore");
  assert.equal(
    confirmation.querySelector("#product-confirmation-message").textContent,
    "Are you sure you want to restore this product?",
  );
  assert.equal(calls.length, 1);
  await act(async () => confirmation.querySelector(".customer-dialog-cancel").click());
  assert.equal(rows[0].is_deleted, true);
  assert.equal(calls.length, 1);

  await act(async () => document.querySelector('[aria-label="Restore PC0001"]').click());
  confirmation = document.querySelector(".customer-confirmation-dialog");
  await act(async () => confirmation.querySelector(".customer-confirm-button").click());
  assert.equal(rows[0].is_deleted, false);
  assert.equal(document.querySelector(".customer-status-badge").textContent, "Active");
  assert.deepEqual(calls, [
    { action: "delete", prodcode: "PC0001" },
    { action: "restore", prodcode: "PC0001" },
  ]);
  assert.equal(nativeConfirmCalls, 0);
});

test("Add and Edit controls remain hidden without their respective rights", async (t) => {
  const document = await setup(t, {
    products: [{
      prodcode: "PC0001",
      description: "Product",
      unit: "pc",
      currentPrice: null,
      is_deleted: false,
      stamp: "ADD user",
    }],
    status: "all",
    statusCounts: { all: 1, active: 1, inactive: 0 },
    permissions: { showAdminColumns: true, canAdd: false, canEdit: false, canDelete: false },
  });
  assert.equal(document.querySelector(".customer-add-button"), null);
  assert.equal(document.querySelector('[aria-label="Edit PC0001"]'), null);
});
