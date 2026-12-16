import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20261216090000_team_artifacts",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`team_artifact\` (
          \`root_session_id\` text NOT NULL,
          \`id\` text NOT NULL,
          \`title\` text NOT NULL,
          \`author_session_id\` text,
          \`author_agent\` text,
          \`derived_from\` text DEFAULT '[]' NOT NULL,
          \`current_version\` integer DEFAULT 1 NOT NULL,
          \`retracted_at\` integer,
          \`retracted_reason\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`team_artifact_pk\` PRIMARY KEY(\`root_session_id\`,\`id\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`team_artifact_version\` (
          \`root_session_id\` text NOT NULL,
          \`artifact_id\` text NOT NULL,
          \`version\` integer NOT NULL,
          \`content\` text NOT NULL,
          \`note\` text,
          \`author_session_id\` text,
          \`author_agent\` text,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`team_artifact_version_pk\` PRIMARY KEY(\`root_session_id\`,\`artifact_id\`,\`version\`)
        );
      `)
      yield* tx.run(
        `CREATE INDEX \`idx_team_artifact_root\` ON \`team_artifact\` (\`root_session_id\`,\`time_created\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`idx_team_artifact_version_artifact\` ON \`team_artifact_version\` (\`root_session_id\`,\`artifact_id\`,\`version\`);`,
      )
    })
  },
} satisfies DatabaseMigration.Migration
