#!/usr/bin/env node
// Read-only Jira helper for the megadev skill.
//
//   node jira.mjs issue <KEY>          the ticket as Markdown (fields, description, comments, links, subtasks)
//   node jira.mjs search "<JQL>" [max] one line per ticket: KEY [status] (type) summary
//
// How it reaches Jira:
//   1. JIRA_BASE_URL + JIRA_EMAIL + JIRA_API_TOKEN in the environment: straight to Jira.
//   2. Otherwise through the PET IDE server (PET_IDE_URL, default http://127.0.0.1:5317), which holds the
//      credentials and only forwards read-only requests.
// There are no write commands on purpose: megadev never changes tickets.

const [cmd, arg, maxArg] = process.argv.slice(2);
const { JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN } = process.env;
const IDE = (process.env.PET_IDE_URL || 'http://127.0.0.1:5317').replace(/\/+$/, '');
const direct = JIRA_BASE_URL && JIRA_EMAIL && JIRA_API_TOKEN;

async function get(apiPath) {
  let res;
  try {
    res = direct
      ? await fetch(JIRA_BASE_URL.replace(/\/+$/, '') + apiPath, {
          headers: { Accept: 'application/json', Authorization: 'Basic ' + Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64') },
        })
      : await fetch(`${IDE}/api/jira/proxy?path=${encodeURIComponent(apiPath)}`, { headers: { Accept: 'application/json' } });
  } catch (e) {
    fail(`can't reach Jira (${direct ? 'direct' : `via PET IDE at ${IDE}`}): ${e.cause?.code || e.message}. ` +
      'Start PET IDE (npm run dev) or set JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN.');
  }
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    fail(`unexpected response (${res.status}) from ${direct ? 'Jira' : 'PET IDE (restart it if it predates the Jira routes)'}`);
  }
  if (!res.ok) fail(`${res.status}: ${body.errorMessages?.join('; ') || body.error || JSON.stringify(body.errors || body).slice(0, 300)}`);
  return body;
}

function fail(msg) {
  console.error(`jira.mjs: ${msg}`);
  process.exit(1);
}

// ---- Atlassian Document Format -> Markdown -------------------------------------------------------------
function adf(node, ctx = { list: [] }) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((n) => adf(n, ctx)).join('');
  const kids = (sep = '') => (node.content || []).map((n) => adf(n, ctx)).join(sep);
  const a = node.attrs || {};
  switch (node.type) {
    case 'doc':
      return kids().replace(/\n{3,}/g, '\n\n').trim();
    case 'paragraph':
      return kids() + '\n\n';
    case 'heading':
      return `${'#'.repeat(Math.min(6, (a.level || 1) + 2))} ${kids()}\n\n`; // nested under the issue's own headings
    case 'text': {
      let t = node.text || '';
      for (const m of node.marks || []) {
        if (m.type === 'code') t = '`' + t + '`';
        else if (m.type === 'strong') t = `**${t}**`;
        else if (m.type === 'em') t = `*${t}*`;
        else if (m.type === 'strike') t = `~~${t}~~`;
        else if (m.type === 'link') t = `[${t}](${m.attrs?.href})`;
      }
      return t;
    }
    case 'hardBreak':
      return '\n';
    case 'bulletList':
    case 'orderedList': {
      ctx.list.push(node.type === 'orderedList' ? 1 : 0);
      const out = (node.content || []).map((li, i) => {
        const indent = '  '.repeat(ctx.list.length - 1);
        const mark = node.type === 'orderedList' ? `${(a.order || 1) + i}.` : '-';
        return `${indent}${mark} ${adf(li, ctx).trim().replace(/\n(?!\s*[-\d])/g, `\n${indent}  `)}\n`;
      }).join('');
      ctx.list.pop();
      return out + (ctx.list.length ? '' : '\n');
    }
    case 'listItem':
      return kids().replace(/\n\n/g, '\n');
    case 'taskList':
      return (node.content || []).map((t) => `- [${t.attrs?.state === 'DONE' ? 'x' : ' '}] ${adf(t.content, ctx).trim()}\n`).join('') + '\n';
    case 'codeBlock':
      return '```' + (a.language || '') + '\n' + kids() + '\n```\n\n';
    case 'blockquote':
      return kids().trim().split('\n').map((l) => `> ${l}`).join('\n') + '\n\n';
    case 'panel':
      return `> **${(a.panelType || 'note').toUpperCase()}:** ${kids().trim().replace(/\n/g, '\n> ')}\n\n`;
    case 'expand':
    case 'nestedExpand':
      return `**${a.title || 'Details'}**\n\n${kids()}`;
    case 'rule':
      return '---\n\n';
    case 'mention':
      return `@${(a.text || '').replace(/^@/, '') || 'someone'}`;
    case 'emoji':
      return a.text || a.shortName || '';
    case 'status':
      return `[${a.text}]`;
    case 'date':
      return a.timestamp ? new Date(Number(a.timestamp)).toISOString().slice(0, 10) : '';
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return a.url ? `<${a.url}>` : '';
    case 'mediaSingle':
    case 'mediaGroup':
      return '[attachment: see the ticket in Jira]\n\n';
    case 'media':
      return '';
    case 'table': {
      const rows = (node.content || []).map((r) => (r.content || []).map((c) => adf(c.content, ctx).trim().replace(/\n+/g, ' ').replace(/\|/g, '\\|')));
      if (!rows.length) return '';
      const w = Math.max(...rows.map((r) => r.length));
      const line = (r) => `| ${Array.from({ length: w }, (_, i) => r[i] || '').join(' | ')} |`;
      return [line(rows[0]), `|${' --- |'.repeat(w)}`, ...rows.slice(1).map(line)].join('\n') + '\n\n';
    }
    default:
      return kids();
  }
}

// A field value (custom or not) as short text, or '' to skip it.
function fieldText(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(fieldText).filter(Boolean).join(', ');
  if (v.type === 'doc') return adf(v);
  return v.value || v.name || v.displayName || v.key || '';
}

const SKIP_FIELDS = new Set([
  'summary', 'description', 'comment', 'issuelinks', 'subtasks', 'parent', 'status', 'issuetype', 'priority', 'assignee',
  'reporter', 'creator', 'created', 'updated', 'labels', 'components', 'fixVersions', 'versions', 'project', 'watches',
  'votes', 'worklog', 'attachment', 'timetracking', 'lastViewed', 'statuscategorychangedate', 'statusCategory',
  'workratio', 'aggregateprogress', 'progress', 'thumbnail', 'issuerestriction', 'security',
]);

async function issue(key) {
  if (!/^[A-Z][A-Z0-9_]+-\d+$/i.test(key || '')) fail('usage: jira.mjs issue <KEY>   (for example BIOH-123)');
  key = key.toUpperCase();
  const it = await get(`/rest/api/3/issue/${key}?expand=names`);
  const f = it.fields;
  const names = it.names || {};
  const comments = await get(`/rest/api/3/issue/${key}/comment?maxResults=100&orderBy=created`).catch(() => ({ comments: f.comment?.comments || [] }));
  const out = [];
  out.push(`# ${it.key}: ${f.summary}`, '');
  const meta = [
    ['Type', f.issuetype?.name],
    ['Status', f.status?.name],
    ['Priority', f.priority?.name],
    ['Assignee', f.assignee?.displayName || 'unassigned'],
    ['Reporter', f.reporter?.displayName],
    ['Parent', f.parent && `${f.parent.key}: ${f.parent.fields?.summary}`],
    ['Labels', f.labels?.join(', ')],
    ['Components', f.components?.map((c) => c.name).join(', ')],
    ['Fix versions', f.fixVersions?.map((c) => c.name).join(', ')],
    ['Created', f.created?.slice(0, 10)],
    ['Updated', f.updated?.slice(0, 10)],
  ];
  for (const [k, v] of meta) if (v) out.push(`- **${k}:** ${v}`);
  // Custom fields with a value (acceptance criteria, story points, sprint, team, ...).
  for (const [id, v] of Object.entries(f)) {
    if (SKIP_FIELDS.has(id) || !id.startsWith('customfield_')) continue;
    const text = fieldText(v).trim();
    if (!text || /^\{.*\}$/.test(text)) continue;
    const label = names[id] || id;
    if (/^(rank|development|team id)$/i.test(label)) continue; // internal noise
    if (text.includes('\n')) out.push('', `## ${label}`, '', text);
    else out.push(`- **${label}:** ${text}`);
  }
  out.push('', '## Description', '', adf(f.description) || '_(empty)_');
  if (f.subtasks?.length) {
    out.push('', '## Subtasks', '');
    for (const s of f.subtasks) out.push(`- ${s.key} [${s.fields?.status?.name}] ${s.fields?.summary}`);
  }
  if (f.issuelinks?.length) {
    out.push('', '## Linked issues', '');
    for (const l of f.issuelinks) {
      const other = l.outwardIssue || l.inwardIssue;
      const rel = l.outwardIssue ? l.type?.outward : l.type?.inward;
      out.push(`- ${rel}: ${other.key} [${other.fields?.status?.name}] ${other.fields?.summary}`);
    }
  }
  if (f.attachment?.length) out.push('', `## Attachments`, '', ...f.attachment.map((a) => `- ${a.filename} (${a.mimeType})`));
  const cs = comments.comments || [];
  out.push('', `## Comments (${cs.length}, oldest first)`, '');
  for (const c of cs) out.push(`### ${c.author?.displayName || 'someone'}, ${c.created?.slice(0, 10)}`, '', adf(c.body) || '_(empty)_', '');
  console.log(out.join('\n').replace(/\n{3,}/g, '\n\n').trim());
}

async function search(jql, max) {
  if (!jql) fail('usage: jira.mjs search "<JQL>" [max]');
  const n = Math.max(1, Math.min(100, Number(max) || 20));
  const r = await get(`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=${n}&fields=summary,status,issuetype`);
  if (!r.issues?.length) return console.log('(no matches)');
  for (const i of r.issues) console.log(`${i.key} [${i.fields.status?.name}] (${i.fields.issuetype?.name}) ${i.fields.summary}`);
}

if (cmd === 'issue') await issue(arg);
else if (cmd === 'search') await search(arg, maxArg);
else fail('usage: jira.mjs issue <KEY> | jira.mjs search "<JQL>" [max]');
