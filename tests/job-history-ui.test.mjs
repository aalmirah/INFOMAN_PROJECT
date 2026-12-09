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
const stylesheet = fs.readFileSync(
  fileURLToPath(new URL("../app/globals.css", import.meta.url)),
  "utf8",
);
const source = fs.readFileSync(
  fileURLToPath(new URL("../components/human-resources/job-history-management.tsx", import.meta.url)),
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
const JobHistoryManagement = exports.default;

const activeAdminRecords = [
  {
    empno: "E-001",
    jobcode: "OLD1",
    deptcode: "D01",
    effdate: "2024-01-15",
    salary: "50000.00",
    status: "Active",
    stamp: "ADD HR Admin 2024-01-15",
  },
  {
    empno: "E-001",
    jobcode: "NEW1",
    deptcode: "D02",
    effdate: "2025-02-01",
    salary: 62500,
    status: "Active",
    stamp: "EDIT HR Admin 2025-02-01",
  },
];

const jobOptions = [
  { jobcode: "OLD1", jobdesc: "Clerk" },
  { jobcode: "NEW1", jobdesc: "Senior Engineer" },
  { jobcode: "NEW2", jobdesc: "Analyst" },
  { jobcode: "NEW3", jobdesc: "Lead Engineer" },
  { jobcode: "FUT1", jobdesc: "Future Role" },
];

const departmentOptions = [
  { deptcode: "D01", deptname: "Engineering" },
  { deptcode: "D02", deptname: "Operations" },
  { deptcode: "D03", deptname: "Analytics" },
  { deptcode: "D04", deptname: "Research" },
  { deptcode: "D05", deptname: "Future Department" },
];

const adminPermissions = {
  canView: true,
  canAdd: true,
  canEdit: true,
  canDelete: true,
  showAdminColumns: true,
};

async function setup(t, {
  records = activeAdminRecords,
  permissions = adminPermissions,
  employee = { empno: "E-001", firstname: "Maria", lastname: "Santos" },
  loadFailureCount = 0,
} = {}) {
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
  const style = dom.window.document.createElement("style");
  style.textContent = stylesheet;
  dom.window.document.head.append(style);
  const requests = [];
  const storedRecords = records.map((record) => ({ ...record }));
  let loadFailuresRemaining = loadFailureCount;
  globalThis.fetch = async (input, options = {}) => {
    const request = { url: String(input), ...options };
    requests.push(request);
    const url = new URL(input, "http://localhost");
    if (!options.method) {
      if (url.pathname === "/api/jobs") {
        return Response.json({ jobs: jobOptions });
      }
      if (url.pathname === "/api/departments") {
        return Response.json({ departments: departmentOptions });
      }
      if (loadFailuresRemaining > 0) {
        loadFailuresRemaining -= 1;
        return Response.json({ error: "History unavailable." }, { status: 503 });
      }
      return Response.json({ jobHistory: storedRecords });
    }
    if (options.method === "PATCH" && options.body) {
      const body = JSON.parse(options.body);
      if (body.action === "restore") {
        const path = url.pathname.split("/");
        const jobcode = decodeURIComponent(path.at(-2));
        const effdate = decodeURIComponent(path.at(-1));
        const record = storedRecords.find((row) =>
          row.jobcode === jobcode && row.effdate === effdate,
        );
        if (record) {
          record.status = "Active";
          record.stamp = "RESTORE HR Admin 2026-01-03";
        }
      }
    } else if (options.method === "DELETE") {
      const path = url.pathname.split("/");
      const jobcode = decodeURIComponent(path.at(-2));
      const effdate = decodeURIComponent(path.at(-1));
      const record = storedRecords.find((row) =>
        row.jobcode === jobcode && row.effdate === effdate,
      );
      if (record) {
        record.status = "Inactive";
        record.stamp = "DELETE HR Admin 2026-01-03";
      }
    }
    return Response.json({ success: true });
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
  await act(async () => root.render(
    React.createElement(JobHistoryManagement, {
      employee,
      employeeIsActive: true,
      permissions,
      onClose() {},
    }),
  ));
  return { document: dom.window.document, requests, storedRecords };
}

async function setInputValue(input, value) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      input.constructor.prototype,
      "value",
    ).set;
    setter.call(input, value);
    const propsKey = Object.keys(input).find((key) =>
      key.startsWith("__reactProps$"),
    );
    const onChange = propsKey ? input[propsKey].onChange : null;
    assert.equal(typeof onChange, "function");
    onChange({ target: input, currentTarget: input });
  });
}

async function dispatchSubmit(form) {
  await act(async () => {
    form.dispatchEvent(new form.ownerDocument.defaultView.Event("submit", {
      bubbles: true,
      cancelable: true,
    }));
  });
}

function historyGetCount(requests) {
  return requests.filter((request) =>
    !request.method &&
    new URL(request.url, "http://localhost").pathname.endsWith("/job-history"),
  ).length;
}

test("regular users see active history only, without administrative columns, and future records are not current", async (t) => {
  const records = [
    { empno: "E-001", jobcode: "FUT1", deptcode: "D03", effdate: "9999-12-31", salary: 70000 },
    { empno: "E-001", jobcode: "OLD1", deptcode: "D01", effdate: "2024-01-15", salary: 50000 },
    { empno: "E-001", jobcode: "NEW1", deptcode: "D02", effdate: "2025-02-01", salary: 62500 },
  ];
  const { document } = await setup(t, {
    records,
    permissions: { ...adminPermissions, showAdminColumns: false },
  });
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((cell) => cell.textContent),
    ["Eff Date", "Job", "Department", "Salary", "Actions"],
  );
  assert.deepEqual(
    [...document.querySelectorAll('tbody td[data-label="Salary"] .department-cell-value')]
      .map((cell) => cell.textContent),
    ["$70,000.00", "$62,500.00", "$50,000.00"],
  );
  assert.equal(document.body.textContent.includes("₱"), false);
  assert.deepEqual(
    [...document.querySelectorAll("tbody tr")].map((row) =>
      row.querySelector('[data-label="Job"] .job-history-job-name').textContent,
    ),
    ["FUT1 — Future Role", "NEW1 — Senior Engineer", "OLD1 — Clerk"],
  );
  assert.equal(document.querySelector("thead").textContent.includes("Status"), false);
  assert.equal(document.querySelector("thead").textContent.includes("Stamp"), false);
  const currentJobCell = [...document.querySelectorAll('tbody td[data-label="Job"]')]
    .find((cell) => cell.textContent.includes("NEW1"));
  assert.equal(
    currentJobCell.querySelector(".job-history-job-cell").textContent,
    "NEW1 — Senior Engineer Current",
  );
  assert.equal(document.querySelector('[aria-label="Current assignment"]'), null);
  assert.equal(
    document.querySelector('[data-label="Job"] .is-future')?.textContent,
    "Future",
  );
  assert.equal(document.querySelector('[aria-label="Current assignment"]'), null);
  assert.equal(document.querySelector(".job-history-status-tabs"), null);
  assert.equal(document.querySelector(".job-history-privacy-notice"), null);
  assert.match(document.querySelector("#job-history-dialog-title").textContent, /E-001/);
  assert.equal(document.querySelector(".customer-dialog-subtitle").textContent, "Maria Santos");
  assert.ok(document.querySelector("tbody tr:first-child .is-future"));
  assert.ok(document.querySelector("tbody tr:nth-child(2) .job-history-record-marker:not(.is-future)"));
  assert.equal(
    document.defaultView.getComputedStyle(
      document.querySelector("tbody tr:nth-child(2) .job-history-job-cell"),
    ).display,
    "inline-flex",
  );
  assert.equal(
    document.defaultView.getComputedStyle(
      document.querySelector("tbody tr:nth-child(2) .job-history-record-marker"),
    ).whiteSpace,
    "nowrap",
  );
});

test("admins see deleted rows shaded with status and stamp, but deleted and future records are not current", async (t) => {
  const records = [
    ...activeAdminRecords,
    {
      empno: "E-001",
      jobcode: "DEL1",
      deptcode: "D04",
      effdate: "2026-01-01",
      salary: 80000,
      status: "Inactive",
      stamp: "DELETE HR Admin 2026-01-01",
    },
    {
      empno: "E-001",
      jobcode: "FUT1",
      deptcode: "D05",
      effdate: "9999-12-31",
      salary: 90000,
      status: "Active",
      stamp: "ADD HR Admin 2026-01-02",
    },
  ];
  const { document } = await setup(t, { records });
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((cell) => cell.textContent),
    ["Eff Date", "Job", "Department", "Salary", "Status", "Stamp", "Actions"],
  );
  assert.equal(document.querySelectorAll("tbody tr").length, 3);
  assert.deepEqual(
    [...document.querySelectorAll('tbody td[data-label="Salary"] .department-cell-value')]
      .map((cell) => cell.textContent),
    ["$90,000.00", "$62,500.00", "$50,000.00"],
  );
  assert.equal(document.body.textContent.includes("₱"), false);
  assert.equal(document.querySelectorAll('tbody tr [aria-label^="Restore Job History"]').length, 0);
  const toolbar = document.querySelector(".job-history-toolbar");
  const controls = document.querySelector(".job-history-controls");
  assert.equal(document.defaultView.getComputedStyle(toolbar).alignItems, "flex-start");
  assert.equal(document.defaultView.getComputedStyle(controls).alignItems, "flex-start");
  assert.equal(
    document.querySelector(".job-history-status-tabs").parentElement,
    document.querySelector(".job-history-add-button").parentElement,
  );
  const actionButtons = document.querySelectorAll(
    'tbody tr:first-child .job-history-row-actions .customer-action-button',
  );
  assert.equal(actionButtons.length, 2);
  assert.equal(
    document.defaultView.getComputedStyle(
      actionButtons[0].parentElement,
    ).flexWrap,
    "nowrap",
  );
  assert.equal(
    document.defaultView.getComputedStyle(actionButtons[0]).minHeight,
    "2.25rem",
  );
  const currentRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.textContent.includes("NEW1"));
  assert.equal(
    currentRow.querySelector(".job-history-record-marker")?.textContent,
    "Current",
  );
  assert.equal(document.querySelector('[aria-label="Current assignment"]'), null);
  await act(async () => {
    [...document.querySelectorAll('[role="tab"]')]
      .find((button) => button.textContent.includes("Inactive"))
      .click();
  });
  const deletedRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.textContent.includes("DEL1"));
  assert.ok(deletedRow);
  assert.ok(deletedRow.classList.contains("customer-row--inactive"));
  assert.equal(deletedRow.querySelector('[data-label="Status"]').textContent.includes("Inactive"), true);
  assert.equal(deletedRow.querySelector('[data-label="Stamp"]').textContent.includes("DELETE HR Admin"), true);
  assert.equal(
    deletedRow.querySelector('[data-label="Salary"] .department-cell-value').textContent,
    "$80,000.00",
  );
  assert.equal(document.body.textContent.includes("₱"), false);
  assert.equal(deletedRow.querySelectorAll("button").length, 1);
  assert.ok(deletedRow.querySelector('[aria-label="Restore Job History DEL1 effective 2026-01-01"]'));
  assert.equal(deletedRow.querySelector(".job-history-record-marker"), null);
  await act(async () => {
    [...document.querySelectorAll('[role="tab"]')]
      .find((button) => button.textContent.includes("All"))
      .click();
  });
  assert.equal(
    [...document.querySelectorAll("tbody tr")]
      .find((row) => row.textContent.includes("FUT1"))
      .querySelector(".is-future").textContent,
    "Future",
  );
});

test("admins can restore inactive records after confirmation and see them in active history", async (t) => {
  const deletedRecord = {
    empno: "E-001",
    jobcode: "DEL1",
    deptcode: "D04",
    effdate: "2026-01-01",
    salary: 80000,
    status: "Inactive",
    stamp: "DELETE HR Admin 2026-01-02",
  };
  const { document, requests, storedRecords } = await setup(t, {
    records: [...activeAdminRecords, deletedRecord],
  });
  await act(async () => {
    [...document.querySelectorAll('[role="tab"]')]
      .find((button) => button.textContent.includes("Inactive"))
      .click();
  });

  const restore = document.querySelector(
    '[aria-label="Restore Job History DEL1 effective 2026-01-01"]',
  );
  assert.ok(restore);
  await act(async () => restore.click());
  assert.match(document.querySelector('[role="alertdialog"]').textContent, /Restore the Job History record/);
  await act(async () => {
    document.querySelector('[role="alertdialog"] .customer-dialog-cancel').click();
  });
  assert.equal(requests.filter((request) => request.method === "PATCH").length, 0);

  await act(async () => {
    document.querySelector(
      '[aria-label="Restore Job History DEL1 effective 2026-01-01"]',
    ).click();
  });
  await act(async () => {
    document.querySelector('[role="alertdialog"] button.button-primary').click();
  });

  const restoreRequest = requests.find((request) => request.method === "PATCH");
  assert.equal(
    restoreRequest.url,
    "/api/employees/E-001/job-history/DEL1/2026-01-01",
  );
  assert.deepEqual(JSON.parse(restoreRequest.body), { action: "restore" });
  assert.equal(storedRecords.find((record) => record.jobcode === "DEL1").status, "Active");
  assert.equal(historyGetCount(requests), 2);
  assert.match(document.querySelector(".job-history-success").textContent, /restored successfully/);
  assert.ok([...document.querySelectorAll("tbody tr")].some((row) => row.textContent.includes("DEL1")));
  assert.equal(
    document.querySelector('[aria-label="Restore Job History DEL1 effective 2026-01-01"]'),
    null,
  );
});

test("employees with no history see table headers and a centered empty message", async (t) => {
  const { document } = await setup(t, { records: [] });
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((cell) => cell.textContent),
    ["Eff Date", "Job", "Department", "Salary", "Status", "Stamp", "Actions"],
  );
  const emptyCell = document.querySelector(".job-history-empty-cell");
  assert.equal(emptyCell.textContent, "No job history found.");
  assert.equal(emptyCell.getAttribute("colspan"), "7");
  assert.ok(document.querySelector(".job-history-add-button"));
  assert.equal(emptyCell.querySelector("button"), null);
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  assert.equal(document.querySelector('[aria-label="Current assignment"]'), null);
  assert.equal(document.querySelector(".job-history-privacy-notice"), null);
});

test("add validates form fields, submits against the selected employee, and reloads history", async (t) => {
  const { document, requests } = await setup(t);
  await act(async () => {
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent.includes("Add History"))
      .click();
  });
  const editor = document.querySelector('[aria-label="Add Job History form"]');
  const form = editor.querySelector("form");
  assert.ok(form);
  assert.equal(document.defaultView.getComputedStyle(editor).overflowX, "hidden");
  assert.equal(document.defaultView.getComputedStyle(form).display, "grid");
  assert.equal(document.defaultView.getComputedStyle(form.querySelector("select")).minWidth, "0");
  assert.equal(editor.querySelector(".customer-dialog-subtitle").textContent, "Assignment details");
  assert.equal(form.querySelector('[name="empno"]').value, "E-001");
  assert.equal(form.querySelector('[name="empno"]').readOnly, true);
  await dispatchSubmit(form);
  assert.match(form.querySelector('[role="alert"]').textContent, /Job Code is required/);
  assert.equal(requests.filter((request) => request.method === "POST").length, 0);

  await setInputValue(form.querySelector('[name="jobcode"]'), "NEW2");
  await setInputValue(form.querySelector('[name="deptcode"]'), "D03");
  await setInputValue(form.querySelector('[name="effdate"]'), "2026-01-10");
  await setInputValue(form.querySelector('[name="salary"]'), "70000.25");
  await dispatchSubmit(form);
  const addRequest = requests.find((request) => request.method === "POST");
  assert.ok(addRequest, form.querySelector('[role="alert"]')?.textContent);
  assert.equal(addRequest.url, "/api/employees/E-001/job-history");
  assert.deepEqual(JSON.parse(addRequest.body), {
    jobcode: "NEW2",
    deptcode: "D03",
    effdate: "2026-01-10",
    salary: "70000.25",
  });
  assert.equal(historyGetCount(requests), 2);
  assert.match(document.querySelector(".job-history-success").textContent, /added successfully/);
});

test("edit uses the original record keys and does not create a new record", async (t) => {
  const { document, requests } = await setup(t);
  await act(async () => {
    document.querySelector('[aria-label="Edit Job History OLD1 effective 2024-01-15"]').click();
  });
  const form = document.querySelector('[aria-label="Edit Job History form"] form');
  assert.equal(form.querySelector('[name="jobcode"]').value, "OLD1");
  assert.equal(form.querySelector('[name="effdate"]').value, "2024-01-15");
  await setInputValue(form.querySelector('[name="jobcode"]'), "NEW3");
  await setInputValue(form.querySelector('[name="effdate"]'), "2024-02-01");
  await dispatchSubmit(form);
  const editRequest = requests.find((request) => request.method === "PATCH");
  assert.equal(
    editRequest.url,
    "/api/employees/E-001/job-history/OLD1/2024-01-15",
  );
  assert.deepEqual(JSON.parse(editRequest.body), {
    jobcode: "NEW3",
    deptcode: "D01",
    effdate: "2024-02-01",
    salary: "50000.00",
  });
  assert.equal(requests.filter((request) => request.method === "POST").length, 0);
});

test("delete requires confirmation, calls soft-delete endpoint, and refreshes the list", async (t) => {
  const { document, requests } = await setup(t);
  await act(async () => {
    document.querySelector('[aria-label="Delete Job History OLD1 effective 2024-01-15"]').click();
  });
  assert.ok(document.querySelector('[role="alertdialog"]'));
  await act(async () => {
    document.querySelector('[role="alertdialog"] .customer-dialog-cancel').click();
  });
  assert.equal(requests.filter((request) => request.method === "DELETE").length, 0);
  await act(async () => {
    document.querySelector('[aria-label="Delete Job History OLD1 effective 2024-01-15"]').click();
  });
  await act(async () => {
    document.querySelector('[role="alertdialog"] .customer-confirm-button').click();
  });
  const deleteRequest = requests.find((request) => request.method === "DELETE");
  assert.equal(
    deleteRequest.url,
    "/api/employees/E-001/job-history/OLD1/2024-01-15",
  );
  assert.equal(historyGetCount(requests), 2);
  assert.match(document.querySelector(".job-history-success").textContent, /deleted successfully/);
});

test("history loading errors are shown and can be retried", async (t) => {
  const { document, requests } = await setup(t, { loadFailureCount: 1 });
  assert.match(document.querySelector('[role="alert"]').textContent, /History unavailable/);
  await act(async () => {
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent.trim() === "Retry")
      .click();
  });
  assert.equal(historyGetCount(requests), 2);
  assert.ok(document.querySelector("tbody"));
  assert.equal(document.querySelector('[role="alert"]'), null);
});
