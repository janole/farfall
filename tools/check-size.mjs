import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Gzips every file in dist/, prints the total and the largest files, and fails when the total
// passes the budget: everything the page loads stays under 1 MB over the wire.
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const budget = 1024 * 1024;

const entries = await readdir(dist, { recursive: true, withFileTypes: true });
const files = await Promise.all(entries.filter(entry => entry.isFile()).map(async entry =>
{
    const path = join(entry.parentPath, entry.name);
    const body = await readFile(path);
    return { name: relative(dist, path), raw: body.length, gzipped: gzipSync(body, { level: 9 }).length };
}));
files.sort((a, b) => b.gzipped - a.gzipped);

const kb = bytes => `${(bytes / 1024).toFixed(1)} KB`;
const total = files.reduce((sum, file) => sum + file.gzipped, 0);
for (const file of files.slice(0, 5)) console.log(`  ${kb(file.gzipped).padStart(10)} gzipped  ${kb(file.raw).padStart(10)} raw  ${file.name}`);
console.log(`dist/: ${files.length} files, ${kb(total)} gzipped of a ${kb(budget)} budget.`);
if (total > budget)
{
    console.error(`dist/ is ${kb(total - budget)} over budget.`);
    process.exitCode = 1;
}
