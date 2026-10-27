import test from "node:test";
import assert from "node:assert/strict";
import { loadCalendarSdk } from "./calendar-sdk.mjs";

test("the scoped SDK keeps Calendar v3 and OAuth without loading unrelated APIs",async()=>{
  const sdk=await loadCalendarSdk();
  assert.equal(await loadCalendarSdk(),sdk);
  const auth=new sdk.auth.OAuth2("fixture-client","fixture-secret","http://127.0.0.1/callback");
  const api=sdk.calendar({version:"v3",auth});
  assert.equal(typeof api.events.list,"function");
  assert.equal(typeof auth.generateAuthUrl,"function");
  assert.equal(sdk.drive,undefined);
});
