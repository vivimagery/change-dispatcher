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
  },
  rooms: {},
});

type _AppSchema = typeof _schema;
interface AppSchema extends _AppSchema {}
const schema: AppSchema = _schema;

export type { AppSchema };
export default schema;
