import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import { parseArchiveMachineText } from "./archive-machine.ts";

test("parseArchiveMachineText imports the sample 2025 archive JSON cleanly", () => {
  const samplePath = resolve(
    process.cwd(),
    "public/samples/routex-test-archive-2025.json",
  );
  const raw = readFileSync(samplePath, "utf8");
  const snapshot = parseArchiveMachineText(raw, "routex-test-archive-2025.json");

  assert.equal(snapshot.archiveYear, 2025);
  assert.equal(snapshot.periodLabel, "Nov 2025 Archive");
  assert.equal(snapshot.deliveries.length, 2);
  assert.equal(snapshot.companyExpenses.length, 1);
  assert.equal(snapshot.trucks.length, 2);
  assert.equal(snapshot.deliveries[0]?.waybillNumber, "WB-2511-0101");
  assert.equal(snapshot.deliveries[1]?.origin, "No record");
});
