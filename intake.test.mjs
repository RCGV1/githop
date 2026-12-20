import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { intake, cleanup } from "./server/intake.mjs";
function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync("schema.sql", "utf8"));
  return {
    db,
    post: (path, payload) =>
      intake(path, JSON.stringify(payload), (sql, values) =>
        db.prepare(sql).run(...values),
      ),
  };
}
test("Totals retain only aggregate daily event counts", async () => {
  const { post, db } = setup();
  for (let i = 0; i < 5; i++)
    assert.equal(await post("/events", { event: "search" }), 204);
  for (const event of [
    { event: "search", login: "example" },
    { event: "daily_finish" },
    { event: "other" },
    null,
  ])
    assert.equal(await post("/events", event), 400);
  const row = db.prepare("SELECT * FROM totals").get();
  assert.deepEqual(Object.keys(row), ["day", "event", "hits"]);
  assert.equal(row.hits, 5);
});
test("Private inquiries stay separate and expire", async () => {
  const { post, db } = setup();
  const contact = {
    email: "example@example.org",
    team: "Example",
    message: "Let's talk",
  };
  assert.equal(await post("/inquiries", contact), 201);
  assert.equal(await post("/inquiries", { ...contact, email: "invalid" }), 400);
  assert.equal(await post("/inquiries", { ...contact, message: " " }), 400);
  assert.equal(
    await post("/inquiries", { ...contact, message: "x".repeat(9000) }),
    413,
  );
  assert.equal(
    db.prepare("SELECT message FROM inquiries").get().message,
    contact.message,
  );
  assert.equal(db.prepare("SELECT * FROM totals").get(), undefined);
  db.exec(cleanup);
  assert.equal(db.prepare("SELECT count(*) as n FROM inquiries").get().n, 1);
  db.exec("UPDATE inquiries SET created=datetime('now','-91 days')");
  db.exec(cleanup);
  assert.equal(db.prepare("SELECT count(*) as n FROM inquiries").get().n, 0);
});

test("sponsor counts are separate and accept only fixed slot numbers",async()=>{
  const {db,post}=setup();
  for(const event of ["sponsor_view:1","sponsor_view:2","sponsor_click:2"])
    assert.equal(await post("/events",{event}),204);
  assert.equal(await post("/events",{event:"sponsor_click:33"}),400);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM totals").get().n,3);
});
