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

function compile(path, dependencies = {}) {
  const source = fs.readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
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
    (name) => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name),
  );
  return exports;
}

const rightsLibrary = compile("../lib/user-management/rights.ts");
const RightsDialog = compile("../components/user-management/rights-dialog.tsx", {
  "@/lib/user-management/rights": rightsLibrary,
}).default;

let id = 0;
const modules = [
  ["CUSTOMER", "Customer", 3],
  ["PRODUCT", "Product", 6],
  ["HR", "Human Resources", 13],
  ["SALES", "Sales", 7],
  ["REPORTS", "Reports", 7],
].map(([code, name, count]) => {
  id += 1;
  const access = { id, label: "Module Access" };
  return {
    code,
    name,
    access,
    rights: Array.from({ length: count }, () => {
      id += 1;
      return { id, label: `Right ${id}` };
    }),
  };
});

function allRightIds() {
  return modules.flatMap((module) => [
    module.access.id,
    ...module.rights.map((right) => right.id),
  ]);
}

const customerAccessId = modules[0].access.id;
const customerActionIds = modules[0].rights.map((right) => right.id);

test("selected action rights require the matching Module Access in every module", () => {
  for (const moduleRow of modules) {
    const actionId = moduleRow.rights[0].id;
    assert.equal(rightsLibrary.hasAccessForSelectedActions([moduleRow], [actionId]), false);
    assert.equal(
      rightsLibrary.hasAccessForSelectedActions([moduleRow], [moduleRow.access.id]),
      true,
    );
    assert.equal(
      rightsLibrary.hasAccessForSelectedActions(
        [moduleRow],
        [moduleRow.access.id, actionId],
      ),
      true,
    );
  }
});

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
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };

  const root = createRoot(dom.window.document.querySelector("main"));
  const calls = { closed: 0, saved: 0 };
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
    globalThis.fetch = oldFetch;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  });
  await act(async () => {
    root.render(React.createElement(RightsDialog, {
      userId: "test-user",
      userName: "Test User",
      userEmail: "test@example.invalid",
      onClose: () => { calls.closed += 1; },
      onSaved: () => { calls.saved += 1; },
    }));
  });
  return { document: dom.window.document, calls };
}

function button(document, text) {
  const result = [...document.querySelectorAll("button")].find((item) => item.textContent === text);
  assert.ok(result, `Missing button: ${text}`);
  return result;
}

test("loading, module selection, unsaved changes and successful save", async (t) => {
  let resolveLoad;
  const load = new Promise((resolve) => { resolveLoad = resolve; });
  let savedBody;
  const { document, calls } = await setup(t, async (_url, options) => {
    if (!options.method) return load;
    savedBody = JSON.parse(options.body);
    return Response.json({ changed: 2 });
  });
  assert.match(document.body.textContent, /Loading rights/);
  await act(async () => {
    resolveLoad(Response.json({ modules, selected: [1] }));
    await load;
  });

  assert.equal(document.querySelector("#um-rights-title").textContent, "Rights — Test User");
  assert.equal(document.querySelector("#um-rights-email").textContent, "test@example.invalid");
  assert.equal(document.querySelector("#um-rights-selection"), null);
  assert.equal(document.body.textContent.includes("Configure fine-grained permissions per module."), false);
  assert.equal(document.querySelectorAll(".um-rights-module").length, 5);
  const customer = document.querySelector(".um-rights-module");
  const moduleCheckbox = customer.querySelector("input");
  assert.equal(moduleCheckbox.checked, true);
  assert.ok([...customer.querySelectorAll(".um-rights-options input")]
    .every((input) => !input.checked));
  assert.equal(button(document, "Save Rights").disabled, true);
  await act(async () => button(customer, "All").click());
  assert.equal(moduleCheckbox.checked, true);
  assert.match(document.body.textContent, /unsaved changes/i);
  await act(async () => button(document.querySelector(".um-rights-module"), "None").click());
  assert.equal(moduleCheckbox.checked, true);
  await act(async () => document.querySelectorAll(".um-rights-module input")[1].click());
  assert.equal(moduleCheckbox.checked, true);
  await act(async () => button(document.querySelector(".um-rights-module"), "All").click());
  await act(async () => button(document, "Save Rights").click());
  assert.deepEqual(savedBody.expected, [1]);
  assert.deepEqual(savedBody.selected, [1, 2, 3, 4]);
  assert.equal(savedBody.catalogue.length, 41);
  assert.deepEqual(savedBody.catalogue, allRightIds());
  assert.equal(calls.saved, 1);
  assert.equal(calls.closed, 1);
});

test("save errors preserve changes and cancellation closes without saving", async (t) => {
  const { document, calls } = await setup(t, async (_url, options) =>
    options.method
      ? Response.json({ error: "Save failed." }, { status: 503 })
      : Response.json({ modules, selected: [] }),
  );
  const customer = document.querySelector(".um-rights-module");
  await act(async () => customer.querySelector(".um-rights-module-header input").click());
  await act(async () => button(customer, "All").click());
  await act(async () => button(document, "Save Rights").click());
  assert.match(document.querySelector('[role="alert"]').textContent, /Save failed/);
  assert.match(document.body.textContent, /unsaved changes/i);
  assert.equal(calls.saved, 0);
  await act(async () => button(document, "Cancel").click());
  assert.equal(calls.closed, 1);
});

test("Module Access alone saves without action permissions across modules", async (t) => {
  let savedBody;
  const { document } = await setup(t, async (_url, options) => {
    if (options.method) {
      savedBody = JSON.parse(options.body);
      return Response.json({ changed: 1 });
    }
    return Response.json({ modules, selected: [] });
  });
  const modulesInDialog = [...document.querySelectorAll(".um-rights-module")];
  for (const moduleSection of modulesInDialog) {
    const access = moduleSection.querySelector(".um-rights-module-header input");
    const actions = [...moduleSection.querySelectorAll(".um-rights-options input")];
    assert.ok(actions.every((input) => input.disabled));
    assert.equal(button(moduleSection, "All").disabled, true);
    await act(async () => access.click());
    assert.equal(access.checked, true);
    assert.ok(actions.every((input) => !input.checked && !input.disabled));
  }
  await act(async () => button(document, "Save Rights").click());
  assert.deepEqual(savedBody.selected, modules.map((module) => module.access.id));
});

test("Action checkboxes require Module Access and do not grant it implicitly", async (t) => {
  let savedBody;
  const { document } = await setup(t, async (_url, options) => {
    if (options.method) {
      savedBody = JSON.parse(options.body);
      return Response.json({ changed: 1 });
    }
    return Response.json({ modules, selected: [] });
  });
  const customer = document.querySelectorAll(".um-rights-module")[0];
  const customerAccess = customer.querySelector(".um-rights-module-header input");
  const customerAction = customer.querySelector(".um-rights-options input");
  assert.equal(customerAction.disabled, true);
  await act(async () => customerAction.click());
  assert.equal(customerAction.checked, false);
  await act(async () => customerAccess.click());
  assert.equal(customerAction.disabled, false);
  await act(async () => customerAction.click());
  assert.equal(customerAccess.checked, true);
  assert.equal(customerAction.checked, true);
  await act(async () => button(document, "Save Rights").click());
  assert.deepEqual(savedBody.selected, [customerAccessId, customerActionIds[0]]);
});

test("Clearing Module Access clears that module's action rights only", async (t) => {
  let savedBody;
  const { document } = await setup(t, async (_url, options) => {
    if (options.method) {
      savedBody = JSON.parse(options.body);
      return Response.json({ changed: 1 });
    }
    return Response.json({
      modules,
      selected: modules.flatMap((module) => [
        module.access.id,
        ...module.rights.map((right) => right.id),
      ]),
    });
  });
  const sections = [...document.querySelectorAll(".um-rights-module")];
  for (const [index, section] of sections.entries()) {
    const access = section.querySelector(".um-rights-module-header input");
    const actions = [...section.querySelectorAll(".um-rights-options input")];
    await act(async () => access.click());
    assert.equal(access.checked, false, `${modules[index].code} access`);
    assert.ok(actions.every((input) => !input.checked && input.disabled), modules[index].code);
    for (const [otherIndex, otherSection] of sections.entries()) {
      if (otherIndex === index) continue;
      assert.equal(
        otherSection.querySelector(".um-rights-module-header input").checked,
        otherIndex > index,
        `${modules[otherIndex].code} access remains selected`,
      );
    }
  }
  await act(async () => button(document, "Save Rights").click());
  assert.deepEqual(savedBody.selected, []);
});

test("legacy action grants without Module Access are cleared and can be saved", async (t) => {
  let savedBody;
  const invalidSelected = modules.flatMap((module) =>
    module.rights.map((right) => right.id),
  );
  const { document } = await setup(t, async (_url, options) => {
    if (options.method) {
      savedBody = JSON.parse(options.body);
      return Response.json({ changed: invalidSelected.length });
    }
    return Response.json({ modules, selected: invalidSelected });
  });
  assert.ok([...document.querySelectorAll(".um-rights-options input")]
    .every((input) => !input.checked && input.disabled));
  assert.equal(button(document, "Save Rights").disabled, false);
  await act(async () => button(document, "Save Rights").click());
  assert.deepEqual(savedBody.expected, invalidSelected);
  assert.deepEqual(savedBody.selected, []);
});

test("saving blocks edits and closing; a conflict preserves the selection", async (t) => {
  let resolveSave;
  const pendingSave = new Promise((resolve) => { resolveSave = resolve; });
  const { document, calls } = await setup(t, async (_url, options) =>
    options.method ? pendingSave : Response.json({ modules, selected: [] }),
  );
  const customer = document.querySelector(".um-rights-module");
  await act(async () => customer.querySelector(".um-rights-module-header input").click());
  await act(async () => button(customer, "All").click());
  await act(async () => button(document, "Save Rights").click());
  assert.ok([...document.querySelectorAll('input[type="checkbox"]')].every((item) => item.disabled));
  assert.equal(button(document, "Saving...").disabled, true);
  assert.equal(button(document, "Cancel").disabled, true);
  await act(async () => {
    document.querySelector("dialog").dispatchEvent(new window.Event("cancel", { cancelable: true }));
  });
  assert.equal(calls.closed, 0);

  await act(async () => {
    resolveSave(Response.json({ error: "Rights changed. Close and reopen the dialog before saving." }, { status: 409 }));
    await pendingSave;
  });
  assert.match(document.querySelector('[role="alert"]').textContent, /Rights changed/);
  assert.equal(document.querySelector(".um-rights-module input").checked, true);
  assert.equal(button(document, "Save Rights").disabled, false);
  assert.equal(calls.saved, 0);
});

test("legacy readOnly metadata does not block rights editing and saving", async (t) => {
  const allIds = allRightIds();
  let savedBody;
  const { document } = await setup(t, async (_url, options) => {
    if (options.method) {
      savedBody = JSON.parse(options.body);
      return Response.json({ changed: 1 });
    }
    return Response.json({ modules, selected: allIds, readOnly: true });
  });
  const checkboxes = [...document.querySelectorAll(".um-rights-options input[type=checkbox]")];
  assert.ok(checkboxes.every((item) => item.checked && !item.disabled));
  await act(async () => checkboxes[0].click());
  assert.equal(button(document, "Save Rights").disabled, false);
  await act(async () => button(document, "Save Rights").click());
  assert.equal(savedBody.selected.includes(modules[0].rights[0].id), false);
});

test("loading failure is reported", async (t) => {
  const { document } = await setup(t, async () =>
    Response.json({ error: "Catalogue unavailable." }, { status: 503 }),
  );
  assert.match(document.querySelector('[role="alert"]').textContent, /Catalogue unavailable/);
});
