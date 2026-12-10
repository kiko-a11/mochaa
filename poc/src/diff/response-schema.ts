import type Anthropic from "@anthropic-ai/sdk";
import { MEMORY_CATEGORIES } from "./memory-policy.js";

const valueFields = {
  category: { type: "string", enum: MEMORY_CATEGORIES },
  value: { type: "string" },
};
const id = { type: "integer" };

export const DIFF_OUTPUT_CONFIG = {
  format: {
    type: "json_schema",
    schema: {
      type: "object",
      properties: {
        reply: { type: "string" },
        memoryUpdates: {
          type: "array",
          items: {
            anyOf: [
              {
                type: "object",
                properties: { op: { type: "string", const: "add" }, ...valueFields },
                required: ["op", "category", "value"],
                additionalProperties: false,
              },
              {
                type: "object",
                properties: { op: { type: "string", const: "update" }, id, ...valueFields },
                required: ["op", "id", "category", "value"],
                additionalProperties: false,
              },
              {
                type: "object",
                properties: { op: { type: "string", const: "delete" }, id },
                required: ["op", "id"],
                additionalProperties: false,
              },
            ],
          },
        },
      },
      required: ["reply", "memoryUpdates"],
      additionalProperties: false,
    },
  },
} satisfies Anthropic.OutputConfig;
