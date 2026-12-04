/**
 * Vercel's SDK is loaded in one file (docs/RUNNER.md, The sandbox): `packages/runner/src/vercel.ts` is the only file
 * in the repository that imports `@vercel/sandbox`, so what can reach Vercel is one file to review, and a runner on
 * Docker never loads it. Every TypeScript and JavaScript module under each package's `src` and `test` is read, and any
 * other that imports or requires it fails this test.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const packages = join(here, '..', '..');
const ONE_FILE = 'packages/runner/src/vercel.ts';
const SDK_IMPORT = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]@vercel\/sandbox(?:\/[^'"]*)?['"]/;

/** Every module under `dir`, past the dependencies and the builds. */
function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(?:ts|mts|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

describe("Vercel's SDK in one file", () => {
  it('finds `@vercel/sandbox` imported in vercel.ts and nowhere else', () => {
    const files: string[] = [];
    for (const pkg of readdirSync(packages)) {
      for (const sub of ['src', 'test']) {
        const dir = join(packages, pkg, sub);
        if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) walk(dir, files);
      }
    }
    expect(files.length).toBeGreaterThan(10);
    const importing = files
      .filter((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .some((line) => SDK_IMPORT.test(line)),
      )
      .map((f) => relative(join(packages, '..'), f).split(sep).join('/'));
    expect(importing).toEqual([ONE_FILE]);
  });
});
