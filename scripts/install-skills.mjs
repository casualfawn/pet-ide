// Installs the Claude Code skills PET IDE uses (skills/<name>/) into ~/.claude/skills/<name>/.
// They must be user-level skills: the chip menu runs `claude "/<skill> ..."` inside the repo being reviewed,
// not inside pet-ide, so a project-level .claude/skills here would never be found.
//
//   npm run install-skills            copy new files; skip ones that already exist with different content
//   npm run install-skills -- --force overwrite those too (your local edits in ~/.claude/skills are lost)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
const dst = path.join(os.homedir(), '.claude', 'skills');
const force = process.argv.includes('--force');
let skipped = 0;

for (const skill of fs.readdirSync(src, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  for (const file of fs.readdirSync(path.join(src, skill.name), { recursive: true })) {
    const from = path.join(src, skill.name, file);
    if (fs.statSync(from).isDirectory()) continue;
    const to = path.join(dst, skill.name, file);
    const rel = path.join(skill.name, file);
    if (fs.existsSync(to)) {
      if (fs.readFileSync(to).equals(fs.readFileSync(from))) {
        console.log(`  same     ${rel}`);
        continue;
      }
      if (!force) {
        console.log(`  SKIPPED  ${rel} (differs from the repo copy; rerun with --force to overwrite)`);
        skipped++;
        continue;
      }
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    console.log(`  copied   ${rel}`);
  }
}
console.log(`Skills installed to ${dst}${skipped ? ` (${skipped} skipped)` : ''}`);
