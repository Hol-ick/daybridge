import test from "node:test";
import assert from "node:assert/strict";
import { allowedOrigin, validateRequest } from "./request-policy.mjs";

test("production mode allows tauri origins and rejects dev server origins", () => {
  assert.equal(allowedOrigin("http://tauri.localhost", { production: true }), true);
  assert.equal(allowedOrigin("https://tauri.localhost", { production: true }), true);
  assert.equal(allowedOrigin("tauri://localhost", { production: true }), true);
  assert.equal(allowedOrigin("http://localhost:5173", { production: true }), false);
  assert.equal(allowedOrigin("http://127.0.0.1:4173", { production: true }), false);

  const rejected = validateRequest({
    method: "POST",
    host: "127.0.0.1:39393",
    origin: "http://localhost:5173",
    contentType: "application/json",
    port: 39393,
    production: true,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "untrusted_origin");
});

test("development mode allows local Vite dev server origins", () => {
  assert.equal(allowedOrigin("http://localhost:5173", { production: false }), true);
  const ok = validateRequest({
    method: "POST",
    host: "127.0.0.1:39393",
    origin: "http://localhost:5173",
    contentType: "application/json",
    port: 39393,
    production: false,
  });
  assert.equal(ok.ok, true);
});
