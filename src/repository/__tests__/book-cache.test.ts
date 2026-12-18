import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";

const envMock = vi.hoisted(() => ({ CLOUDFRONT_DISTRIBUTION_ID: "DIST123", BUCKET_NAME: "test-bucket" }));
vi.mock("../../config/env", () => ({ env: envMock }));

import { invalidateBookIndex } from "../book-cache";

const cfMock = mockClient(CloudFrontClient);

describe("invalidateBookIndex()", () => {
  beforeEach(() => {
    cfMock.reset();
    cfMock.on(CreateInvalidationCommand).resolves({});
    envMock.CLOUDFRONT_DISTRIBUTION_ID = "DIST123";
  });

  it("invalidates exactly /content/books/index.json on the distribution", async () => {
    await invalidateBookIndex("ref-1");
    const input = cfMock.commandCalls(CreateInvalidationCommand)[0]!.args[0].input;
    expect(input.DistributionId).toBe("DIST123");
    expect(input.InvalidationBatch).toEqual({
      CallerReference: "ref-1",
      Paths: { Quantity: 1, Items: ["/content/books/index.json"] },
    });
  });

  it("no-ops when no distribution is configured", async () => {
    envMock.CLOUDFRONT_DISTRIBUTION_ID = "";
    await invalidateBookIndex("ref-2");
    expect(cfMock.commandCalls(CreateInvalidationCommand)).toHaveLength(0);
  });
});
