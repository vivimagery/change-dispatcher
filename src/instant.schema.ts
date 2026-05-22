import { i } from "@instantdb/react";

const _schema = i.schema({
  entities: {
    $files: i.entity({
      path: i.string().unique().indexed(),
      url: i.string(),
    }),
    $users: i.entity({
      email: i.string().unique().indexed().optional(),
      imageURL: i.string().optional(),
      type: i.string().optional(),
    }),
    changes: i.entity({
      name: i.string(),
      changeType: i.string(),
      energyType: i.string(),
      date: i.string(),
      cbesCortisol: i.number(),
      cbesGps: i.number(),
      cbesHabit: i.number(),
      cbesFailure: i.number(),
      cbesPast: i.number(),
      cbesPresent: i.number(),
      cbesFuture: i.number(),
      createdAt: i.number().indexed(),
    }),
    settings: i.entity({
      key: i.string().unique().indexed(),
      value: i.number(),
    }),
    cbesSnapshots: i.entity({
      phase: i.string(),
      scoredAt: i.number().indexed(),
      amygdala: i.number(),
      entorhinal: i.number(),
      striatum: i.number(),
      habenula: i.number(),
      againstTotal: i.number(),
      past: i.number(),
      present: i.number(),
      future: i.number(),
      forTotal: i.number(),
      total: i.number(),
    }),
    protocolSessions: i.entity({
      startedAt: i.number().indexed(),
      completedAt: i.number(),
      status: i.string(),
      protocolType: i.string(),
      targetStructures: i.string(),
      notes: i.string(),
    }),
    exerciseLogs: i.entity({
      exerciseType: i.string(),
      targetStructure: i.string(),
      popaPhase: i.string(),
      startedAt: i.number(),
      completedAt: i.number(),
      durationSeconds: i.number(),
      skipped: i.number(),
      userInput: i.string(),
    }),
  },
  links: {
    $usersLinkedPrimaryUser: {
      forward: {
        on: "$users",
        has: "one",
        label: "linkedPrimaryUser",
        onDelete: "cascade",
      },
      reverse: {
        on: "$users",
        has: "many",
        label: "linkedGuestUsers",
      },
    },
    changeOwner: {
      forward: {
        on: "changes",
        has: "one",
        label: "owner",
      },
      reverse: {
        on: "$users",
        has: "many",
        label: "changes",
      },
    },
    settingOwner: {
      forward: {
        on: "settings",
        has: "one",
        label: "owner",
      },
      reverse: {
        on: "$users",
        has: "many",
        label: "settings",
      },
    },
    snapshotChange: {
      forward: {
        on: "cbesSnapshots",
        has: "one",
        label: "change",
      },
      reverse: {
        on: "changes",
        has: "many",
        label: "snapshots",
      },
    },
    sessionChange: {
      forward: {
        on: "protocolSessions",
        has: "one",
        label: "change",
      },
      reverse: {
        on: "changes",
        has: "many",
        label: "sessions",
      },
    },
    snapshotSession: {
      forward: {
        on: "cbesSnapshots",
        has: "one",
        label: "session",
      },
      reverse: {
        on: "protocolSessions",
        has: "many",
        label: "snapshots",
      },
    },
    exerciseSession: {
      forward: {
        on: "exerciseLogs",
        has: "one",
        label: "session",
      },
      reverse: {
        on: "protocolSessions",
        has: "many",
        label: "exercises",
      },
    },
  },
  rooms: {},
});

type _AppSchema = typeof _schema;
interface AppSchema extends _AppSchema {}
const schema: AppSchema = _schema;

export type { AppSchema };
export default schema;
