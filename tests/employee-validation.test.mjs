import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../lib/human-resources/employee-validation.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const exports = {};
vm.runInThisContext(`(function(exports) { ${compiled}\n})`)(exports);

const validEmployee = {
  empno: "E-005",
  firstname: "Alex",
  lastname: "Rivera",
  gender: "F",
  birthdate: "1998-02-28",
  hiredate: "2024-01-15",
  sepdate: "",
};

test("Employee field validation accepts valid optional separation dates", () => {
  assert.equal(exports.validateEmployeeForm(validEmployee), null);
  assert.equal(
    exports.validateEmployeeForm({ ...validEmployee, sepdate: "2025-01-15" }),
    null,
  );
  assert.equal(
    exports.validateEmployeeForm({ ...validEmployee, birthdate: "0001-01-01" }),
    null,
  );
});

test("Employee field validation rejects missing, overlong, and invalid gender fields", () => {
  assert.match(
    exports.validateEmployeeForm({ ...validEmployee, empno: " " }),
    /Employee No\. is required/,
  );
  assert.match(
    exports.validateEmployeeForm({ ...validEmployee, firstname: "A".repeat(16) }),
    /First Name is required/,
  );
  assert.match(
    exports.validateEmployeeForm({ ...validEmployee, gender: "X" }),
    /valid gender/,
  );
});

test("Employee field validation rejects invalid dates and date relationships", () => {
  assert.match(
    exports.validateEmployeeForm({ ...validEmployee, birthdate: "2023-02-29" }),
    /valid Birth Date/,
  );
  assert.match(
    exports.validateEmployeeForm({ ...validEmployee, birthdate: "2024-01-15" }),
    /earlier than Hire Date/,
  );
  assert.match(
    exports.validateEmployeeForm({ ...validEmployee, sepdate: "2023-12-31" }),
    /cannot be earlier than Hire Date/,
  );
});

test("Separation-date-only validation accepts clearing and rejects invalid or pre-hire dates", () => {
  assert.equal(exports.validateEmployeeSeparationDate(null), null);
  assert.equal(exports.validateEmployeeSeparationDate(null, null), null);
  assert.match(
    exports.validateEmployeeSeparationDate("2025-01-15"),
    /valid Hire Date/,
  );
  assert.match(
    exports.validateEmployeeSeparationDate("2025-01-15", "invalid"),
    /valid Hire Date/,
  );
  assert.equal(exports.validateEmployeeSeparationDate("2025-01-15", "2024-01-15"), null);
  assert.match(
    exports.validateEmployeeSeparationDate("2025-02-29"),
    /valid Separation Date/,
  );
  assert.match(
    exports.validateEmployeeSeparationDate("2023-12-31", "2024-01-15"),
    /cannot be earlier than Hire Date/,
  );
});
