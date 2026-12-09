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
  fileURLToPath(new URL("../components/sales/sales-payments-dialog.tsx", import.meta.url)),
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
const SalesPaymentsDialog = exports.default;

const apiResponse = {
  transNo: "TR000099",
  payments: [
    { orNo: "REAL0001", payDate: "2026-12-10", amount: "100.00" },
  ],
  salesTotal: "400.00",
  totalPayments: "100.00",
  balance: "300.00",
  salesTotalUnavailable: false,
  totalPaymentsUnavailable: false,
  balanceUnavailable: false,
  status: "active",
  permissions: { canMutate: false, canRestore: false },
};

const adminApiResponse = {
  transNo: "TR000099",
  payments: [
    {
      orNo: "OR111111",
      payDate: "2026-12-01",
      amount: "600.00",
      status: "Active",
      stamp: "ADD Test Admin",
    },
    {
      orNo: "OR222222",
      payDate: "2026-12-05",
      amount: "200.00",
      status: "Inactive",
      stamp: "DELETE Test Admin",
    },
  ],
  salesTotal: "2500.00",
  totalPayments: "600.00",
  balance: "1900.00",
  salesTotalUnavailable: false,
  totalPaymentsUnavailable: false,
  balanceUnavailable: false,
  status: "all",
  permissions: { canMutate: true, canRestore: true },
};

async function setup(t, {
  fetchHandler = async () => Response.json(apiResponse),
} = {}) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost/sales",
  });
  dom.window.HTMLElement.prototype.attachEvent = function () {};
  dom.window.HTMLElement.prototype.detachEvent = function () {};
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
  await act(async () => root.render(React.createElement(SalesPaymentsDialog, {
    transactionNumber: "TR000099",
    customerName: "Test Customer",
    salesDate: "2026-12-10",
    saleIsInactive: false,
    onClose() {},
  })));
  return dom.window.document;
}

function button(container, text) {
  const result = [...container.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === text);
  assert.ok(result, `Missing button: ${text}`);
  return result;
}

function setValue(input, value) {
  const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps$"));
  assert.ok(propsKey, "React input props are attached");
  act(() => input[propsKey].onChange({ target: { value } }));
}

test("API save switches to a separate Add Payment dialog and refreshes Payments", async (t) => {
  const requests = [];
  let saved = false;
  const document = await setup(t, {
    fetchHandler: async (input, options = {}) => {
      const method = options.method ?? "GET";
      requests.push({
        url: String(input),
        method,
        body: options.body,
      });
      if (method === "POST") {
        saved = true;
        return Response.json(
          { success: true, action: "add", orNo: "OR123456" },
          { status: 201 },
        );
      }
      return Response.json(saved
        ? {
          ...adminApiResponse,
          payments: [
            ...adminApiResponse.payments,
            {
              orNo: "OR123456",
              payDate: "2026-12-10",
              amount: "1250.00",
              status: "Active",
              stamp: "ADD Test Admin",
            },
          ],
          totalPayments: "1850.00",
          balance: "650.00",
        }
        : adminApiResponse);
    },
  });
  assert.deepEqual(requests.map((request) => request.method), ["GET"]);

  await act(async () => button(document, "+ Add Payment").click());
  assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
  assert.ok(document.querySelector("#sales-payment-entry-heading"));
  await act(async () => button(document, "Cancel").click());
  assert.ok(document.querySelector("#sales-payments-title"));
  assert.deepEqual(requests.map((request) => request.method), ["GET"]);

  await act(async () => button(document, "+ Add Payment").click());
  const form = document.querySelector(".sales-payment-entry-dialog form");
  setValue(form.querySelector('[name="orNo"]'), "OR123456");
  setValue(form.querySelector('[name="payDate"]'), "2026-12-10");
  setValue(form.querySelector('[name="amount"]'), "1250.00");
  await act(async () => {
    form.dispatchEvent(new window.Event("submit", {
      bubbles: true,
      cancelable: true,
    }));
  });

  assert.deepEqual(
    requests.map((request) => request.method),
    ["GET", "POST", "GET"],
  );
  assert.deepEqual(JSON.parse(requests[1].body), {
    orNo: "OR123456",
    payDate: "2026-12-10",
    amount: "1250.00",
  });
  assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
  assert.ok(document.querySelector("#sales-payments-title"));
  assert.deepEqual(
    [...document.querySelectorAll(".price-history-total")]
      .map((item) => item.textContent.trim()),
    ["$2,500.00", "$1,850.00", "$650.00"],
  );
  assert.equal(document.body.textContent.includes("OR123456"), true);
});

test("User Payments view loads API records without admin controls", async (t) => {
  const requests = [];
  const document = await setup(t, {
    fetchHandler: async (input, options) => {
      requests.push({ input: String(input), options });
      return Response.json(apiResponse);
    },
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].input, "/api/sales/TR000099/payments");
  assert.equal(
    [...document.querySelectorAll(".price-history-total")][0].textContent.trim(),
    "$400.00",
  );
  assert.equal(document.body.textContent.includes("REAL0001"), true);
  assert.deepEqual(
    [...document.querySelectorAll(".sales-payments-table thead th")]
      .map((cell) => cell.textContent.trim()),
    ["OR No.", "Payment Date", "Amount"],
  );
  assert.equal(document.body.textContent.includes("Status"), false);
  assert.equal(document.body.textContent.includes("Stamp"), false);
  assert.equal(document.querySelector(".sales-payments-toolbar"), null);
  assert.equal(document.querySelector(".sales-payments-table button"), null);
});
