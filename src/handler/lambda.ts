import { handle } from "hono/aws-lambda";
import { createApp } from "./app";
import { registerAuthRoutes } from "./auth";
import { registerArticleRoutes } from "./article";
import { registerAnnotationRoutes } from "./annotation";
import { registerProjectRoutes } from "./project";
import { registerBookRoutes } from "./book";

const app = createApp();

registerAuthRoutes(app);
registerArticleRoutes(app);
registerAnnotationRoutes(app);
registerProjectRoutes(app);
registerBookRoutes(app);

// Export the Lambda handler
export const handler = handle(app);
