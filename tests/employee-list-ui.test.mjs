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
  fileURLToPath(new URL("../components/human-resources/employee-management.tsx", import.meta.url)),
  "utf8",
);
const stylesheet = fs.readFileSync(
  fileURLToPath(new URL("../app/globals.css", import.meta.url)),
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
const EmployeeManagement = exports.default;

const adminRows = [
  { empno: "E-001", lastname: "Santos", firstname: "Maria", gender: "F", birthdate: "1995-04-12", hiredate: "2024-01-15", sepdate: null, is_deleted: false, stamp: "CREATED system" },
  { empno: "E-004", lastname: "Garcia", firstname: "Miguel", gender: "M", birthdate: "1990-11-03", hiredate: "2023-08-01", sepdate: "2025-12-31", is_deleted: true, stamp: "EDIT Alex" },
];

async function setup(t, role, rows = adminRows) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const style = dom.window.document.createElement("style");
  style.textContent = stylesheet;
  dom.window.document.head.append(style);
  globalThis.fetch = async (input) => {
    const url = new URL(input, "http://localhost");
    const status = url.searchParams.get("status") ?? (role === "user" ? "active" : "all");
    const search = (url.searchParams.get("search") ?? "").toLowerCase();
    const filtered = rows.filter((row) =>
      (role === "user" || status === "all" ||
        (status === "active" ? !row.is_deleted : row.is_deleted)) &&
      (!search || [row.empno, row.lastname, row.firstname].some((value) =>
        value.toLowerCase().includes(search),
      )),
    );
    const visible = role === "user"
      ? filtered.filter((row) => !row.is_deleted).map((row) => ({
        empno: row.empno,
        lastname: row.lastname,
        firstname: row.firstname,
        gender: row.gender,
        birthdate: row.birthdate,
        hiredate: row.hiredate,
        sepdate: row.sepdate,
      }))
      : filtered.map((row) => ({
        empno: row.empno,
        lastname: row.lastname,
        firstname: row.firstname,
        gender: row.gender,
        birthdate: row.birthdate,
        hiredate: row.hiredate,
        sepdate: row.sepdate,
        status: row.is_deleted ? "Inactive" : "Active",
        stamp: row.stamp,
      }));
    return Response.json({
      employees: visible,
      status,
      statusCounts: role === "user"
        ? null
        : {
          all: rows.length,
          active: rows.filter((row) => !row.is_deleted).length,
          inactive: rows.filter((row) => row.is_deleted).length,
        },
      permissions: { showAdminColumns: role !== "user" },
    });
  };
  const root = createRoot(dom.window.document.querySelector("main"));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
    globalThis.fetch = oldFetch;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  });
  await act(async () => root.render(React.createElement(EmployeeManagement)));
  return dom.window.document;
}

test("Employee UI renders admin columns, status controls, and blank actions", async (t) => {
  const document = await setup(t, "admin");
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((th) => th.textContent),
    ["Emp No.", "Last Name", "First Name", "Gender", "Birth Date", "Hire Date", "Sep Date", "Status", "Stamp", "Actions"],
  );
  assert.deepEqual(
    [...document.querySelectorAll(".customer-status-tabs [role=tab]")].map((tab) => tab.textContent.trim()),
    ["Active (1)", "Inactive (1)", "All (2)"],
  );
  assert.deepEqual(
    [...document.querySelectorAll('tbody td[data-label="Status"] .customer-status-badge')]
      .map((badge) => badge.textContent),
    ["Active", "Inactive"],
  );
  assert.equal(document.querySelector("tbody tr td:last-child").textContent.includes("Edit"), false);
  assert.equal(document.querySelector("tbody tr td:last-child").textContent.includes("Delete"), false);
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector(".employee-empno-value")).color,
    "rgb(61, 117, 132)",
  );
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector(".employee-lastname-value")).whiteSpace,
    "nowrap",
  );
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector("thead th:nth-child(1)")).whiteSpace,
    "nowrap",
  );
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector("thead th:nth-child(5)")).whiteSpace,
    "nowrap",
  );
  assert.ok([...document.querySelectorAll(".employee-date-value")].every((value) =>
    document.defaultView.getComputedStyle(value).whiteSpace === "nowrap",
  ));
});

test("Employee UI omits admin-only columns and status controls for regular users", async (t) => {
  const document = await setup(t, "user");
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((th) => th.textContent),
    ["Emp No.", "Last Name", "First Name", "Gender", "Birth Date", "Hire Date", "Sep Date", "Actions"],
  );
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr:first-child td")].map((td) => td.dataset.label),
    ["Emp No.", "Last Name", "First Name", "Gender", "Birth Date", "Hire Date", "Sep Date", "Actions"],
  );
  assert.equal(document.querySelector(".customer-status-tabs"), null);
  assert.equal(document.querySelector("thead").textContent.includes("Status"), false);
  assert.equal(document.querySelector("thead").textContent.includes("Stamp"), false);
  const actionCell = document.querySelector('tbody td[data-label="Actions"]');
  assert.ok(actionCell);
  assert.ok(actionCell.querySelector(".department-row-actions"));
  assert.equal(actionCell.querySelector(".department-row-actions").childElementCount, 0);
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector(".employee-lastname-value")).color,
    document.defaultView.getComputedStyle(
      document.querySelector('tbody td[data-label="Last Name"]'),
    ).color,
  );
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector(".employee-lastname-value")).whiteSpace,
    "nowrap",
  );
  assert.ok([...document.querySelectorAll(".employee-date-value")].every((value) =>
    document.defaultView.getComputedStyle(value).whiteSpace === "nowrap",
  ));
});

test("Employee UI displays an em dash for null, empty, and unavailable separation dates", async (t) => {
  const unavailableSepDateRow = { ...adminRows[0], empno: "E-103" };
  delete unavailableSepDateRow.sepdate;
  const rows = [
    { ...adminRows[0], empno: "E-101", sepdate: null },
    { ...adminRows[0], empno: "E-102", sepdate: "" },
    unavailableSepDateRow,
  ];
  const document = await setup(t, "admin", rows);
  assert.deepEqual(
    [...document.querySelectorAll('td[data-label="Sep Date"] .employee-date-value')]
      .map((value) => value.textContent),
    ["—", "—", "—"],
  );
  assert.deepEqual(rows.map((row) => row.sepdate), [null, "", undefined]);
  assert.equal(Object.hasOwn(rows[2], "sepdate"), false);
});
