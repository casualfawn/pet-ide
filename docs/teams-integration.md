# Teams integration — plan

The prototype (`src/teams/provider.js`) is a mock that implements the same interface a real
provider will. The UI (`src/components/TeamsView.jsx`) only talks to that interface, so going live
means writing a `graphProvider` and switching to it — no UI rewrite.

## Architecture

```
Browser (TeamsView)  ──►  provider interface  ──►  /api/teams/*  (our Node server, localhost only)
                                                        │
                                                        ├─ MSAL Node: sign-in + token cache (never sent to the browser)
                                                        ├─ Microsoft Graph REST calls
                                                        └─ local cache (SQLite in ~/.pet-ide/teams.db)
```

The server holds the tokens and talks to Graph; the browser only sees normalised conversations and
messages. Same localhost-only + origin checks as the rest of the server.

## 1. Auth (Microsoft Entra ID)

- Register an app in Entra ID (Azure portal → App registrations). Single tenant (your work tenant).
- Platform: *Mobile and desktop* / public client, redirect URI `http://localhost:5317/auth/callback`.
- Flow: authorization code + PKCE via `@azure/msal-node` (`PublicClientApplication`).
  A "Sign in to Teams" button opens the Microsoft login page; the callback hits our server.
- Token cache persisted encrypted on disk (`@azure/msal-node-extensions` uses DPAPI on Windows).
  Refresh tokens keep you signed in; `offline_access` scope required.

**Delegated permissions** (act as you, only see what you can see):

| Need | Scope | Admin consent? |
|---|---|---|
| Sign-in / profile | `User.Read`, `offline_access` | no |
| Names/photos of people | `User.ReadBasic.All` | no |
| Read + send 1:1 / group chats | `Chat.ReadWrite` | no (usually) |
| List your teams + channels | `Team.ReadBasic.All`, `Channel.ReadBasic.All` | no |
| Read channel messages | `ChannelMessage.Read.All` | **yes** |
| Post in channels | `ChannelMessage.Send` | no |

> **Org policy check first:** many companies block user-created app registrations or require admin
> consent for any Graph scope. Talk to IT before building — this is the most likely blocker.

## 2. Graph endpoints (v1.0)

| Feature | Call |
|---|---|
| Chat list | `GET /me/chats?$expand=members,lastMessagePreview&$orderby=lastMessagePreview/createdDateTime desc` |
| Chat messages | `GET /me/chats/{chatId}/messages?$top=50` (newest first; follow `@odata.nextLink` for older) |
| Send in chat | `POST /chats/{chatId}/messages` `{ "body": { "contentType": "html", "content": "..." } }` |
| Mark read | `POST /chats/{chatId}/markChatReadForUser`; unread via `chat.viewpoint.lastMessageReadDateTime` |
| Teams / channels | `GET /me/joinedTeams`, `GET /teams/{id}/channels` |
| Channel messages | `GET /teams/{id}/channels/{cid}/messages` (+ `/messages/{mid}/replies` for threads) |
| Post in channel | `POST /teams/{id}/channels/{cid}/messages` |

## 3. First-run sync + cache

- First run (the "JACK IN" screen): page through all chats, joined teams and channels; pull the
  latest ~100–200 messages per conversation. Older history loads lazily when scrolling up.
- Store everything in SQLite (`better-sqlite3`) keyed by Graph ids, so the UI opens instantly and works offline.
- Respect throttling: on HTTP 429 wait for `Retry-After`; keep concurrency low (2–4 requests).

## 4. Getting new messages

Graph *change notifications* (webhooks) need a publicly reachable HTTPS endpoint, which a localhost
app doesn't have. Options, simplest first:

1. **Polling (start here):** active conversation every ~3–5 s; chat list every ~20–30 s, comparing
   `lastMessagePreview.createdDateTime` to the cache to find conversations with new messages.
2. **Relay later:** a tiny cloud function receives Graph webhooks and forwards them over a
   WebSocket to the IDE (e.g. Azure Functions + Web PubSub, or a dev tunnel). Near-instant, more setup.

## 5. Message content

- Graph message bodies are **HTML** → sanitize with DOMPurify before rendering (never inject raw).
- Handle: @mentions (`mentions[]`), reactions (show counts), attachments/images (link out),
  edited/deleted messages, and skip system events (`messageType != "message"`).

## 6. PET alerts (mentions / VIPs)

The alert rules already live in the provider (`alertReason`), so the real provider only has to fill in
`mentions` on each message:

- **@mention of me:** Graph `chatMessage.mentions[]` → a mention where `mentioned.user.id` equals my
  user id (from `GET /me`). Also cover channel/team-wide mentions (`mentioned.conversation`) if wanted.
- **VIP people / watched conversations:** stored locally (`pet.teams.alerts.v1`); compare `from.user.id`
  / the conversation id. No extra Graph permission needed.
- Mention text arrives as `<at id="0">Name</at>` in the HTML body — render it as the orange mention chip.

## 7. Wiring it in

1. Server: `server/teams/*` — MSAL client, Graph client with retry, SQLite cache, routes:
   `GET /api/teams/status`, `POST /api/teams/login`, `GET /auth/callback`, `GET /api/teams/conversations`,
   `GET /api/teams/messages?conv=…&before=…`, `POST /api/teams/send`, `POST /api/teams/read`.
2. Client: `src/teams/graphProvider.js` implementing the same interface as the mock, using those routes
   plus a poll loop that emits `incoming` events (the PET notifications already listen for these).
3. Swap the export in `src/teams/provider.js` (or pick by a setting) — mock stays for demos/offline.
