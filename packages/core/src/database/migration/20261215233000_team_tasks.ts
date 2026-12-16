import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261215233000_team_tasks",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`team_task\` (
          \`root_session_id\` text NOT NULL,
          \`id\` text NOT NULL,
          \`subject\` text NOT NULL,
          \`description\` text NOT NULL,
          \`status\` text NOT NULL,
          \`owner\` text,
          \`blocked_by\` text DEFAULT '[]' NOT NULL,
          \`evidence\` text,
          \`version\` integer DEFAULT 1 NOT NULL,
          \`author_session_id\` text,
          \`author_agent\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`team_task_pk\` PRIMARY KEY(\`root_session_id\`,\`id\`)
        );
      `)
      yield* tx.run(`CREATE INDEX \`idx_team_task_root\` ON \`team_task\` (\`root_session_id\`,\`time_created\`);`)
    })
  },
} satisfies DatabaseMigration.Migration
