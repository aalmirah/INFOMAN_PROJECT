import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(
  fileURLToPath(new URL("../lib/supabase/auth-user-fetch.ts", import.meta.url)),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const exports = {};
vm.runInNewContext(compiled, { exports, URL, fetch });

function timeoutError() {
  return Object.assign(new TypeError("fetch failed"), {
    cause: { code: "UND_ERR_CONNECT_TIMEOUT" },
  });
}

test("retries one Undici connect timeout for the Auth user-verification GET", async () => {
  let calls = 0;
  const response = { status: 200 };
  const fetchWithRetry = exports.createAuthUserFetch(async () => {
    calls += 1;
    if (calls === 1) throw timeoutError();
    return response;
  });

  assert.equal(
    await fetchWithRetry("https://project.supabase.co/auth/v1/user?query=1", { method: "GET" }),
    response,
  );
  assert.equal(calls, 2);
});

test("does not retry unrelated paths, methods, or errors", async (t) => {
  const cases = [
    ["REST request", "https://project.supabase.co/rest/v1/profiles", "GET", timeoutError],
    ["unrelated path with Auth suffix", "https://project.supabase.co/unrelated/auth/v1/user", "GET", timeoutError],
    ["Auth mutation", "https://project.supabase.co/auth/v1/user", "POST", timeoutError],
    ["other Auth error", "https://project.supabase.co/auth/v1/user", "GET", () => new Error("other")],
  ];

  for (const [name, url, method, makeError] of cases) {
    await t.test(name, async () => {
      let calls = 0;
      const expectedError = makeError();
      const fetchWithRetry = exports.createAuthUserFetch(async () => {
        calls += 1;
        throw expectedError;
      });

      await assert.rejects(fetchWithRetry(url, { method }), (error) => error === expectedError);
      assert.equal(calls, 1);
    });
  }
});

test("does not retry an HTTP response", async () => {
  let calls = 0;
  const response = { status: 401 };
  const fetchWithRetry = exports.createAuthUserFetch(async () => {
    calls += 1;
    return response;
  });

  assert.equal(
    await fetchWithRetry("https://project.supabase.co/auth/v1/user", { method: "GET" }),
    response,
  );
  assert.equal(calls, 1);
});
