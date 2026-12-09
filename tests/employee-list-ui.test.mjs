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
const validationSource = fs.readFileSync(
  fileURLToPath(new URL("../lib/human-resources/employee-validation.ts", import.meta.url)),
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
const validationCompiled = ts.transpileModule(validationSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2017,
  },
}).outputText;
const validationExports = {};
vm.runInThisContext(`(function(exports) { ${validationCompiled}\n})`)(validationExports);
const exports = {};
vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(
  exports,
  (name) => {
    if (name === "@/lib/human-resources/employee-validation") {
      return validationExports;
    }
    if (name === "@/components/human-resources/job-history-management") {
      return {
        default: ({ employee }) => React.createElement(
          "section",
          { role: "dialog" },
          React.createElement("h2", null, `Job History — Employee ${employee.empno}`),
        ),
      };
    }
    return require(name);
  },
);
const EmployeeManagement = exports.default;

const adminRows = [
  { empno: "E-001", lastname: "Santos", firstname: "Maria", gender: "F", birthdate: "1995-04-12", hiredate: "2024-01-15", sepdate: null, is_deleted: false, stamp: "CREATED system" },
  { empno: "E-004", lastname: "Garcia", firstname: "Miguel", gender: "M", birthdate: "1990-11-03", hiredate: "2023-08-01", sepdate: "2025-12-31", is_deleted: true, stamp: "EDIT Alex" },
];

async function setup(t, role, rows = adminRows, canViewJobHistory = role !== "user") {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldHTMLElement = globalThis.HTMLElement;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const employeeRequests = [];
  const historyRequests = [];
  const style = dom.window.document.createElement("style");
  style.textContent = stylesheet;
  dom.window.document.head.append(style);
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/job-history")) {
      historyRequests.push({ url: String(input), ...options });
      return Response.json({ jobHistory: [] });
    }
    if (options.method) {
      employeeRequests.push({ url: String(input), ...options });
      return Response.json({ success: true });
    }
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
      permissions: {
        showAdminColumns: role !== "user",
        canAdd: role !== "user",
        canEdit: role !== "user",
        canDelete: role !== "user",
      },
    });
  };
  const root = createRoot(dom.window.document.querySelector("main"));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
    globalThis.HTMLElement = oldHTMLElement;
    globalThis.fetch = oldFetch;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  });
  await act(async () => root.render(React.createElement(EmployeeManagement, {
    jobHistoryPermissions: {
      canView: canViewJobHistory,
      canAdd: role !== "user",
      canEdit: role !== "user",
      canDelete: role !== "user",
      showAdminColumns: role !== "user",
    },
  })));
  dom.window.document.employeeRequests = employeeRequests;
  dom.window.document.historyRequests = historyRequests;
  return dom.window.document;
}

test("Employee UI renders admin columns, status controls, and permitted actions", async (t) => {
  const rows = [
    { ...adminRows[0], stamp: "EDITED Rich Anne 2026-12-08 01:53 PM" },
    adminRows[1],
  ];
  const document = await setup(t, "admin", rows);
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
  const stamp = document.querySelector(".department-stamp");
  assert.equal(stamp.textContent, "EDITED Rich Anne 2026-12-08 01:53 PM");
  assert.equal(document.defaultView.getComputedStyle(stamp).whiteSpace, "normal");
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr:first-child td:last-child button")]
      .map((button) => button.textContent.trim()),
    ["Edit", "Delete", "History"],
  );
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr:last-child td:last-child button")]
      .map((button) => button.textContent.trim()),
    ["Restore"],
  );
  const actionLayout = document.querySelector(".employee-actions-layout");
  const firstActionRow = document.querySelector(".employee-actions-primary-row");
  const editAction = firstActionRow.querySelector(".employee-action-edit");
  const deleteAction = firstActionRow.querySelector(".employee-action-delete");
  const historyAction = actionLayout.querySelector(".employee-history-button");
  assert.equal(document.defaultView.getComputedStyle(firstActionRow).display, "grid");
  assert.equal(
    document.defaultView.getComputedStyle(firstActionRow).gridTemplateColumns,
    "repeat(2, minmax(0, 1fr))",
  );
  assert.equal(document.defaultView.getComputedStyle(actionLayout).flexDirection, "column");
  assert.equal(document.defaultView.getComputedStyle(editAction).width, "100%");
  assert.equal(document.defaultView.getComputedStyle(deleteAction).width, "100%");
  assert.equal(document.defaultView.getComputedStyle(historyAction).width, "100%");
  const actionButtonStyles = [editAction, deleteAction, historyAction].map((button) =>
    document.defaultView.getComputedStyle(button),
  );
  assert.ok(actionButtonStyles.every((style) => style.minHeight === "2.25rem"));
  assert.equal(actionButtonStyles[0].padding, actionButtonStyles[1].padding);
  assert.equal(actionButtonStyles[0].fontSize, actionButtonStyles[1].fontSize);
  await act(async () => historyAction.click());
  assert.match(document.querySelector('[role="dialog"] h2').textContent, /Employee E-001/);
  assert.ok([...document.querySelectorAll("button")].some((button) =>
    button.textContent.includes("Add Employee"),
  ));
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector(".employee-empno-value")).color,
    "rgb(61, 117, 132)",
  );
  assert.equal(
    document.defaultView.getComputedStyle(document.querySelector(".employee-lastname-value")).whiteSpace,
    "nowrap",
  );
  const dateFontSize = document.defaultView.getComputedStyle(
    document.querySelector(".employee-date-value"),
  ).fontSize;
  assert.ok(
    [...document.querySelectorAll("tbody tr:first-child td:nth-child(-n + 4) .department-cell-value")]
      .every((value) => document.defaultView.getComputedStyle(value).fontSize === dateFontSize),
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

test("Employee UI confirms deletion and restore", async (t) => {
  const document = await setup(t, "admin");
  await act(async () => {
    document.querySelector('[aria-label="Delete employee E-001"]').click();
  });
  assert.match(
    document.querySelector('[role="dialog"]').textContent,
    /record and related records will be retained/,
  );
  await act(async () => {
    document.querySelector('[role="dialog"] .customer-confirm-button').click();
  });
  const deleteRequest = document.employeeRequests.at(-1);
  assert.equal(deleteRequest.method, "PATCH");
  assert.deepEqual(JSON.parse(deleteRequest.body), { action: "delete" });

  await act(async () => {
    document.querySelector('[aria-label="Restore employee E-004"]').click();
  });
  await act(async () => {
    document.querySelector('[role="dialog"] .customer-confirm-button').click();
  });
  const restoreRequest = document.employeeRequests.at(-1);
  assert.equal(restoreRequest.method, "PATCH");
  assert.deepEqual(JSON.parse(restoreRequest.body), { action: "restore" });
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
  assert.equal(actionCell.querySelector(".department-row-actions").childElementCount, 1);
  assert.equal(actionCell.querySelector(".employee-actions-primary-row").childElementCount, 0);
  assert.equal(actionCell.querySelector(".employee-history-button"), null);
  assert.equal(
    [...document.querySelectorAll("button")].some((button) =>
      button.textContent.includes("Add Employee"),
    ),
    false,
  );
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

test("regular users with View Job History permission can open it but do not see administrative columns", async (t) => {
  const document = await setup(t, "user", adminRows, true);
  const historyButton = document.querySelector(
    '[aria-label="View Job History for employee E-001"]',
  );
  assert.ok(historyButton);
  await act(async () => historyButton.click());
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.match(dialog.textContent, /Employee E-001/);
});

test("users without View Job History cannot open the Job History dialog", async (t) => {
  const document = await setup(t, "user", adminRows, false);

  assert.equal(
    document.querySelector('[aria-label="View Job History for employee E-001"]'),
    null,
  );
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.equal(document.historyRequests.length, 0);
});

test("Employee Add and Edit forms follow the wireframe and omit system-managed fields", async (t) => {
  const rows = [
    { ...adminRows[0], sepdate: "2025-01-15" },
    adminRows[1],
  ];
  const document = await setup(t, "admin", rows);
  const addButton = [...document.querySelectorAll("button")]
    .find((button) => button.textContent.includes("Add Employee"));
  assert.ok(addButton.classList.contains("customer-add-button"));
  await act(async () => {
    addButton.click();
  });
  let dialog = document.querySelector('[role="dialog"]');
  assert.ok(document.querySelector(".customer-modal-layer"));
  assert.equal(document.querySelector(".customer-modal-overlay"), null);
  assert.match(
    stylesheet,
    /\.customer-modal-backdrop\s*\{[^}]*backdrop-filter:\s*blur\(5px\);/,
  );
  assert.equal(dialog.querySelector("h2").textContent, "Add Employee");
  assert.deepEqual(
    [...dialog.querySelectorAll("label span")].map((label) => label.textContent),
    [
      "Employee No.",
      "Gender",
      "First Name",
      "Last Name",
      "Birth Date",
      "Hire Date",
      "Separation Date (optional)",
    ],
  );
  assert.equal(dialog.querySelector('[name="empno"]').readOnly, false);
  assert.equal(dialog.querySelector('[name="empno"]').placeholder, "e.g. 12345");
  assert.equal(dialog.querySelector('[name="gender"] option[value="F"]').textContent, "Female");
  assert.equal(dialog.querySelector('[name="gender"] option[value="M"]').textContent, "Male");
  assert.equal(dialog.querySelector('[name="firstname"]').placeholder, "e.g. Maria");
  assert.equal(dialog.querySelector('[name="lastname"]').placeholder, "e.g. Santos");
  assert.equal(dialog.querySelector('[name="birthdate"]').placeholder, "YYYY-MM-DD");
  assert.equal(dialog.querySelector('[name="hiredate"]').placeholder, "YYYY-MM-DD");
  assert.equal(dialog.querySelector('[name="sepdate"]').placeholder, "YYYY-MM-DD");
  assert.equal(dialog.querySelector('[name="status"]'), null);
  assert.equal(dialog.querySelector('[name="stamp"]'), null);
  assert.equal(dialog.querySelector('[name="actor"]'), null);

  await act(async () => {
    document.querySelector('[aria-label="Close employee form"]').click();
    document.querySelector('[aria-label="Edit employee E-001"]').click();
  });
  dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog.querySelector("h2").textContent, "Edit Employee");
  assert.equal(dialog.querySelector('[name="empno"]').readOnly, true);
  assert.equal(dialog.querySelector('[name="empno"]').value, "E-001");
  assert.equal(dialog.querySelector('[name="firstname"]').value, "Maria");
  assert.equal(dialog.querySelector('[name="lastname"]').value, "Santos");
  const separationDateInput = dialog.querySelector('[name="sepdate"]');
  assert.equal(separationDateInput.value, "2025-01-15");
  assert.equal(separationDateInput.readOnly, false);
  assert.equal(dialog.querySelector('[name="empno"]').getAttribute("placeholder"), null);
  assert.equal(dialog.querySelector('[name="status"]'), null);
  assert.equal(dialog.querySelector('[name="stamp"]'), null);
  assert.equal(dialog.querySelector('[name="actor"]'), null);

  await act(async () => {
    dialog.querySelector('button[type="submit"]').click();
  });
  const editRequest = document.employeeRequests.at(-1);
  assert.equal(editRequest.method, "PATCH");
  assert.deepEqual(JSON.parse(editRequest.body), {
    lastname: "Santos",
    firstname: "Maria",
    gender: "F",
    birthdate: "1995-04-12",
    hiredate: "2024-01-15",
    sepdate: "2025-01-15",
  });
});

test("Employee Edit validates separation date against hire date", async (t) => {
  const rows = [
    { ...adminRows[0], sepdate: "2023-12-31" },
    adminRows[1],
  ];
  const document = await setup(t, "admin", rows);
  await act(async () => {
    document.querySelector('[aria-label="Edit employee E-001"]').click();
  });
  const dialog = document.querySelector('[role="dialog"]');
  await act(async () => {
    dialog.querySelector('button[type="submit"]').click();
  });
  assert.match(
    dialog.querySelector('[role="alert"]').textContent,
    /cannot be earlier than Hire Date/,
  );
  assert.equal(document.employeeRequests.length, 0);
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
