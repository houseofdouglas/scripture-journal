import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { env } from "../config/env";
import { BOOK_INDEX_KEY } from "./book";

const cloudfront = new CloudFrontClient({ region: "us-east-1" });

/**
 * Issue a CloudFront invalidation for `content/books/index.json` so an
 * import / hide / restore is immediately visible on the shelf.
 * No-ops when CLOUDFRONT_DISTRIBUTION_ID is not set (local dev / tests).
 */
export async function invalidateBookIndex(callerReference: string): Promise<void> {
  if (!env.CLOUDFRONT_DISTRIBUTION_ID) return;
  await cloudfront.send(
    new CreateInvalidationCommand({
      DistributionId: env.CLOUDFRONT_DISTRIBUTION_ID,
      InvalidationBatch: {
        CallerReference: callerReference,
        Paths: { Quantity: 1, Items: [`/${BOOK_INDEX_KEY}`] },
      },
    })
  );
}
