import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import fs from "node:fs";

const require = createRequire(import.meta.url);
const source = fs.readFileSync(
  fileURLToPath(new URL("../components/human-resources/job-management.tsx", import.meta.url)),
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
vm.runInThisContext(`(function(exports, require) { ${compiled}\n})`)(exports, require);
const JobManagement = exports.default;

const initialJobs = [
  { jobcode: "ENG1", jobdesc: "Engineer", is_deleted: false, stamp: "ADD Alex Admin 2026-12-01 09:00 AM" },
  { jobcode: "OLD1", jobdesc: "Old Clerk", is_deleted: true, stamp: "DELETE Alex Admin 2026-12-02 09:00 AM" },
];

function responseFor(role, rows, status) {
  const showAdminColumns = role !== "user";
  const jobs = rows.map((job) => {
    const actions = job.is_deleted ? ["restore"] : ["edit", "delete"];
    return showAdminColumns
      ? { ...job, actions }
      : { jobcode: job.jobcode, jobdesc: job.jobdesc, actions };
  });
  return Response.json({
    jobs,
    status: role === "user" ? "active" : status,
    statusCounts: showAdminColumns
      ? { all: 2, active: 1, inactive: 1 }
      : null,
    permissions: {
      canAdd: true,
      canEdit: true,
      canDelete: true,
      showAdminColumns,
    },
  });
}

async function setup(t, role, fetchHandler) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.fetch = (input, options) => fetchHandler(input, options, role);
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
  await act(async () => root.render(React.createElement(JobManagement)));
  return dom.window.document;
}

function button(document, text, container = document) {
  const result = [...container.querySelectorAll("button")]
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
    new document.defaultView.Event("submit", { bubbles: true, cancelable: true }),
  );
}

test("Admin Job table renders status, stamp, search, and status filters", async (t) => {
  const document = await setup(t, "admin", async (input) => {
    const status = new URL(input, "http://localhost").searchParams.get("status") ?? "all";
    return responseFor(
      "admin",
      initialJobs.filter((job) =>
        status === "all" ||
        (status === "active" ? !job.is_deleted : job.is_deleted),
      ),
      status,
    );
  });

  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((th) => th.textContent),
    ["Job Code", "Job Description", "Status", "Stamp", "Actions"],
  );
  assert.equal(
    document.querySelector('input[type="search"]').placeholder,
    "Search by code or description...",
  );
  assert.deepEqual(
    [...document.querySelectorAll(".customer-status-tabs [role=tab]")].map((tab) =>
      tab.textContent.trim(),
    ),
    ["Active (1)", "Inactive (1)", "All (2)"],
  );
});

test("User sees active Jobs only and no Status, Stamp, or inactive filters", async (t) => {
  let requestedUrl;
  const document = await setup(t, "user", async (input) => {
    requestedUrl = input;
    return responseFor("user", initialJobs.filter((job) => !job.is_deleted), "active");
  });

  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((th) => th.textContent),
    ["Job Code", "Job Description", "Actions"],
  );
  assert.equal(document.querySelector(".customer-status-tabs"), null);
  assert.equal(document.querySelector("tbody").textContent.includes("OLD1"), false);
  assert.equal(document.querySelector("thead").textContent.includes("Stamp"), false);
  assert.equal(new URL(requestedUrl, "http://localhost").searchParams.has("status"), false);
});

test("Add Job validates fields and prevents duplicate submissions", async (t) => {
  let resolveSave;
  const pendingSave = new Promise((resolve) => { resolveSave = resolve; });
  const calls = [];
  const document = await setup(t, "admin", async (_input, options) => {
    if (!options?.method) return responseFor("admin", initialJobs, "all");
    calls.push({ method: options.method, body: JSON.parse(options.body) });
    return pendingSave;
  });

  await act(async () => button(document, "+ Add Job").click());
  const fields = document.querySelectorAll(".customer-form-field input");
  assert.equal(fields[0].maxLength, 4);
  assert.equal(fields[1].maxLength, 20);
  const description = "A".repeat(20);
  await act(async () => {
    setValue(fields[0], "QA01");
    setValue(fields[1], description);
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
    body: { jobcode: "QA01", jobdesc: description },
  });

  await act(async () => {
    resolveSave(Response.json({ success: true }, { status: 201 }));
    await pendingSave;
  });
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.match(document.querySelector('[role="status"]').textContent, /added successfully/i);
});

test("Edit, Delete, and Restore send the expected operations", async (t) => {
  const jobs = initialJobs.map((job) => ({ ...job }));
  const calls = [];
  const document = await setup(t, "admin", async (input, options) => {
    if (!options?.method) {
      const params = new URL(input, "http://localhost").searchParams;
      const status = params.get("status") ?? "all";
      const search = params.get("search") ?? "";
      const selected = jobs.filter((job) =>
        (status === "all" ||
          (status === "active" ? !job.is_deleted : job.is_deleted)) &&
        (!search ||
          job.jobcode.toLowerCase().includes(search.toLowerCase()) ||
          (job.jobdesc ?? "").toLowerCase().includes(search.toLowerCase())),
      );
      return responseFor("admin", selected, status);
    }

    const body = JSON.parse(options.body);
    calls.push({ method: options.method, body });
    const job = jobs.find((item) => item.jobcode === body.jobcode);
    if (body.action === "edit") job.jobdesc = body.jobdesc;
    if (body.action === "delete") job.is_deleted = true;
    if (body.action === "restore") job.is_deleted = false;
    return Response.json({ success: true });
  });

  await act(async () => button(document, "Edit").click());
  const descriptionInput = document.querySelectorAll(".customer-form-field input")[1];
  await act(async () => setValue(descriptionInput, "Senior Engineer"));
  await act(async () => submitForm(document));
  assert.deepEqual(calls[0], {
    method: "PATCH",
    body: { action: "edit", jobcode: "ENG1", jobdesc: "Senior Engineer" },
  });

  const activeRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent.includes("ENG1"));
  await act(async () => button(activeRow, "Delete").click());
  let confirmation = document.querySelector(".customer-confirmation-dialog");
  assert.equal(confirmation.querySelector("h2").textContent, "Confirm Delete");
  await act(async () => button(confirmation, "Delete").click());
  await act(async () => Promise.resolve());
  assert.deepEqual(calls[1], {
    method: "PATCH",
    body: { action: "delete", jobcode: "ENG1" },
  });

  const inactiveRow = [...document.querySelectorAll("tbody tr")]
    .find((row) => row.cells[0].textContent.includes("ENG1"));
  await act(async () => button(inactiveRow, "Restore").click());
  confirmation = document.querySelector(".customer-confirmation-dialog");
  await act(async () => button(confirmation, "Restore").click());
  await act(async () => Promise.resolve());
  assert.deepEqual(calls[2], {
    method: "PATCH",
    body: { action: "restore", jobcode: "ENG1" },
  });
});
