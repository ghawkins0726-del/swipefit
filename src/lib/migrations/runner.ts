import { sql } from '@/lib/db';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
  errors: Array<{ file: string; error: string }>;
}

export async function runMigrations(): Promise<MigrationResult> {
  const db = sql();

  await db`
    CREATE TABLE IF NOT EXISTS _migrations (
      name       TEXT PRIMARY KEY,
      applied_at BIGINT NOT NULL
    )
  `;

  const applied = (await db`SELECT name FROM _migrations ORDER BY name`).map(
    (r) => r.name as string,
  );

  const dir = join(__dirname, '.');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const result: MigrationResult = { applied: [], skipped: [], errors: [] };

  for (const file of files) {
    if (applied.includes(file)) {
      result.skipped.push(file);
      continue;
    }

    const content = readFileSync(join(dir, file), 'utf-8');
    const statements = content
      .split(/;\s*$/m)
      .map((s) =>
        s
          .split('\n')
          .filter((line) => !line.trimStart().startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((s) => s.length > 0);

    try {
      for (const stmt of statements) {
        await db([stmt] as unknown as TemplateStringsArray);
      }
      await db`INSERT INTO _migrations (name, applied_at) VALUES (${file}, ${Date.now()})`;
      result.applied.push(file);
    } catch (err) {
      result.errors.push({
        file,
        error: err instanceof Error ? err.message : String(err),
      });
      break;
    }
  }

  return result;
}
