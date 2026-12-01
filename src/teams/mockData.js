// Mock Teams data for the prototype. Shapes loosely mirror what we'd normalise from Microsoft Graph:
// people  ~ /users, conversations ~ /me/chats + /teams/{id}/channels, messages ~ .../messages.

export const ME_ID = 'me';

export const PEOPLE = {
  me: { id: 'me', name: 'You', title: '' },
  priya: { id: 'priya', name: 'Priya Shah', title: 'Backend Engineer' },
  marcus: { id: 'marcus', name: 'Marcus Chen', title: 'Product Manager' },
  elena: { id: 'elena', name: 'Elena Petrova', title: 'QA Lead' },
  jordan: { id: 'jordan', name: 'Jordan Brooks', title: 'DevOps Engineer' },
  sam: { id: 'sam', name: 'Sam Okafor', title: 'Product Designer' },
  lena: { id: 'lena', name: 'Lena Fischer', title: 'Engineering Manager' },
  theo: { id: 'theo', name: 'Theo Martins', title: 'Frontend Engineer' },
};

// Canned replies used by the simulated "other side".
export const REPLIES = {
  priya: ['On it 👍', 'Makes sense — I\'ll push a fix after lunch.', 'Can you send me the stack trace?', 'Nice, that worked locally for me too.', 'Let me check the logs real quick.'],
  marcus: ['Great, I\'ll update the ticket.', 'Can we get this in before Friday?', 'Thanks! Looping in Lena.', 'Sounds good to me.', 'What\'s the ETA on that?'],
  elena: ['I\'ll run the regression suite on it.', 'Found one edge case, writing it up now.', 'QA passed on staging ✅', 'Can you add a test for that?'],
  jordan: ['Pipeline is green now.', 'I bumped the runner image, retry it.', 'Deploying to staging in 5.', 'Looks like a flaky node, re-running.'],
  sam: ['I\'ll share the updated mocks in a bit.', 'Love it, ship it!', 'Can we make that button a bit bigger?', 'Figma link incoming.'],
  lena: ['Thanks for the update.', 'Let\'s discuss in standup tomorrow.', 'Good call.', 'Can you write a short summary for the team?'],
  theo: ['lgtm', 'I can pair on that later if you want.', 'Hm, works on my machine 😅', 'PR is up, mind taking a look?'],
};

// [from, minutesAgo, text]
const M = (from, minsAgo, text) => ({ from, minsAgo, text });

export const SEED = {
  teams: [
    { id: 't-platform', name: 'Platform Team', channels: ['ch-general', 'ch-deploys', 'ch-incidents'] },
    { id: 't-design', name: 'Design Guild', channels: ['ch-design-general', 'ch-design-reviews'] },
  ],
  conversations: [
    {
      id: 'c-priya', kind: 'chat', members: ['me', 'priya'], readMinsAgo: 20,
      messages: [
        M('priya', 60 * 26, 'Hey! did the API change for /builds land yesterday?'),
        M('me', 60 * 26 - 3, 'Yep, merged last night. New field is durationMs.'),
        M('priya', 60 * 26 - 5, 'perfect, updating the client now 👍'),
        M('priya', 12, 'Quick q — are we still on for the 2pm sync?'),
      ],
    },
    {
      id: 'c-marcus', kind: 'chat', members: ['me', 'marcus'], readMinsAgo: 0,
      messages: [
        M('marcus', 60 * 3, 'How\'s the IDE project going? Heard it pings you on mentions now 😄'),
        M('me', 60 * 3 - 2, 'Haha yes. Diff view + terminals are working, Teams chat next.'),
        M('marcus', 60 * 3 - 4, 'Amazing. Demo at Thursday\'s review?'),
        M('me', 60 * 2, 'Sure, I\'ll prep something short.'),
      ],
    },
    {
      id: 'c-elena', kind: 'chat', members: ['me', 'elena'], readMinsAgo: 0,
      messages: [
        M('elena', 60 * 30, 'Regression run finished — 2 failures in the auth suite.'),
        M('me', 60 * 30 - 10, 'Looking now. Probably the token refresh timing.'),
        M('me', 60 * 29, 'Fixed, it was a clock skew issue in the test.'),
        M('elena', 60 * 29 - 2, 'Confirmed green ✅ thanks!'),
      ],
    },
    {
      id: 'c-theo', kind: 'chat', members: ['me', 'theo'], readMinsAgo: 60,
      messages: [
        M('theo', 60 * 5, 'Do you know why the sidebar tree re-renders on every keystroke?'),
        M('me', 60 * 5 - 6, 'Probably the expanded Set being recreated. Memoize it?'),
        M('theo', 45, 'yep that was it, PR is up'),
        M('theo', 44, 'mind taking a look when you get a sec?'),
      ],
    },
    {
      id: 'g-release', kind: 'group', title: 'Release Crew', members: ['me', 'jordan', 'elena', 'marcus'], readMinsAgo: 120,
      messages: [
        M('jordan', 60 * 4, 'Release branch is cut: release/2.14'),
        M('elena', 60 * 4 - 15, 'Starting QA pass now'),
        M('marcus', 60 * 3, 'Release notes draft is in the wiki'),
        M('jordan', 35, 'Staging deploy done, smoke tests passing'),
        M('elena', 30, 'One minor UI glitch on Safari, not a blocker'),
      ],
    },
    {
      id: 'g-lunch', kind: 'group', title: null, members: ['me', 'sam', 'theo', 'priya'], readMinsAgo: 0,
      messages: [
        M('sam', 60 * 50, 'tacos on friday?'),
        M('theo', 60 * 50 - 2, '🌮🌮🌮'),
        M('priya', 60 * 50 - 3, 'I\'m in'),
        M('me', 60 * 50 - 5, 'Count me in'),
      ],
    },
    {
      id: 'ch-general', kind: 'channel', teamId: 't-platform', title: 'General', members: ['me', 'priya', 'jordan', 'lena', 'theo'], readMinsAgo: 60 * 3,
      messages: [
        M('lena', 60 * 24, 'Reminder: planning moves to Wednesday this sprint.'),
        M('priya', 60 * 6, 'New API docs are live — feedback welcome.'),
        M('lena', 60 * 2, 'Great work on the build-time improvements everyone 🚀'),
      ],
    },
    {
      id: 'ch-deploys', kind: 'channel', teamId: 't-platform', title: 'deploys', members: ['me', 'jordan', 'priya'], readMinsAgo: 60,
      messages: [
        M('jordan', 60 * 8, '[prod] api v2.13.4 deployed ✅'),
        M('jordan', 60 * 2, '[staging] api v2.14.0-rc1 deployed'),
        M('jordan', 25, '[staging] web v2.14.0-rc1 deployed'),
      ],
    },
    {
      id: 'ch-incidents', kind: 'channel', teamId: 't-platform', title: 'incidents', members: ['me', 'jordan', 'lena'], readMinsAgo: 0,
      messages: [
        M('jordan', 60 * 72, 'Resolved: elevated 5xx on the gateway (root cause: expired cert).'),
        M('lena', 60 * 71, 'Thanks Jordan. Let\'s add cert expiry alerts.'),
      ],
    },
    {
      id: 'ch-design-general', kind: 'channel', teamId: 't-design', title: 'General', members: ['me', 'sam', 'theo'], readMinsAgo: 0,
      messages: [
        M('sam', 60 * 28, 'Updated the icon set in the shared library.'),
        M('theo', 60 * 27, 'The new spacing tokens are 👌'),
      ],
    },
    {
      id: 'ch-design-reviews', kind: 'channel', teamId: 't-design', title: 'reviews', members: ['me', 'sam', 'theo', 'marcus'], readMinsAgo: 90,
      messages: [
        M('sam', 60 * 5, 'Review request: new onboarding flow (link in thread)'),
        M('marcus', 60 * 4, 'Looks great. One question about step 3.'),
        M('sam', 50, 'Updated step 3 based on feedback, take another look?'),
      ],
    },
  ],
};
