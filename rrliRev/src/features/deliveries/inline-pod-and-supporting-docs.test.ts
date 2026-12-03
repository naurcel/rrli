import test from "node:test";
import assert from "node:assert/strict";
import {
  derivePodVerificationStatus,
  normalizeSupportingDocument,
  type DeliveryStoreDropoff,
  type SupportingDocumentRecord,
} from "./delivery-domain.ts";
import {
  correctSmallMockDelivery,
  getAllMockDeliveries,
  deletedDeliveryIds,
} from "./small-mock-repository.ts";

test("inline POD attachment and supporting documents in edit overlay", async (t) => {
  await t.test("derivePodVerificationStatus: uploading the POD on every Location is sufficient (SRS v2.1)", () => {
    const stopsMissing: DeliveryStoreDropoff[] = [
      {
        id: "stop-1",
        sequence: 1,
        storeName: "Store A",
        destinationArea: "North",
        entryFee: 0,
        entryFeeStatus: "confirmed",
        podSubmitted: false,
        supportingDocsComplete: false,
        documentRef: "Pending upload",
      },
    ];
    assert.equal(derivePodVerificationStatus(stopsMissing), "Pending");

    const stopsPodOnly: DeliveryStoreDropoff[] = [
      {
        ...stopsMissing[0],
        podSubmitted: true,
        documentRef: "signed-pod.pdf",
      },
    ];
    // Upload alone satisfies the POD requirement; no separate verification step.
    assert.equal(derivePodVerificationStatus(stopsPodOnly), "Verified");

    const stopsPartial: DeliveryStoreDropoff[] = [
      stopsPodOnly[0],
      { ...stopsMissing[0], id: "stop-2", sequence: 2 },
    ];
    assert.equal(derivePodVerificationStatus(stopsPartial), "Incomplete");

    const stopsFullyVerified: DeliveryStoreDropoff[] = [
      {
        ...stopsPodOnly[0],
        supportingDocsComplete: true,
      },
    ];
    assert.equal(derivePodVerificationStatus(stopsFullyVerified), "Verified");
  });

  await t.test("correctSmallMockDelivery persists supportingDocuments and dropoffs in edit overlay", () => {
    deletedDeliveryIds.clear();
    const deliveries = getAllMockDeliveries();
    assert.ok(deliveries.length > 0, "mock deliveries exist");

    const target = deliveries[0];
    const initialVersion = target.record.version;

    const supportingDocs = ["receiving-slip-001.pdf", "invoice-signed.jpg"];
    const updatedDropoffs: DeliveryStoreDropoff[] = target.record.dropoffs.map((stop) => ({
      ...stop,
      supportingDocsComplete: true,
    }));

    const result = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: initialVersion,
      reason: "Added supporting documents from monthly reconciliation",
      changes: {
        supportingDocuments: supportingDocs,
        dropoffs: updatedDropoffs,
      },
    });

    assert.equal(result.ok, true, "correction should succeed");
    if (result.ok) {
      assert.deepEqual(result.record.supportingDocuments, supportingDocs);
      assert.equal(result.record.dropoffs[0].supportingDocsComplete, true);
      assert.equal(result.version, initialVersion + 1);
    }

    deletedDeliveryIds.clear();
  });

  await t.test("dropoff stop POD attachment directly links POD to that specific stop", () => {
    deletedDeliveryIds.clear();
    const deliveries = getAllMockDeliveries();
    const target = deliveries[0];
    const initialVersion = target.record.version;

    const stopWithPod: DeliveryStoreDropoff = {
      ...target.record.dropoffs[0],
      podSubmitted: true,
      documentRef: "signed_receipt_stop_1.pdf",
    };

    const result = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: initialVersion,
      reason: "Attached POD directly to stop 1",
      changes: {
        dropoffs: [stopWithPod, ...target.record.dropoffs.slice(1)],
      },
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.record.dropoffs[0].podSubmitted, true);
      assert.equal(result.record.dropoffs[0].documentRef, "signed_receipt_stop_1.pdf");
    }

    deletedDeliveryIds.clear();
  });

  await t.test("trip supporting documents can be added, renamed, and deleted independently", () => {
    deletedDeliveryIds.clear();
    const deliveries = getAllMockDeliveries();
    const target = deliveries[0];

    // Add documents
    const addResult = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: target.record.version,
      reason: "Added new supporting documents",
      changes: {
        supportingDocuments: ["Doc1.pdf", "Doc2.png"],
      },
    });
    assert.equal(addResult.ok, true);
    if (!addResult.ok) return;

    // Rename document
    const renameResult = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: addResult.version,
      reason: "Renamed Doc1.pdf",
      changes: {
        supportingDocuments: ["GatePass_Signed.pdf", "Doc2.png"],
      },
    });
    assert.equal(renameResult.ok, true);
    if (!renameResult.ok) return;
    assert.deepEqual(renameResult.record.supportingDocuments, ["GatePass_Signed.pdf", "Doc2.png"]);

    // Delete document
    const deleteResult = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: renameResult.version,
      reason: "Deleted Doc2.png",
      changes: {
        supportingDocuments: ["GatePass_Signed.pdf"],
      },
    });
    assert.equal(deleteResult.ok, true);
    if (deleteResult.ok) {
      assert.deepEqual(deleteResult.record.supportingDocuments, ["GatePass_Signed.pdf"]);
    }

    deletedDeliveryIds.clear();
  });

  await t.test("supporting documents can be linked to specific stores or entire trip", () => {
    deletedDeliveryIds.clear();
    const deliveries = getAllMockDeliveries();
    const target = deliveries[0];
    const firstStop = target.record.dropoffs[0];
    assert.ok(firstStop, "Delivery has at least one dropoff stop");

    const linkedDocs: SupportingDocumentRecord[] = [
      {
        id: "doc-trip-1",
        name: "TollwayReceipt.pdf",
        dropoffId: null,
        storeName: null,
      },
      {
        id: "doc-store-1",
        name: "StoreGatePass.jpg",
        dropoffId: firstStop.id,
        storeName: firstStop.storeName,
      },
    ];

    const saveResult = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: target.record.version,
      reason: "Linked StoreGatePass.jpg to first store",
      changes: {
        supportingDocuments: linkedDocs,
      },
    });

    assert.equal(saveResult.ok, true);
    if (!saveResult.ok) return;

    assert.equal(saveResult.record.supportingDocuments?.length, 2);
    const normalized = (saveResult.record.supportingDocuments ?? []).map((d, i) =>
      normalizeSupportingDocument(d, i),
    );

    assert.equal(normalized[0].name, "TollwayReceipt.pdf");
    assert.equal(normalized[0].dropoffId, null, "First doc is trip-wide");

    assert.equal(normalized[1].name, "StoreGatePass.jpg");
    assert.equal(normalized[1].dropoffId, firstStop.id, "Second doc is linked to store");
    assert.equal(normalized[1].storeName, firstStop.storeName);

    // Re-link to trip-wide
    const relinkResult = correctSmallMockDelivery({
      deliveryId: target.record.id,
      expectedVersion: saveResult.version,
      reason: "Re-linked to trip-wide",
      changes: {
        supportingDocuments: [
          normalized[0],
          { ...normalized[1], dropoffId: null, storeName: null },
        ],
      },
    });

    assert.equal(relinkResult.ok, true);
    if (relinkResult.ok) {
      const relinked = (relinkResult.record.supportingDocuments ?? []).map((d, i) =>
        normalizeSupportingDocument(d, i),
      );
      assert.equal(relinked[1].dropoffId, null, "Successfully re-linked to trip-wide");
    }

    deletedDeliveryIds.clear();
  });
});

test("POD upload writes a document status the delivery_documents table accepts", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const route = readFileSync(new URL("../../app/api/deliveries/documents/route.ts", import.meta.url), "utf8");
  const written = route.match(/const newStatus = "([A-Za-z]+)"/)?.[1];
  assert.ok(written, "the upload route declares the status it writes");

  const migrationsDir = new URL("../../../supabase/migrations/", import.meta.url);
  const schema = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => readFileSync(new URL(name, migrationsDir), "utf8"))
    .join("\n");
  // The last definition of the status rule in the migrations is the one in force.
  const allowed = [
    ...schema.matchAll(/add constraint delivery_documents_status_check\s*check \(status in \(([^)]*)\)\)/g),
  ].pop()?.[1];
  assert.ok(allowed, "the delivery_documents status check is defined in the migrations");
  assert.ok(allowed.includes(`'${written}'`), `status "${written}" must be one of ${allowed}`);
});

test("DR-010: POD files are PDF/JPG/PNG/WEBP up to 10 MB, supporting documents the same types up to 15 MB", async () => {
  const { readFileSync } = await import("node:fs");
  const pod = readFileSync(new URL("../../app/api/deliveries/documents/route.ts", import.meta.url), "utf8");
  const supporting = readFileSync(new URL("../../app/api/deliveries/supporting-documents/route.ts", import.meta.url), "utf8");
  assert.match(pod, /MAX_FILE_SIZE_BYTES = 10 \* 1024 \* 1024/);
  assert.match(supporting, /file\.size > 15 \* 1024 \* 1024/);
  for (const source of [pod, supporting]) {
    for (const type of ["application/pdf", "image/jpeg", "image/png", "image/webp"]) assert.ok(source.includes(`"${type}"`), type);
    assert.ok(!/text\/csv|spreadsheetml|ms-excel/.test(source), "spreadsheets are not allowed uploads");
  }
  assert.match(supporting, /\/\\.\(pdf\|jpe\?g\|png\|webp\)\$\/i/);
});
