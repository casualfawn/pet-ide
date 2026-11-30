# Review: `<branch>` → `<base>`

**Repo:** owner/name · **PR:** [#123](url) | "no PR" | "local, no PR" · **Ticket:** BIH-xyz · **Head:** `abc1234` · **Date:** YYYY-MM-DD
**Scope:** N files reviewed, +A / −D lines · **Skipped:** package-lock.json, dist/… · **Local unpushed changes reviewed:** yes/no
**Checks run (by the verifier):** `npm run build` ✅ · `npm test` ❌ 2 failed · `npm run lint` not configured

## Verdict: 🔴 Request changes | 🟡 Approve with nits | 🟢 Approve | 🔵 Needs discussion

One or two sentences explaining why, naming the deciding concerns (for example: "C1 breaks the billing webhook consumer, proven by a failing test; C2 is a missing auth check").

---

## 1. Top concerns

### C1. <Short title> · `critical|high|medium` · ✅ tested | 🔎 traced | ❔ unverified · raised by: correctness, impact
- **Where:** `path/to/file.ts:42` (plus downstream: `other/consumer.ts:88`)
- **What:** One or two sentences.
- **Why it matters:** The concrete failure scenario or downstream effect.
- **Evidence:** `<command>` → `<one-line trimmed output>`, or a one-line trace (`a.ts:42` → `b.ts:88` throws)
- **Suggested direction:** One line.

### C2. …
(up to 5; leave out extra entries rather than padding)

---

## 2. Nits

- **N1.** `file.ts:10`: <one line: the issue and the fix>
- **N2.** …

---

## 3. Structure & consistency

**Compared against:** `src/integrations/google/` (closest existing implementation), `src/integrations/base.ts` …

### S1. <Short title> · `high|medium|low`
- **Where:** `src/integrations/meta/client.ts:30-75`, which repeats `src/integrations/google/client.ts:22-70`
- **Issue:** What is duplicated, inconsistent, or smelly.
- **Proposal:** For example: pull out `BaseAdIntegration` with `authenticate()` / `paginate()`, and have both Google and Meta extend it.

### S2. …

---

## 4. Suggested PR comments

Nothing here has been posted. Review each comment, open the link, and post it yourself.

1. **[C1]** [`path/to/file.ts:42`](<PR diff link>) · [permalink](<blob permalink>)
   > <Ready-to-paste comment: friendly, specific, 1–3 sentences, ending with a question or a clear request. Example: "This now returns `null` when the account has no pixels, but `WebhookHandler.process` (consumer.ts:88) destructures the result directly and will throw. Could we return an empty list here, or guard the consumer?">

2. **[S1]** [`src/integrations/meta/client.ts:30`](<PR diff link>) · [permalink](<blob permalink>)
   > <comment>

3. **[N1]** … (start nit comments with "nit:")

(One entry per item from sections 1–3 that deserves a comment, in the same order. In local mode, write `path:line` with no links. Items with no good line say "general PR comment".)

---

<details><summary>Dismissed after verification (N)</summary>

- `<finding id>` (lens): <claim>. **Refuted:** <one-line reason / test that passed>

</details>
