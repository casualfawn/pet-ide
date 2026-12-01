import { api, baseName } from './api.js';

// Review targets for the Run panel's target list, from what /review-mega (~/.claude/skills/review-mega) can review:
//   - a branch / PR          -> `/review-mega <branch>`   (remote mode: the PR diff via gh, or origin/base...origin/branch;
//                                                        run from the worktree that has it checked out, its unpushed
//                                                        local work is included too)
//   - local changes           -> `/review-mega --local`    (uncommitted + unpushed work in that worktree)
// Each target = { id, cwd, args, name, code, detail, kind: 'pr' | 'local', repo, branch, reportKeys }.
// reportKeys: how the skill names the report (REPORT_DIR/<branch-or-local>-<date>.md), to spot it when it's written.

const branchKeys = (b) => [...new Set([b, b.replace(/[\\/]/g, '-'), b.replace(/[^\w.-]+/g, '-')])];

function targetsForRepo(r) {
  const out = [];
  const usedPrs = new Set();
  const repo = r.name;
  for (const wt of r.worktrees) {
    const isMain = wt.path.toLowerCase() === r.root.toLowerCase();
    const where = isMain ? repo : baseName(wt.path);
    const pr = wt.branch && r.prs.find((p) => p.headRefName === wt.branch);
    if (pr) {
      usedPrs.add(pr.number);
      out.push({
        kind: 'pr', cwd: wt.path, args: wt.branch, repo, branch: wt.branch, reportKeys: branchKeys(wt.branch),
        name: `${repo} #${pr.number}`,
        detail: `PR #${pr.number}: ${pr.title}\n${wt.branch} → ${pr.baseRefName}${pr.isDraft ? ' (draft)' : ''}\nChecked out in ${wt.path}` +
          (wt.changes || wt.ahead ? `\n+ local work: ${wt.changes} uncommitted, ${wt.ahead} unpushed` : ''),
      });
    } else if (wt.changes > 0 || wt.ahead > 0) {
      out.push({
        kind: 'local', cwd: wt.path, args: '--local', repo, branch: wt.branch, reportKeys: ['local'],
        name: `${where} local`,
        detail: `Local changes on ${wt.branch || 'detached HEAD'} (no PR)\n${wt.changes} uncommitted, ${wt.ahead} unpushed\n${wt.path}`,
      });
    }
  }
  // Open PRs not checked out anywhere: reviewed straight from GitHub, nothing is checked out.
  for (const pr of r.prs) {
    if (usedPrs.has(pr.number)) continue;
    out.push({
      kind: 'pr', cwd: r.root, args: pr.headRefName, repo, branch: pr.headRefName, reportKeys: branchKeys(pr.headRefName),
      name: `${repo} #${pr.number}`,
      detail: `PR #${pr.number}: ${pr.title}\n${pr.headRefName} → ${pr.baseRefName}${pr.isDraft ? ' (draft)' : ''}${pr.author?.login ? ` · ${pr.author.login}` : ''}\nNot checked out: reviewed from GitHub`,
    });
  }
  return out;
}

// Targets for the workspace's projects (several project folders in one repo count once).
export async function loadReviewTargets(projects) {
  const results = await Promise.all(projects.map((p) => api.reviewTargets(p.path).catch((e) => ({ error: e.message, path: p.path }))));
  const seen = new Set();
  const targets = [];
  const notes = [];
  // Branch names and worktree folder names across the repos: megadev names both after the ticket
  // (<KEY>-<slug> and <repo>-worktrees/<KEY>), so the Run panel can tell which tickets were already started.
  const refs = [];
  for (const r of results) {
    if (r.error) {
      notes.push(r.error);
      continue;
    }
    if (!r.isRepo || seen.has(r.root.toLowerCase())) continue;
    seen.add(r.root.toLowerCase());
    refs.push(...(r.branches || []), ...r.worktrees.flatMap((w) => [w.branch, baseName(w.path)]).filter(Boolean));
    if (r.ghError) notes.push(`${r.name}: ${r.ghError}`);
    targets.push(...targetsForRepo(r));
  }
  for (const t of targets) {
    t.id = `target:${t.cwd}|${t.args}`;
    t.code = (t.kind === 'pr' ? t.repo : t.name)[0].toUpperCase();
  }
  return { targets, notes, repos: seen.size, refs };
}

// Does a branch / worktree name belong to this Jira ticket? (KEY, KEY-slug, feature/KEY-slug, ...; any case)
export const refMatchesTicket = (ref, key) => new RegExp(`(^|[/_])${key.replace(/[^\w-]/g, '')}($|[-_/])`, 'i').test(ref);

// PowerShell-safe single-quoted argument.
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
export const reviewCommand = (skill, args) => `claude ${psQuote(`/${skill}${args ? ' ' + args : ''}`)}`;
