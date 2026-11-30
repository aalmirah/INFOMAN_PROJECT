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
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2017,
  },
}).outputText;
const exports = {};
vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(exports, (name) => require(name));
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
    permissions: { showAdminColumns: false },
  });
  const headers = [...document.querySelectorAll("thead th")].map((th) => th.textContent);
  assert.deepEqual(headers, ["Prod Code", "Description", "Unit", "Current Price", "Actions"]);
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
    permissions: { showAdminColumns: true },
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
      permissions: { showAdminColumns: true },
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
