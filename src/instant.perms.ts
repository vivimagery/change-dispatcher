import type { InstantRules } from "@instantdb/react";

const rules = {
  changes: {
    allow: {
      view: "auth.id in data.ref('owner.id')",
      create: "auth.id != null",
      update: "auth.id in data.ref('owner.id')",
      delete: "auth.id in data.ref('owner.id')",
    },
    bind: ["isOwner", "auth.id in data.ref('owner.id')"],
  },
  settings: {
    allow: {
      view: "auth.id in data.ref('owner.id')",
      create: "auth.id != null",
      update: "auth.id in data.ref('owner.id')",
      delete: "auth.id in data.ref('owner.id')",
    },
    bind: ["isOwner", "auth.id in data.ref('owner.id')"],
  },
} satisfies InstantRules;

export default rules;
