import { describe, expect, test } from "bun:test";
import { enqueueCodSettlements, type CodStatementForPosting } from "./settlements";

class FakeOutbox {
  postings: Array<{ reference: string }> = [];
  async enqueue(posting: { reference: string }) {
    this.postings.push(posting);
    return {
      id: this.postings.length,
      reference: posting.reference,
      status: "pending" as const,
      attempts: 0,
      lastError: null,
      moveId: null,
      moveNumber: null,
    };
  }
}

const statement: CodStatementForPosting = {
  seller_id: "sel_1",
  period: "2026-12",
  amount_due_minor: 15816,
  commission_minor: 11970,
  gst_on_commission_minor: 2155,
  tcs_minor: 1691,
  cod_fee_minor: 0,
  adjustments_minor: 0,
  receipts: [{ id: "rcpt_1", amount_minor: 5816, received_at: "2026-12-20T00:00:00.000Z" }],
};

describe("COD settlement enqueue", () => {
  test("enqueues dues and receipts with stable references", async () => {
    const outbox = new FakeOutbox();
    const result = await enqueueCodSettlements(outbox, [statement], {
      company: "BazarBee India",
      date: "2026-12-31",
    });
    expect(result.references).toEqual([
      "COD-DUES:2026-12:sel_1",
      "COD-RCPT:2026-12:sel_1:rcpt_1",
    ]);
    expect(outbox.postings).toHaveLength(2);
  });

  test("skips zero dues but still posts receipts", async () => {
    const outbox = new FakeOutbox();
    await enqueueCodSettlements(outbox, [{
      ...statement, amount_due_minor: 0, commission_minor: 0, gst_on_commission_minor: 0,
      tcs_minor: 0, adjustments_minor: 0,
    }], { company: "BazarBee India", date: "2026-12-31" });
    expect(outbox.postings.map(posting => posting.reference)).toEqual([
      "COD-RCPT:2026-12:sel_1:rcpt_1",
    ]);
  });

  test("rejects a closed period", async () => {
    const outbox = new FakeOutbox();
    await expect(enqueueCodSettlements(outbox, [{ ...statement, period_closed: true }], {
      company: "BazarBee India", date: "2026-12-31",
    })).rejects.toThrow("closed");
    expect(outbox.postings).toHaveLength(0);
  });
});
