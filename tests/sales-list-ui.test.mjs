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
  fileURLToPath(new URL("../components/sales/sales-list.tsx", import.meta.url)),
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
const SalesList = exports.default;

const sale = {
  transNo: "TR000003",
  salesDate: "2026-10-03",
  customerName: "Northwind Clinic",
  employeeName: "Maria Santos",
  total: 234.5,
  totalUnavailable: false,
};
const adminSale = {
  ...sale,
  is_deleted: false,
  stamp: "ADD Verified Seller 2026:10-03 10:00 AM",
};
const adminPermissions = { showAdminColumns: true, canAdd: true };
const userPermissions = { showAdminColumns: false, canAdd: false };

function listResponse(sales = [adminSale], permissions = adminPermissions) {
  const isAdmin = permissions.showAdminColumns;
  return Response.json({
    sales,
    status: isAdmin ? "all" : "active",
    statusCounts: isAdmin ? { all: 3, active: 2, inactive: 1 } : null,
    permissions,
  });
}

function optionsResponse() {
  return Response.json({
    customers: [
      { custNo: "C0001", customerName: "Northwind Clinic" },
      { custNo: "C0002", customerName: "Bayside Health" },
    ],
    employees: [
      { empNo: "00001", employeeName: "Maria Santos" },
      { empNo: "00002", employeeName: "Daniel Reyes" },
    ],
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
  await act(async () => root.render(React.createElement(SalesList)));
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
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
}

test("Sales list renders required columns and sorts by Trans No ascending", async (t) => {
  const higherSale = { ...adminSale, transNo: "TR000010" };
  const lowerSale = { ...adminSale, transNo: "TR000002" };
  const document = await setup(t, async () =>
    listResponse([higherSale, lowerSale, adminSale]),
  );
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((header) => header.textContent),
    ["Trans No", "Sales Date", "Customer", "Employee", "Total", "Status", "Stamp", "Actions"],
  );
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr")].map((row) => row.cells[0].textContent),
    ["TR000002", "TR000003", "TR000010"],
  );
  assert.equal(document.querySelector("tbody tr").cells.length, 8);
  assert.equal(document.querySelector("tbody tr").cells[7].textContent, "");
  assert.equal(document.querySelectorAll("tbody tr button").length, 0);
  assert.equal(document.querySelector("tbody tr").cells[6].textContent, adminSale.stamp);
  assert.equal(document.body.textContent.includes("Northwind Clinic"), true);
  assert.equal(document.body.textContent.includes("Maria Santos"), true);
  assert.equal(document.body.textContent.includes("$234.50"), true);
  assert.equal(document.querySelector(".customer-status-badge").textContent, "Active");
  assert.equal(document.querySelector('input[type="search"]').placeholder, "Search sales...");
});

test("Sales list labels unavailable totals and renders zero for sales with no detail lines", async (t) => {
  const emptyDetails = {
    ...adminSale,
    transNo: "TR000004",
    total: 0,
  };
  const missingPrice = {
    ...adminSale,
    transNo: "TR000005",
    total: null,
    totalUnavailable: true,
  };
  const document = await setup(t, async () =>
    listResponse([emptyDetails, missingPrice]),
  );
  const totalCells = [...document.querySelectorAll("tbody tr")]
    .map((row) => row.cells[4].textContent);
  assert.deepEqual(totalCells, [
    "$0.00",
    "Unavailable (missing quantity or historical price)",
  ]);
});

test("Sales component retains its exact UTF-8 punctuation", () => {
  const bytes = fs.readFileSync(
    fileURLToPath(new URL("../components/sales/sales-list.tsx", import.meta.url)),
  );
  assert.equal(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
  assert.equal(Buffer.from(source, "utf8").equals(bytes), true);
  assert.equal(source.includes("\uFFFD"), false);
  assert.equal(source.includes("\u2014"), true);
  assert.equal(source.includes("\u00D7"), true);
});

test("Sales list search requests transaction, customer, and employee queries", async (t) => {
  const requests = [];
  const document = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    requests.push(url.searchParams.get("search"));
    const search = url.searchParams.get("search")?.toLowerCase() ?? "";
    const rows = [adminSale].filter((row) =>
      [row.transNo, row.customerName, row.employeeName]
        .some((value) => value.toLowerCase().includes(search)),
    );
    return listResponse(rows);
  });
  const search = document.querySelector('input[type="search"]');
  for (const term of ["TR000003", "Northwind", "Maria"]) {
    await act(async () => setValue(search, term));
  }
  assert.deepEqual(requests, ["", "TR000003", "Northwind", "Maria"]);
  assert.equal(document.querySelector("tbody tr").cells[0].textContent, "TR000003");
});

test("New Sale loads customers and employees and keeps employee number as option value", async (t) => {
  const requests = [];
  const document = await setup(t, async (input, options) => {
    requests.push({ input, options });
    if (input === "/api/sales/options" && options?.method === "POST") {
      return Response.json({ transNo: "TR000099" });
    }
    if (input === "/api/sales/options" && options?.method === "DELETE") {
      return Response.json({ success: true, released: true });
    }
    return input === "/api/sales/options" ? optionsResponse() : listResponse();
  });

  const newSaleButton = button(document, "+ New Sale");
  newSaleButton.focus();
  await act(async () => newSaleButton.click());
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(dialog.contains(document.activeElement), true);
  assert.equal(dialog.querySelector("#sale-dialog-title").textContent, "New Sale");
  const transNo = dialog.querySelector('[name="transNo"]');
  assert.equal(transNo.value, "");
  assert.equal(transNo.placeholder, "Auto Generated");
  assert.equal(transNo.readOnly, true);
  assert.equal(dialog.querySelector('[name="salesDate"]').required, true);
  const customerOptions = [...dialog.querySelector('[name="custNo"]').options]
    .map((option) => [option.value, option.textContent]);
  assert.deepEqual(customerOptions, [
    ["", "Select a customer"],
    ["C0001", "C0001 — Northwind Clinic"],
    ["C0002", "C0002 — Bayside Health"],
  ]);
  const employeeOptions = [...dialog.querySelector('[name="empNo"]').options]
    .map((option) => [option.value, option.textContent]);
  assert.deepEqual(employeeOptions, [
    ["", "Select an employee"],
    ["00001", "Maria Santos"],
    ["00002", "Daniel Reyes"],
  ]);
  assert.equal(dialog.querySelector('[name="empNo"]').value, "");
  assert.equal(requests.some(({ options }) => options?.method === "POST"), false);
  assert.ok(requests.some(({ input }) => input === "/api/sales/options"));
  assert.equal(dialog.querySelector('[name="status"]'), null);
  assert.equal(dialog.querySelector('[name="stamp"]'), null);

  const cancelButton = button(dialog, "Cancel");
  cancelButton.focus();
  await act(async () => {
    document.dispatchEvent(new window.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
    }));
  });
  assert.equal(dialog.contains(document.activeElement), true);
  await act(async () => cancelButton.click());
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, newSaleButton);
  assert.equal(requests.some(({ options }) => options?.method === "DELETE"), false);
});

test("Cancelling while options load does not reserve a transaction number", async (t) => {
  let resolveOptions;
  const requests = [];
  const document = await setup(t, async (input, fetchOptions) => {
    requests.push({ input, options: fetchOptions });
    if (fetchOptions?.method === "DELETE") {
      return Response.json({ success: true, released: true });
    }
    if (input === "/api/sales/options") {
      return new Promise((resolve) => { resolveOptions = resolve; });
    }
    return listResponse();
  });

  const newSaleButton = button(document, "+ New Sale");
  newSaleButton.focus();
  await act(async () => newSaleButton.click());
  assert.equal(document.querySelector('[role="status"]').textContent, "Loading customers and employees...");
  assert.equal(button(document, "Save Sale").disabled, true);

  await act(async () => button(document, "Cancel").click());
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(requests.some(({ options }) => options?.method === "DELETE"), false);

  await act(async () => {
    resolveOptions(optionsResponse());
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(requests.some(({ options }) => options?.method === "POST"), false);
  assert.equal(requests.some(({ options }) => options?.method === "DELETE"), false);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.activeElement, newSaleButton);
});

test("Selecting a header field reserves once, cancellation releases, and reopening reuses the number", async (t) => {
  const requests = [];
  const document = await setup(t, async (input, options) => {
    requests.push({ input, options });
    if (input === "/api/sales/options" && options?.method === "POST") {
      return Response.json({ transNo: "TR000099" });
    }
    if (input === "/api/sales/options" && options?.method === "DELETE") {
      return Response.json({ success: true, released: true });
    }
    return input === "/api/sales/options" ? optionsResponse() : listResponse();
  });

  await act(async () => button(document, "+ New Sale").click());
  const firstDialog = document.querySelector('[role="dialog"]');
  const firstTransNo = firstDialog.querySelector('[name="transNo"]');
  assert.equal(firstTransNo.value, "");

  await act(async () => {
    setValue(firstDialog.querySelector('[name="salesDate"]'), "2026-10-10");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(firstTransNo.value, "TR000099");

  await act(async () => {
    setValue(firstDialog.querySelector('[name="custNo"]'), "C0001");
    setValue(firstDialog.querySelector('[name="empNo"]'), "00001");
    setValue(firstDialog.querySelector('[name="custNo"]'), "C0002");
  });
  assert.equal(firstTransNo.value, "TR000099");
  assert.equal(requests.filter(({ input, options }) =>
    input === "/api/sales/options" && options?.method === "POST",
  ).length, 1);
  await act(async () => button(firstDialog, "Cancel").click());

  await act(async () => button(document, "+ New Sale").click());
  const secondDialog = document.querySelector('[role="dialog"]');
  const secondTransNo = secondDialog.querySelector('[name="transNo"]');
  assert.equal(secondTransNo.value, "");
  await act(async () => {
    setValue(secondDialog.querySelector('[name="empNo"]'), "00002");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(secondTransNo.value, "TR000099");
  assert.equal(requests.filter(({ input, options }) =>
    input === "/api/sales/options" && options?.method === "POST",
  ).length, 2);

  await act(async () => button(secondDialog, "Cancel").click());
  const releases = requests.filter(({ input, options }) =>
    input === "/api/sales/options" && options?.method === "DELETE",
  );
  assert.equal(releases.length, 2);
  assert.deepEqual(JSON.parse(releases[0].options.body), { transNo: "TR000099" });
});

test("Cancelling during reservation releases the number when the request completes", async (t) => {
  let resolveReservation;
  const requests = [];
  const document = await setup(t, async (input, options) => {
    requests.push({ input, options });
    if (input === "/api/sales/options" && options?.method === "POST") {
      return new Promise((resolve) => { resolveReservation = resolve; });
    }
    if (input === "/api/sales/options" && options?.method === "DELETE") {
      return Response.json({ success: true, released: true });
    }
    return input === "/api/sales/options" ? optionsResponse() : listResponse();
  });

  await act(async () => button(document, "+ New Sale").click());
  const dialog = document.querySelector('[role="dialog"]');
  await act(async () => {
    setValue(dialog.querySelector('[name="custNo"]'), "C0001");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(typeof resolveReservation, "function");
  await act(async () => button(dialog, "Cancel").click());

  await act(async () => {
    resolveReservation(Response.json({ transNo: "TR000099" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const releases = requests.filter(({ input, options }) =>
    input === "/api/sales/options" && options?.method === "DELETE",
  );
  assert.equal(releases.length, 1);
  assert.deepEqual(JSON.parse(releases[0].options.body), { transNo: "TR000099" });
});

test("New Sale performs client required-field validation before saving", async (t) => {
  const requests = [];
  const document = await setup(t, async (input, options) => {
    requests.push({ input, options });
    return input === "/api/sales/options" ? optionsResponse() : listResponse();
  });

  await act(async () => button(document, "+ New Sale").click());
  await act(async () => submitForm(document));
  assert.match(document.querySelector('[role="alert"]').textContent, /required/i);
  assert.equal(requests.some(({ options }) => options?.method === "POST"), false);
});

test("New Sale prevents duplicate submissions and preserves its saving state", async (t) => {
  let resolvePost;
  let postCount = 0;
  const requests = [];
  const pendingPost = new Promise((resolve) => { resolvePost = resolve; });
  const document = await setup(t, async (input, options) => {
    requests.push({ input, options });
    if (input === "/api/sales/options" && options?.method === "POST") {
      return Response.json({ transNo: "TR000099" });
    }
    if (input === "/api/sales" && options?.method === "POST") {
      postCount += 1;
      return pendingPost;
    }
    if (input === "/api/sales/options" && options?.method === "DELETE") {
      return Response.json({ success: true, released: true });
    }
    return input === "/api/sales/options" ? optionsResponse() : listResponse();
  });

  await act(async () => button(document, "+ New Sale").click());
  const dialog = document.querySelector('[role="dialog"]');
  await act(async () => {
    setValue(dialog.querySelector('[name="salesDate"]'), "2026-10-10");
    setValue(dialog.querySelector('[name="custNo"]'), "C0001");
    setValue(dialog.querySelector('[name="empNo"]'), "00001");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(dialog.querySelector('[name="transNo"]').value, "TR000099");
  await act(async () => {
    submitForm(document);
    await Promise.resolve();
  });
  assert.equal(button(dialog, "Saving...").disabled, true);
  await act(async () => submitForm(document));
  assert.equal(postCount, 1);
  assert.equal(requests.filter(({ input, options }) =>
    input === "/api/sales" && options?.method === "POST",
  ).length, 1);

  await act(async () => {
    resolvePost(Response.json({ success: true, transNo: "TR000099" }, { status: 201 }));
    await pendingPost;
  });
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(requests.some(({ options }) => options?.method === "DELETE"), false);
});

test("Sales empty state renders when the active list has no records", async (t) => {
  const empty = await setup(t, async () =>
    listResponse([], { showAdminColumns: false, canAdd: false }),
  );
  assert.equal(empty.querySelector('[role="status"]').textContent, "No active sales found.");
});

test("Sales loading state is explicit while the list request is pending", async (t) => {
  const loading = await setup(t, async () => new Promise(() => {}));
  assert.equal(loading.querySelector('[role="status"]').textContent, "Loading sales...");
});

test("Sales API errors are displayed", async (t) => {
  const failed = await setup(t, async () =>
    Response.json({ error: "Sales unavailable." }, { status: 502 }),
  );
  assert.equal(failed.querySelector('[role="alert"]').textContent, "Sales unavailable.");
});

test("User list omits inactive status fields and actions", async (t) => {
  const user = await setup(t, async () =>
    listResponse([sale], userPermissions),
  );
  assert.deepEqual(
    [...user.querySelectorAll("thead th")].map((header) => header.textContent),
    ["Trans No", "Sales Date", "Customer", "Employee", "Total"],
  );
  assert.equal(user.querySelector('[role="tablist"]'), null);
  assert.equal(user.querySelector(".customer-add-button"), null);
});

test("Admin status tabs filter sales", async (t) => {
  const requests = [];
  const admin = await setup(t, async (input) => {
    const params = new URL(input, "http://localhost").searchParams;
    requests.push(params.get("status"));
    const currentStatus = params.get("status") ?? "all";
    return Response.json({
      sales: currentStatus === "inactive"
        ? [{ ...adminSale, is_deleted: true }]
        : [adminSale],
      status: currentStatus,
      statusCounts: { all: 3, active: 2, inactive: 1 },
      permissions: adminPermissions,
    });
  });
  const inactive = [...admin.querySelectorAll('[role="tab"]')]
    .find((tab) => tab.textContent.startsWith("Inactive"));
  await act(async () => inactive.click());
  assert.equal(admin.querySelector("tbody tr").cells[0].textContent, "TR000003");
  assert.deepEqual(requests, [null, "inactive"]);
});
