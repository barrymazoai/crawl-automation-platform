import { defineErrors } from "./define-errors.js";

export const resourceHealthErrors = defineErrors({
  "RESOURCE_HEALTH.PROBE_FAILED": {
    category: "RUNTIME",
    message: "A resource health probe failed; this resource is unhealthy.",
  },
  "RESOURCE_HEALTH.WRITE_FAILED": {
    category: "RUNTIME",
    message: "Resource health could not be written; its previous health will expire.",
  },
  "RESOURCE_HEALTH.REFRESH_TIMEOUT": {
    category: "RUNTIME",
    message:
      "A resource health refresh outlasted its lease; this resource is unhealthy until one completes.",
  },
  "RESOURCE_HEALTH.REFRESH_PENDING": {
    category: "RUNTIME",
    message: "The previous resource health refresh has not finished; this one is skipped.",
  },
  "RESOURCE_HEALTH.CONTROLLER_MISMATCH": {
    category: "VALIDATION",
    message: "No resource row matches the configured resource ID and controller.",
  },
});
