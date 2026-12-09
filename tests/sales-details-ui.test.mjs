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
  fileURLToPath(new URL("../components/sales/sales-details-dialog.tsx", import.meta.url)),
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
  require,
);
const SalesDetailsDialog = exports.default;

const activeDetail = {
  prodCode: "PC0001",
  productDescription: "Desktop",
  quantity: "2.00",
  unitPrice: "12.50",
  lineTotal: "25.0000",
  is_deleted: false,
  stamp: "ADD Verified Seller",
};
const inactiveDetail = {
  ...activeDetail,
  prodCode: "PC0002",
  productDescription: "Monitor",
  quantity: "1.00",
  unitPrice: "8.00",
  lineTotal: "8.0000",
  is_deleted: true,
  stamp: "DELETE Verified Seller",
};
const adminPermissions = {
  showAdminColumns: true,
  canAdd: true,
  canEdit: true,
  canDelete: true,
  canRestore: true,
};
const userPermissions = {
  showAdminColumns: false,
  canAdd: false,
  canEdit: false,
  canDelete: false,
  canRestore: false,
};

function detailsResponse({
  status = "all",
  permissions = adminPermissions,
  details = [activeDetail, { ...inactiveDetail, is_deleted: true }],
  total = "25.0000",
  totalUnavailable = false,
} = {}) {
  const isAdmin = permissions.showAdminColumns;
  const projectedDetails = details.map((detail) => {
    if (isAdmin) return detail;
    const userDetail = { ...detail };
    delete userDetail.is_deleted;
    delete userDetail.stamp;
    return userDetail;
  });
  return Response.json({
    sale: {
      transNo: "TR000003",
      salesDate: "2026-10-03",
      customerName: "Northwind Clinic",
      employeeName: "Maria Santos",
    },
    details: projectedDetails,
    total,
    totalUnavailable,
    status: isAdmin ? status : "active",
    statusCounts: isAdmin ? { all: 2, active: 1, inactive: 1 } : null,
    permissions,
    products: [
      { prodCode: "PC0001", description: "Desktop", unit: "ea", unitPrice: "12.50" },
      { prodCode: "PC0003", description: "No historical price", unit: "pc", unitPrice: null },
    ],
  });
}

async function setup(t, {
  permissions = adminPermissions,
  requestHandler = async () => detailsResponse({ permissions }),
} = {}) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.fetch = requestHandler;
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
  await act(async () => root.render(React.createElement(SalesDetailsDialog, {
    transactionNumber: "TR000003",
    onChanged() {},
    onClose() {},
  })));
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
  act(() => input[propsKey].onChange({ target: { value } }));
}

async function click(document, element) {
  await act(async () => element.dispatchEvent(new window.MouseEvent("click", {
    bubbles: true,
  })));
}

async function selectProduct(document, prodCode) {
  const trigger = document.querySelector('[aria-label="Product"]');
  await click(document, trigger);
  const option = document.querySelector(
    `[role="option"][data-product-code="${prodCode}"]`,
  );
  assert.ok(option, `Missing product option ${prodCode}`);
  await click(document, option);
}

async function submit(document) {
  await act(async () => document.querySelector("form").dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  ));
}

test("Admin sees transaction header, detail fields, Status, Stamp, filters, and restore", async (t) => {
  const document = await setup(t);
  assert.equal(document.body.textContent.includes("TR000003"), true);
  assert.equal(document.body.textContent.includes("2026-10-03"), true);
  assert.equal(document.body.textContent.includes("Northwind Clinic"), true);
  assert.equal(document.body.textContent.includes("Maria Santos"), true);
  assert.equal(document.querySelector("tbody tr").cells[1].textContent, "2");
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((cell) => cell.textContent),
    ["Product", "Quantity", "Unit Price", "Line Total", "Status", "Stamp", "Actions"],
  );
  assert.ok(document.body.textContent.includes("DELETE Verified Seller"));
  assert.ok(document.querySelector('[aria-label="Filter Sales Details"]'));
  assert.ok(document.querySelector('button[aria-label="Restore PC0002"]'));
  const inactiveRow = document.querySelector('button[aria-label="Restore PC0002"]').closest("tr");
  assert.deepEqual(
    [...inactiveRow.querySelectorAll("button")].map((item) => item.textContent.trim()),
    ["Restore"],
  );
  assert.ok(document.body.textContent.includes("$25.00"));
  assert.equal(document.querySelector(".price-history-total").textContent.trim(), "Sale Total: $25.00");
});

test("User sees active details only without Status, Stamp, filters, or restore", async (t) => {
  const document = await setup(t, {
    permissions: userPermissions,
    requestHandler: async () => detailsResponse({
      permissions: userPermissions,
      status: "active",
      details: [activeDetail],
    }),
  });
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((cell) => cell.textContent),
    ["Product", "Quantity", "Unit Price", "Line Total"],
  );
  assert.equal(document.body.textContent.includes("Status"), false);
  assert.equal(document.body.textContent.includes("Stamp"), false);
  assert.equal(document.querySelector('[aria-label="Filter Sales Details"]'), null);
  assert.equal(document.querySelector('button[aria-label^="Restore"]'), null);
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
});

test("User action buttons reflect granted rights and cannot expose restore", async (t) => {
  const userRights = {
    ...userPermissions,
    canAdd: true,
    canEdit: true,
    canDelete: true,
  };
  const document = await setup(t, {
    permissions: userRights,
    requestHandler: async () => detailsResponse({
      permissions: userRights,
      status: "active",
      details: [activeDetail],
    }),
  });
  assert.ok(document.querySelector('button[aria-label="Edit PC0001"]'));
  assert.ok(document.querySelector("button") && document.body.textContent.includes("Add Line"));
  assert.ok(document.querySelector('button[aria-label="Delete PC0001"]'));
  assert.equal(document.querySelector('button[aria-label^="Restore"]'), null);
});

test("Sale Total remains visible as zero when no detail lines exist", async (t) => {
  const document = await setup(t, {
    requestHandler: async () => detailsResponse({
      details: [],
      total: "0",
    }),
  });
  assert.ok(document.body.textContent.includes("No detail lines found."));
  assert.ok(document.body.textContent.includes("Sale Total: $0.00"));
  assert.ok(document.querySelector(".price-history-total"));
});

test("Quantity display removes redundant zeros and preserves decimal precision", async (t) => {
  const document = await setup(t, {
    requestHandler: async () => detailsResponse({
      details: [
        { ...activeDetail, quantity: "1.50" },
        { ...activeDetail, prodCode: "PC0003", quantity: "1.25" },
      ],
    }),
  });
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr")].map((row) => row.cells[1].textContent),
    ["1.5", "1.25"],
  );
});

test("Edit quantity removes whole-number zeros but preserves decimal quantities", async (t) => {
  const document = await setup(t, {
    requestHandler: async () => detailsResponse({
      details: [
        { ...activeDetail, quantity: "10.00" },
        { ...activeDetail, prodCode: "PC0003", quantity: "1.25" },
      ],
    }),
  });
  await click(document, document.querySelector('button[aria-label="Edit PC0001"]'));
  assert.equal(document.querySelector('input[type="number"]').value, "10");
  await click(document, button(document, "Cancel"));

  await click(document, document.querySelector('button[aria-label="Edit PC0003"]'));
  assert.equal(document.querySelector('input[type="number"]').value, "1.25");
});

test("Admin filter switches detail status while preserving the active sale total", async (t) => {
  const calls = [];
  const document = await setup(t, {
    requestHandler: async (url) => {
      calls.push(String(url));
      const status = new URL(url, "http://localhost").searchParams.get("status");
      const details = status === "active"
        ? [activeDetail]
        : status === "inactive"
          ? [{ ...inactiveDetail, is_deleted: true }]
          : [activeDetail, { ...inactiveDetail, is_deleted: true }];
      return detailsResponse({ status, details });
    },
  });
  await click(document, button(document, "Inactive (1)"));
  assert.ok(calls.some((url) => url.endsWith("status=inactive")));
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  assert.equal(document.querySelector("tbody tr").cells[0].textContent.includes("PC0002"), true);
  assert.equal(document.body.textContent.includes("$25.00"), true);
});

test("Add submits only product and quantity, then refreshes the detail data", async (t) => {
  const calls = [];
  const document = await setup(t, {
    permissions: { ...userPermissions, canAdd: true },
    requestHandler: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (init.method === "POST") return Response.json({ success: true }, { status: 201 });
      return detailsResponse({
        permissions: { ...userPermissions, canAdd: true },
        status: "active",
        details: [activeDetail],
      });
    },
  });
  await click(document, button(document, "+ Add Line"));
  const product = document.querySelector('[aria-label="Product"]');
  assert.equal(product.getAttribute("role"), "combobox");
  await click(document, product);
  assert.ok(document.querySelector(".sales-detail-product-options"));
  await act(async () => document.querySelector(
    '[role="option"][data-product-code="PC0003"]',
  ).click());
  assert.equal(product.getAttribute("aria-expanded"), "false");
  assert.match(product.value, /PC0003/);
  const quantity = document.querySelector('input[type="number"]');
  setValue(quantity, "1.25");
  await submit(document);

  const mutation = calls.find(({ init }) => init.method === "POST");
  assert.ok(mutation);
  assert.deepEqual(JSON.parse(mutation.init.body), {
    prodCode: "PC0003",
    quantity: "1.25",
  });
  assert.ok(calls.filter(({ init }) => init.method === undefined).length >= 2);
  assert.ok(document.body.textContent.includes("Detail line added successfully."));
});

test("Invalid quantity prevents submitting and missing prices are clearly unavailable", async (t) => {
  let mutationCount = 0;
  const document = await setup(t, {
    permissions: { ...userPermissions, canAdd: true },
    requestHandler: async (_url, init = {}) => {
      if (init.method === "POST") mutationCount += 1;
      return detailsResponse({
        permissions: { ...userPermissions, canAdd: true },
        status: "active",
        details: [{
          ...activeDetail,
          unitPrice: null,
          lineTotal: null,
        }],
        total: null,
        totalUnavailable: true,
      });
    },
  });
  assert.ok(document.body.textContent.includes("Unavailable (missing historical price)"));
  await click(document, button(document, "+ Add Line"));
  await selectProduct(document, "PC0001");
  setValue(document.querySelector('input[type="number"]'), "1.001");
  await submit(document);
  assert.equal(mutationCount, 0);
  assert.ok(document.querySelector('[role="alert"]'));
});

test("Soft delete and restore use confirmation and action-based PATCH requests", async (t) => {
  const calls = [];
  const deletedByProduct = { PC0001: false, PC0002: true };
  const document = await setup(t, {
    requestHandler: async (_url, init = {}) => {
      calls.push(init);
      if (init.method === "PATCH") {
        const { action, prodCode } = JSON.parse(init.body);
        deletedByProduct[prodCode] = action === "delete";
        return Response.json({ success: true });
      }
      return detailsResponse({
        details: [
          { ...activeDetail, is_deleted: deletedByProduct.PC0001 },
          { ...inactiveDetail, is_deleted: deletedByProduct.PC0002 },
        ],
      });
    },
  });
  await click(document, button(document, "Delete"));
  let confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.ok(confirmation);
  assert.ok(confirmation.classList.contains("sales-details-confirmation-dialog"));
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Delete");
  assert.match(confirmation.textContent, /delete detail line PC0001\? It will be marked inactive/i);
  assert.equal(confirmation.querySelector(".sales-details-confirmation-actions").children[0].textContent.trim(), "Cancel");
  assert.ok(confirmation.querySelector(".customer-confirm-button.is-danger"));
  assert.equal(calls.some((init) => init.method === "PATCH"), false);
  await click(document, button(confirmation, "Cancel"));
  assert.equal(document.querySelector(".customer-confirmation-dialog"), null);
  assert.equal(calls.some((init) => init.method === "PATCH"), false);

  await click(document, button(document, "Delete"));
  confirmation = document.querySelector(".customer-confirmation-dialog");
  await click(document, button(confirmation, "Delete"));
  const deleteCall = calls.find((init) => init.method === "PATCH");
  assert.deepEqual(JSON.parse(deleteCall.body), {
    action: "delete",
    prodCode: "PC0001",
  });
  assert.ok(document.body.textContent.includes("Detail line deleted successfully."));
  const deletedRow = document.querySelector('button[aria-label="Restore PC0001"]').closest("tr");
  assert.deepEqual(
    [...deletedRow.querySelectorAll("button")].map((item) => item.textContent.trim()),
    ["Restore"],
  );

  await click(document, document.querySelector('button[aria-label="Restore PC0002"]'));
  confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.ok(confirmation);
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Restore");
  assert.match(confirmation.textContent, /restore detail line PC0002/i);
  assert.equal(confirmation.querySelector(".sales-details-confirmation-actions").children[0].textContent.trim(), "Cancel");
  assert.ok(confirmation.querySelector(".customer-confirm-button"));
  assert.equal(confirmation.querySelector(".customer-confirm-button").classList.contains("is-danger"), false);
  assert.equal(calls.filter((init) => init.method === "PATCH").length, 1);
  await click(document, button(confirmation, "Restore"));
  const restoreCalls = calls.filter((init) => init.method === "PATCH");
  assert.deepEqual(JSON.parse(restoreCalls[1].body), {
    action: "restore",
    prodCode: "PC0002",
  });
  assert.ok(document.body.textContent.includes("Detail line restored successfully."));
});

test("Sales Detail delete and restore show action failures", async (t) => {
  const document = await setup(t, {
    requestHandler: async (_url, init = {}) => init.method === "PATCH"
      ? Response.json({ error: "Action blocked." }, { status: 409 })
      : detailsResponse(),
  });
  await click(document, button(document, "Delete"));
  await click(document, button(
    document.querySelector(".customer-confirmation-dialog"),
    "Delete",
  ));
  assert.equal(document.querySelector('[role="alert"]').textContent, "Action blocked.");
});
