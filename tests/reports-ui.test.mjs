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
  fileURLToPath(new URL("../components/reports/reports-dashboard.tsx", import.meta.url)),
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
const ReportsDashboard = exports.default;

async function setup(t, fetchHandler) {
  const dom = new JSDOM("<!doctype html><html><body><main></main></body></html>", {
    url: "http://localhost",
  });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  let printCalls = 0;
  dom.window.print = () => { printCalls += 1; };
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
  await act(async () => {
    root.render(React.createElement(ReportsDashboard));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    document: dom.window.document,
    getPrintCalls: () => printCalls,
  };
}

function changeSelect(select, value) {
  const propsKey = Object.keys(select).find((key) => key.startsWith("__reactProps$"));
  assert.ok(propsKey, "React select props are attached");
  select[propsKey].onChange({ target: { value } });
}

function changeInput(input, value) {
  const propsKey = Object.keys(input).find((key) => key.startsWith("__reactProps$"));
  assert.ok(propsKey, "React input props are attached");
  input[propsKey].onChange({ target: { value } });
}

test("Reports opens to Top Customers and automatically refreshes validated Part 2 filters", async (t) => {
  const requests = [];
  const { document, getPrintCalls } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    requests.push(url);
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [
          { id: "top-customers", label: "Top Customers" },
          { id: "product-master", label: "Product Master List" },
          { id: "top-products", label: "Top Products" },
          { id: "active-employees", label: "Active Employees" },
          { id: "all-employees", label: "All Employees" },
          { id: "employee-job-history", label: "Employee Job History" },
          { id: "top-sales", label: "Top Sales" },
        ],
      });
    }
    const report = url.searchParams.get("report");
    const requestedTopN = Number(url.searchParams.get("topN"));
    if (report === "top-customers") {
      return Response.json({
        customers: [{
          rank: 1,
          custno: "C-001",
          custname: "Northwind",
          totalSales: requestedTopN,
        }],
      });
    }
    if (report === "top-products") {
      return Response.json({
        products: [{
          rank: 1,
          prodcode: "P-001",
          description: "Widget One",
          qtySold: 3,
          salesAmount: requestedTopN,
        }],
      });
    }
    return Response.json({
      sales: [{
        rank: 1,
        transno: "T-001",
        salesdate: "2026-03-10",
        customer: "Northwind",
        employee: "Alex Rivera",
        total: requestedTopN,
      }],
    });
  });

  const tabs = [...document.querySelectorAll(".reports-navigation-button")];
  assert.deepEqual(tabs.map((button) => button.textContent), [
    "Top Customers",
    "Product Master List",
    "Top Products",
    "Active Employees",
    "All Employees",
    "Employee Job History",
    "Top Sales",
  ]);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.deepEqual(
    [...document.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
    ["Rank", "Cust No", "Customer Name", "Total Sales"],
  );
  assert.match(document.querySelector(".reports-table-card tbody").textContent, /Northwind/);
  assert.equal(document.querySelectorAll(".reports-table-card tbody tr").length, 1);
  assert.equal(document.querySelector("#reports-from-date").value, "");
  assert.equal(document.querySelector("#reports-to-date").value, "");
  assert.equal(document.querySelector("#reports-top-n").value, "6");
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.equal(requests.filter((url) => url.searchParams.has("report")).length, 1);
  const defaultReportRequest = requests.find((url) => url.searchParams.has("report"));
  assert.equal(defaultReportRequest.searchParams.get("report"), "top-customers");
  assert.equal(defaultReportRequest.searchParams.has("fromDate"), false);
  assert.equal(defaultReportRequest.searchParams.has("toDate"), false);
  assert.equal(defaultReportRequest.searchParams.get("topN"), "6");
  assert.ok(
    ![...document.querySelectorAll("button")].some((button) =>
      button.textContent.trim() === "Run Report"
    ),
  );

  const expectedHeaders = new Map([
    ["top-customers", ["Rank", "Cust No", "Customer Name", "Total Sales"]],
    ["top-products", ["Rank", "Prod Code", "Description", "Qty Sold", "Sales Amount"]],
    ["top-sales", ["Rank", "Trans No", "Date", "Customer", "Employee", "Total"]],
  ]);
  for (const [index, [reportId, headers]] of [...expectedHeaders].entries()) {
    const tab = [...document.querySelectorAll(".reports-navigation-button")]
      .find((button) => button.textContent === (
        reportId === "top-customers" ? "Top Customers"
          : reportId === "top-products" ? "Top Products"
            : "Top Sales"
      ));
    if (index > 0) {
      await act(async () => {
        tab.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    assert.ok(
      ![...document.querySelectorAll("button")].some((button) =>
        button.textContent.trim() === "Run Report"
      ),
    );
    const fromDate = document.querySelector("#reports-from-date");
    const toDate = document.querySelector("#reports-to-date");
    const topN = document.querySelector("#reports-top-n");
    assert.ok(fromDate && toDate && topN);
    assert.equal(fromDate.type, "date");
    assert.equal(toDate.type, "date");
    assert.equal(topN.type, "number");
    if (index === 0) {
      const reportRequestCount = () =>
        requests.filter((url) => url.searchParams.has("report")).length;
      await act(async () => {
        changeInput(fromDate, "2026-03-01");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.equal(reportRequestCount(), 2);
      assert.equal(requests.findLast((url) => url.searchParams.has("report"))
        .searchParams.get("fromDate"), "2026-03-01");
      assert.equal(requests.findLast((url) => url.searchParams.has("report"))
        .searchParams.has("toDate"), false);
      await act(async () => {
        changeInput(toDate, "2026-03-10");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.equal(reportRequestCount(), 3);
      assert.equal(requests.findLast((url) => url.searchParams.has("report"))
        .searchParams.get("fromDate"), "2026-03-01");
      assert.equal(requests.findLast((url) => url.searchParams.has("report"))
        .searchParams.get("toDate"), "2026-03-10");

      const requestCountBeforeInvalidDate = reportRequestCount();
      await act(async () => changeInput(fromDate, "2026-03-12"));
      assert.equal(reportRequestCount(), requestCountBeforeInvalidDate);
      assert.match(document.querySelector('[role="alert"]').textContent, /From Date/);
      await act(async () => {
        changeInput(fromDate, "2026-03-01");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.equal(document.querySelector('[role="alert"]'), null);

      await act(async () => {
        changeInput(fromDate, "");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.equal(requests.findLast((url) => url.searchParams.has("report"))
        .searchParams.has("fromDate"), false);
      assert.equal(requests.findLast((url) => url.searchParams.has("report"))
        .searchParams.get("toDate"), "2026-03-10");
      await act(async () => {
        changeInput(fromDate, "2026-03-01");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      await act(async () => {
        changeInput(topN, "5");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.equal(
        document.querySelector(".reports-table-card tbody tr td:last-child").textContent,
        "$5.00",
      );
      const validRequestCount = reportRequestCount();
      await act(async () => {
        changeInput(topN, "1001");
      });
      assert.equal(reportRequestCount(), validRequestCount, "invalid Top N must not reach the API");
      assert.match(document.querySelector('[role="alert"]').textContent, /Top N/);
      await act(async () => {
        changeInput(topN, "5");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    } else {
      const changedTopN = String(5 + index);
      await act(async () => {
        changeInput(topN, changedTopN);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.equal(
        document.querySelector(".reports-table-card tbody tr td:last-child").textContent,
        `$${changedTopN}.00`,
      );
    }

    assert.deepEqual(
      [...document.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
      headers,
    );
    assert.match(
      document.querySelector(".reports-applied-filters").textContent,
      new RegExp(`Top N: ${5 + index}`),
    );
    assert.equal(document.querySelectorAll(".reports-report-sheet").length, 1);
    const reportRequest = requests.findLast((url) =>
      url.searchParams.get("report") === reportId,
    );
    assert.equal(reportRequest.searchParams.get("fromDate"), "2026-03-01");
    assert.equal(reportRequest.searchParams.get("toDate"), "2026-03-10");
    assert.equal(reportRequest.searchParams.get("topN"), String(5 + index));

    const actions = [...document.querySelectorAll(".reports-actions button")];
    assert.deepEqual(actions.map((button) => button.textContent), ["Print", "Save as PDF"]);
    await act(async () => actions[0].click());
    await act(async () => actions[1].click());
  }

  const reportRequestCount = () =>
    requests.filter((url) => url.searchParams.has("report")).length;
  const previousRequestCount = reportRequestCount();
  await act(async () => {
    changeInput(document.querySelector("#reports-to-date"), "");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(reportRequestCount(), previousRequestCount + 1);
  assert.equal(requests.findLast((url) => url.searchParams.has("report"))
    .searchParams.get("fromDate"), "2026-03-01");
  assert.equal(requests.findLast((url) => url.searchParams.has("report"))
    .searchParams.has("toDate"), false);
  await act(async () => {
    changeInput(document.querySelector("#reports-from-date"), "");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const allDatesRequest = requests.findLast((url) => url.searchParams.has("report"));
  assert.equal(allDatesRequest.searchParams.has("fromDate"), false);
  assert.equal(allDatesRequest.searchParams.has("toDate"), false);
  assert.equal(document.querySelectorAll(".reports-table-card tbody tr").length, 1);
  assert.match(
    document.querySelector(".reports-applied-filters").textContent,
    /From Date: Any\s*\|\s*To Date: Any/,
  );
  assert.equal(getPrintCalls(), 6);
});

test("Only authorized report choices render and Product Master prints the selected report", async (t) => {
  const { document, getPrintCalls } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [
          { id: "product-master", label: "Product Master List" },
          { id: "active-employees", label: "Active Employees" },
          { id: "all-employees", label: "All Employees" },
          { id: "employee-job-history", label: "Employee Job History" },
        ],
      });
    }
    return Response.json({
      products: [{
        prodcode: "P-001",
        description: "Active product",
        unit: "pc",
        currentPrice: 125.5,
      }],
    });
  });

  assert.deepEqual(
    [...document.querySelectorAll(".reports-navigation-button")].map((button) => button.textContent),
    ["Product Master List", "Active Employees", "All Employees", "Employee Job History"],
  );
  assert.equal(document.querySelector(".reports-navigation").getAttribute("role"), "tablist");
  await act(async () => {
    document.querySelector(".reports-navigation-button").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(document.querySelector(".reports-navigation-button").getAttribute("aria-selected"), "true");
  assert.ok(document.querySelector(".reports-navigation-button").classList.contains("hr-section-tab"));
  assert.equal(
    document.querySelector(".reports-report-title h2").textContent,
    "Product Master List (Current Price)",
  );
  assert.match(document.querySelector(".reports-report-sheet").textContent, /P-001/);
  assert.match(document.querySelector(".reports-report-sheet").textContent, /\$125\.50/);
  assert.equal(document.querySelectorAll(".reports-report-sheet").length, 1);
  assert.ok(document.querySelector(".reports-product-table"));
  assert.ok(document.querySelector(".reports-report-sheet .reports-report-header .reports-actions"));
  assert.ok(document.querySelector(".reports-table-card .reports-product-table"));

  const actionButtons = [...document.querySelectorAll(".reports-actions button")];
  assert.deepEqual(actionButtons.map((button) => button.textContent), ["Print", "Save as PDF"]);
  assert.ok(actionButtons.every((button) => button.classList.contains("customer-add-button")));
  assert.ok(actionButtons[0].classList.contains("button-secondary"));
  assert.ok(actionButtons[1].classList.contains("button-primary"));
  assert.ok(document.querySelector(".reports-print-icon"));
  await act(async () => actionButtons[0].click());
  await act(async () => actionButtons[1].click());
  assert.equal(getPrintCalls(), 2);
});

test("Employee Job History requires a selection and renders the selected employee history", async (t) => {
  const requests = [];
  const { document } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    requests.push(url.searchParams.toString());
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [{ id: "employee-job-history", label: "Employee Job History" }],
      });
    }
    if (!url.searchParams.has("employeeNo")) {
      return Response.json({
        employees: [
          {
            empno: "E-002",
            firstname: "Ana",
            lastname: "Perez",
            sepdate: null,
          },
          {
            empno: "E-001",
            firstname: "Maria",
            lastname: "Santos",
            sepdate: null,
          },
        ],
        selectedEmployee: null,
        records: [],
        showAdminColumns: false,
        showSalary: false,
      });
    }
    return Response.json({
      employees: [
        {
          empno: "E-002",
          firstname: "Ana",
          lastname: "Perez",
          sepdate: null,
        },
        {
          empno: "E-001",
          firstname: "Maria",
          lastname: "Santos",
          sepdate: null,
        },
      ],
      selectedEmployee: {
        empno: "E-001",
        firstname: "Maria",
        lastname: "Santos",
        sepdate: null,
      },
      records: [
        {
          empno: "E-001",
          jobcode: "CLK",
          jobdesc: "Clerk",
          deptcode: "OPS",
          deptname: "Operations",
          effdate: "2020-01-01",
          salary: 30000,
        },
        {
          empno: "E-001",
          jobcode: "MGR",
          jobdesc: "Manager",
          deptcode: "HR",
          deptname: "Human Resources",
          effdate: "2025-01-01",
          salary: 50000,
        },
      ],
      showAdminColumns: false,
      showSalary: false,
    });
  });

  await act(async () => {
    document.querySelector(".reports-navigation-button").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.match(document.body.textContent, /Select an employee to view their job history/);
  assert.equal(
    document.querySelector(".reports-report-title h2").textContent,
    "Employee Job History",
  );
  assert.equal(document.querySelector(".reports-table-card"), null);
  assert.equal(document.querySelectorAll(".reports-actions button").length, 2);
  assert.ok(document.querySelector(".reports-print-icon"));
  const employeeSelect = document.querySelector("#reports-employee");
  assert.ok(employeeSelect);
  assert.ok(document.querySelector(".reports-report-sheet .reports-employee-filter"));
  assert.deepEqual(
    [...employeeSelect.options].slice(1).map((option) => option.value),
    ["E-002", "E-001"],
  );
  await act(async () => {
    changeSelect(employeeSelect, "E-001");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(
    [...document.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
    ["Eff Date", "Job", "Department"],
  );
  const rows = [...document.querySelectorAll(".reports-report-sheet tbody tr")];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].cells[1].textContent, "CLK - Clerk");
  assert.equal(rows[1].cells[1].textContent, "MGR - Manager");
  assert.ok(!document.querySelector(".reports-report-sheet").textContent.includes("Salary"));
  assert.ok(requests.some((params) => params.includes("employeeNo=E-001")));
});

test("Active Employees hides salary when the API marks it unauthorized", async (t) => {
  const { document } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [{ id: "active-employees", label: "Active Employees" }],
      });
    }
    return Response.json({
      showSalary: false,
      employees: [{
        empno: "E-001",
        lastname: "Santos",
        firstname: "Maria",
        gender: "F",
        birthdate: "1995-04-12",
        hiredate: "2024-01-15",
        salary: 50000,
      }],
    });
  });

  await act(async () => {
    document.querySelector(".reports-navigation-button").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const sheet = document.querySelector(".reports-report-sheet");
  assert.equal(
    document.querySelector(".reports-report-title h2").textContent,
    "Active Employees (Not Separated)",
  );
  assert.match(sheet.textContent, /Employees with no separation date\./);
  assert.deepEqual(
    [...sheet.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
    ["Emp No", "Last Name", "First Name", "Gender", "Birth Date", "Hire Date"],
  );
  assert.ok(!sheet.textContent.includes("Salary"));
  assert.ok(!sheet.textContent.includes("50000"));
});

test("Active Employees displays only requested columns in report-query order", async (t) => {
  const { document } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [{ id: "active-employees", label: "Active Employees" }],
      });
    }
    return Response.json({
      showSalary: true,
      employees: [
        {
          empno: "E-1",
          lastname: "One",
          firstname: "Employee",
          gender: "F",
          birthdate: "1992-01-01",
          salary: 50000,
        },
        {
          empno: "E-10",
          lastname: "Ten",
          firstname: "Employee",
          gender: "M",
          birthdate: "1990-01-01",
          salary: 10,
        },
        {
          empno: "E-2",
          lastname: "Two",
          firstname: "Employee",
          gender: "F",
          birthdate: "1991-01-01",
          salary: 20,
        },
      ],
    });
  });

  await act(async () => {
    document.querySelector(".reports-navigation-button").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  const employeeRows = [...document.querySelectorAll(".reports-table-card tbody tr")];
  assert.deepEqual(employeeRows.map((row) => row.cells[0].textContent), ["E-1", "E-10", "E-2"]);
  assert.deepEqual(
    [...document.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
    ["Emp No", "Last Name", "First Name", "Gender", "Birth Date", "Hire Date"],
  );
  assert.ok(!document.querySelector(".reports-table-card").textContent.includes("$50,000.00"));
});

test("Employee Job History displays only its requested columns", async (t) => {
  const { document } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [{ id: "employee-job-history", label: "Employee Job History" }],
      });
    }

    const employee = {
      empno: "E-001",
      firstname: "Maria",
      lastname: "Santos",
      sepdate: null,
    };
    if (!url.searchParams.has("employeeNo")) {
      return Response.json({
        employees: [employee],
        selectedEmployee: null,
        records: [],
        showAdminColumns: false,
        showSalary: true,
      });
    }

    return Response.json({
      employees: [employee],
      selectedEmployee: employee,
      records: [{
        empno: "E-001",
        jobcode: "CLK",
        jobdesc: "Clerk",
        deptcode: "OPS",
        deptname: "Operations",
        effdate: "2025-01-01",
        salary: 50000,
      }],
      showAdminColumns: false,
      showSalary: true,
    });
  });

  await act(async () => {
    document.querySelector(".reports-navigation-button").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    changeSelect(document.querySelector("#reports-employee"), "E-001");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.deepEqual(
    [...document.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
    ["Eff Date", "Job", "Department", "Salary"],
  );
  const salaryCell = document.querySelector(".reports-table-card tbody tr td:nth-child(4)");
  assert.equal(salaryCell.textContent, "$50,000.00");
});

test("All Employees uses its separated-employee report title", async (t) => {
  const { document } = await setup(t, async (input) => {
    const url = new URL(input, "http://localhost");
    if (!url.searchParams.has("report")) {
      return Response.json({
        reports: [{ id: "all-employees", label: "All Employees" }],
      });
    }
    return Response.json({
      showAdminColumns: true,
      employees: [
        {
          empno: "E-002",
          lastname: "Active",
          firstname: "Employee",
          status: "Active",
        },
        {
          empno: "E-001",
          lastname: "Inactive",
          firstname: "Employee",
          status: "Inactive",
        },
      ],
    });
  });

  await act(async () => {
    document.querySelector(".reports-navigation-button").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(
    document.querySelector(".reports-report-title h2").textContent,
    "All Employees (Including Separated)",
  );
  assert.deepEqual(
    [...document.querySelectorAll(".reports-table-card thead th")].map((cell) => cell.textContent),
    ["Emp No", "Last Name", "First Name", "Gender", "Birth Date", "Hire Date", "Sep Date", "Status"],
  );
  const employeeRows = [...document.querySelectorAll(".reports-table-card tbody tr")];
  assert.deepEqual(employeeRows.map((row) => row.cells[0].textContent), ["E-002", "E-001"]);
  const activeStatus = employeeRows[0].querySelector(".customer-status-badge");
  const inactiveStatus = employeeRows[1].querySelector(".customer-status-badge");
  assert.equal(activeStatus.textContent, "Active");
  assert.equal(activeStatus.classList.contains("is-inactive"), false);
  assert.equal(inactiveStatus.textContent, "Inactive");
  assert.equal(inactiveStatus.classList.contains("is-inactive"), true);
});

test("Print styles hide application navigation and keep report content printable", () => {
  const styles = fs.readFileSync(
    fileURLToPath(new URL("../app/globals.css", import.meta.url)),
    "utf8",
  );
  assert.match(styles, /@media print/);
  assert.match(styles, /@page reports-page/);
  assert.match(styles, /\.app-shell:has\(\.reports-workspace\) \.app-sidebar,[\s\S]*\.reports-navigation,[\s\S]*\.reports-actions,[\s\S]*display:\s*none\s*!important/);
  assert.match(styles, /\.reports-workspace > :not\(\.reports-report-sheet\)[\s\S]*display:\s*none\s*!important/);
  assert.match(styles, /\.reports-report-sheet[\s\S]*page:\s*reports-page[\s\S]*box-shadow:\s*none\s*!important/);
  assert.match(styles, /\.reports-report-sheet:not\(\.is-printable\)[\s\S]*display:\s*none\s*!important/);
  assert.match(styles, /\.reports-table-scroll \.data-table/);
  assert.match(styles, /\.reports-table-scroll \.data-table tbody tr:hover\s*\{\s*background:\s*var\(--color-primary-50\);/);
  assert.match(styles, /\.reports-actions \.reports-print-button\s*\{[^}]*background:\s*var\(--color-bg-surface\);/);
  assert.match(styles, /\.reports-actions \.reports-print-button:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--color-primary-50\);/);
  assert.match(styles, /\.reports-employee-filter,\s*\.reports-sales-filters\s*\{\s*display:\s*none\s*!important;/);
});
