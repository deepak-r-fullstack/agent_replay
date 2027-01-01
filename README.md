# AgentReplay

Record every step of an AI run, see where it went wrong even when nothing failed, fork any step with a changed prompt or model, and save a failed run as a test in one click.

Live demo: https://agentreplay.sritaraksolutions.in (press **Try the demo**, no sign-up). Sister project of [AgentGuard](https://github.com/deepak-r-fullstack/agentguard), which keeps AI agents on a leash and lets you undo what they did.

![The runs list in the demo](docs/screenshots/runs.png)

## Why this exists

AI agents fail quietly. A support bot can look up the wrong order, refund the wrong amount and send a polite email, and nothing crashes. When that happens a team needs four things:

- **See what happened:** every AI call and tool call, in order, with what went in and what came out.
- **Find the quiet mistake:** each run is checked for things that do not add up, such as asking about one order and getting another.
- **Try a fix safely:** change one step and ask the AI again, without running the refund or the email a second time.
- **Make sure it never comes back:** keep the failed run as a test, and run every test after changing the prompt or the model.

AgentReplay does those things, and leaves undoing what the agent did to [AgentGuard](https://github.com/deepak-r-fullstack/agentguard).

## The story the demo tells

A support bot is asked for a refund for order 1042 (₹2,400). It looks up the wrong order (1041, ₹1,800), refunds that, and emails the customer. Nothing crashed, so nothing looked wrong.

1. **Replay** shows each step. The run is marked **Worth checking**, and a card says why: "It asked about order 1042, but got order 1041", and that steps 2, 3 and 4 carried the mistake on.
2. **Fork** that step with the right order data. Only the AI step is asked again. Tools are simulated, so nothing real happens.
3. **Compare** the original and the fork side by side. The wrong amount is marked.
4. **Save as test** keeps the fixed answer as a check ("must mention ₹2,400, must not mention ₹1,800").
5. **Undo** the wrong refund in [AgentGuard](https://agentguard.sritaraksolutions.in). AgentReplay never undoes anything itself; it only links to the matching action.

![The card that points at the wrong lookup](docs/screenshots/hidden-mistake.png)
![Replaying the wrong refund step](docs/screenshots/replay-wrong-refund.png)
![The original and the fork, side by side](docs/screenshots/fork-compare.png)
![Saved tests, all passing](docs/screenshots/tests.png)

> The picture with the "Worth checking" card is from the running app in demo mode. The others are the real website screens filled with the demo story's data, taken before the "Worth checking" card was added. They were taken on a computer with no database, so a stand-in answered the website's requests. Retake them on the live site when you like.

## A 3-minute demo script

| Time | Say | Do |
| --- | --- | --- |
| 0:00 | "AI agents make quiet mistakes. Here is one." | Open the site, press **Try the demo**. Point at the blue note: the demo resets every hour. |
| 0:25 | "Every job the bot did is recorded." | On **Runs**, open **Refund request, order 1042**. |
| 0:50 | "Step 1 looked up order 1041, but the customer asked about 1042." | Read the **Worth checking** card, press **Show step 1**, then click step 2 (**draft_answer**). Show the question the AI was given. |
| 1:20 | "I can fix that one step and try again, safely." | Click **Fork from this step**, change the order data to 1042 and ₹2,400, press **Start the fork**. |
| 1:50 | "Only the AI was asked again. The refund tool did not run." | On the compare screen, show the green "Tools are simulated" note and the marked words (1,800 turned into 2,400). |
| 2:15 | "And I never want this to break again." | Press **Save as test**, choose the two suggested checks, save. |
| 2:35 | "Now I can run every test whenever I change the model." | Open **Tests**, press **Run all tests**. Then pick the model **demo-fast** and run again: one test turns red ("Got worse"). |
| 2:50 | "The wrong refund itself is undone in AgentGuard." | On the compare screen press **Open in AgentGuard to undo**. |

## How this compares

AgentReplay is small on purpose. Other tools cover a lot more (tracing at large scale, evaluation datasets, scoring, dashboards, prompt management), and you may well need them. This is what AgentReplay does differently:

| | AgentReplay | Tracing and evaluation platforms |
| --- | --- | --- |
| Who it is for | People who are not engineers: plain words, one hint per screen | Mostly engineering teams |
| Forking a run | A fork re-asks only AI steps; tools and lookups **never** run | Re-running a step usually means re-running your own code or a playground |
| Undoing what an agent did | Links to the matching action in AgentGuard; never undoes by itself | Not their job |
| Trying it | A free demo that needs no AI key (a scripted model) | Usually a sign-up and keys |
| Cost to run | One free web service and a free database; hard storage and AI-use limits | Hosted plans, or a bigger system to run yourself |

Compare it with [LangSmith](https://www.langchain.com/langsmith), [Langfuse](https://langfuse.com), [Braintrust](https://www.braintrust.dev) and Retrace. Their features change often, so check their own sites rather than trusting this table for them.

## Works with AgentGuard

[AgentGuard](https://github.com/deepak-r-fullstack/agentguard) decides what an AI agent is allowed to do and keeps a record that can be undone. AgentReplay shows how the agent got there. When an agent's tool call goes through AgentGuard, pass its action id to AgentReplay with the SDK's `externalRef`:

```js
run.step({
  name: "issue_refund",
  input: { orderId: "1041" },
  externalRef: { system: "agentguard", id: action.id, url: `https://your-agentguard.example.com/activity?action=${action.id}` },
});
```

The compare screen then lists these steps under **Undo the original actions**, each with a button that opens the action in AgentGuard in a new tab. AgentReplay never calls AgentGuard's undo, so only someone with permission there can approve it.

The demo's wrong refund links to a fixed action id in AgentGuard's demo. AgentGuard's demo needs one small addition for that link to open something: see [`docs/agentguard-demo-link.md`](docs/agentguard-demo-link.md).

## Finding mistakes that did not fail

When a run arrives, and when a fork is made, AgentReplay looks at its first 200 steps with plain rules. No AI is asked, so the same run always gets the same answer and it costs nothing.

| It looks for | Example |
| --- | --- |
| The wrong record | Asked about order 1042, the lookup returned order 1041. It also lists the later steps that used 1041. |
| An error reported as a success | A tool "worked", but its answer says `"success": false` or carries an error |
| A failure nobody dealt with | A step failed and the run still ended as done |
| A cut-off or broken answer | The AI answered with JSON that cannot be read |
| A number from nowhere | The AI's answer has an amount that is not in anything it was given |
| A lookup that found nothing | The next AI step answered anyway |
| The same call again and again | A tool called repeatedly with the same input (an agent going round in circles) |
| One very slow step | Shown as a note, not as a mistake |

The list has a **Worth checking** filter. From the card you can open the step, or try a fix from the first AI step that used the wrong information.

These are rules, so they can miss a mistake and can point at something that is fine. The screen says so, and a run's own status is never changed.

## Record from Python, LangGraph or anything with OpenTelemetry

[OpenTelemetry](https://opentelemetry.io) is the common standard programs use to report what they do. AgentReplay accepts its traces directly, so an app that already uses it needs settings, not new code:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://agentreplay.sritaraksolutions.in/api/ingest/otlp
OTEL_EXPORTER_OTLP_HEADERS=x-api-key=ar_your_key
OTEL_METRICS_EXPORTER=none
OTEL_LOGS_EXPORTER=none
```

- One trace becomes one run. AI calls, tools and lookups become steps; web requests and other plumbing are left out.
- Both ways of sending are read: JSON and protobuf (the compact form Python uses by default). gRPC is not.
- It understands the OpenTelemetry names for AI calls (`gen_ai.*`), OpenInference (used for LangGraph and LangChain) and the Vercel AI SDK.
- Secrets are hidden and storage limits apply, exactly as for the SDK.

The tests replay two recordings made by the real libraries: a LangGraph agent in Python (protobuf) and the Vercel AI SDK in JavaScript (JSON). Both used stand-in AI models, because no AI key was needed for this. See `server/tests/otlp.test.ts`.

## How it works

```mermaid
flowchart LR
    App[Your app or agent] -->|"@sritarak/agentreplay SDK: batched, in the background"| I[POST /api/ingest<br/>SDK key, rate limits, storage limits]
    O[Python, LangGraph, Vercel AI SDK...] -->|OpenTelemetry traces| I
    I -->|secrets hidden again, run checked for hidden mistakes| DB[(MongoDB<br/>runs and steps, per workspace)]
    W[Website<br/>React + Vite] -->|signed-in person| API[Runs, forks, tests API]
    API --> DB
    API -->|fork: AI steps only| LLM[AI model<br/>scripted demo model, OpenAI, Anthropic or Ollama]
    API -.->|links only, never calls it| AG[AgentGuard action]
```

1. **Record.** Your app calls the SDK (`startRun`, `trace`, `step`, or the OpenAI and Anthropic wrappers). Steps go into a small queue and are sent in batches to `POST /api/ingest` with the app's SDK key. The SDK hides secrets first, and the server hides them again.
2. **Replay.** The website shows each run as a timeline. Every step has a type (`llm`, `tool`, `retrieval` or `custom`), its input and output, the model, tokens, cost and time.
3. **Fork.** Pick a step and change what the AI is asked or which model it uses, or type what a tool should have returned. Steps before it are copied. AI steps from there on are asked again. Tool, lookup and custom steps **never run**: their recorded result is reused, or the result you typed is used. A later step that quotes an earlier answer word for word gets the new answer.
4. **Compare.** The original and the fork side by side, with the changed words marked, and the AgentGuard actions the original run caused.
5. **Test.** Save a run's answer as a test with simple checks: `contains`, `not_contains`, `equals`, `max_cost` and `max_ms`. **Run all tests** asks the AI again for each one and says what got better, stayed the same or got worse.

## Key decisions

| Decision | Choice | Why |
| --- | --- | --- |
| What a fork may run | Only AI steps are asked again; tools, lookups and custom steps are never run | A fork must be safe to press. Replaying a refund tool would refund again. |
| Undo | Not here. Steps link to the matching AgentGuard action | Undo belongs where the action was approved and audited, behind AgentGuard's own permissions. |
| Finding hidden mistakes | Plain rules in code, not an AI judge | The same run always gets the same answer, it is free, and the card can say exactly which two values did not match. |
| Other languages | Accept OpenTelemetry, rather than write an SDK for each | One standard already covers Python, LangGraph, LangChain and the Vercel AI SDK. |
| SDK behaviour | Background batches, 3-second timeout, pause after 3 failures, no exceptions, no dependencies | Recording must never slow down or break the app it records. |
| Secrets | Hidden in the SDK before sending, and again on the server | A recording tool is a tempting place for keys and card numbers to pile up. |
| SDK keys | Shown once; only a SHA-256 hash is stored | A database leak does not leak keys. |
| Cost of forks and tests | The demo always uses a free scripted model; paid providers only with allowed models, capped answers, time limits and daily limits per workspace | Anyone can press Fork in the demo, so nobody can run up a bill. |
| Storage | Limits per workspace per day and in total, plus one limit across everyone | The free Atlas cluster is shared with AgentGuard, so one workspace cannot fill it. |
| Who can do what | Owner, developer and viewer roles; every query is scoped to the signed-in workspace | Viewers can look; only owners and developers connect apps, fork and edit tests. |

## What is in the repo

```
sdk/      the "@sritarak/agentreplay" npm package (no runtime dependencies)
examples/ small scripts that use the SDK
server/   Node 22 + Express + MongoDB API
client/   React + Vite + Tailwind website
```

## Run it on your computer

You need Node 22 and a MongoDB (a free Atlas cluster, or one running locally).

```bash
npm install
cp server/env/local.env.example server/env/local.env   # then set MONGO_URI and JWT_SECRET
npm run dev
```

Open http://localhost:5173. Click **Try the demo**, or **Create account**.

## Record your first run

1. In AgentReplay, open **Apps and keys**, add an app and copy its key (it is shown once).
2. Build the SDK and run the example (it needs no AI key):

```bash
npm run build -w sdk
AGENTREPLAY_API_KEY=ar_your_key AGENTREPLAY_URL=http://localhost:5050 node examples/record-a-run.js
```

Open **Runs** in AgentReplay to see it: click the run to replay it step by step. See [`sdk/README.md`](sdk/README.md) for how to use the SDK in your own app.

## Put it on the internet (free)

The whole site is one free Render web service plus a free Atlas database. `render.yaml` describes the service.

1. **Atlas database user.** In MongoDB Atlas (cluster in Mumbai), open **Database Access** > **Add New Database User**. Choose a username and a long password, and give it **Read and write to any database**. Under **Network Access**, allow `0.0.0.0/0` (Render's free service has no fixed address). Open **Connect** > **Drivers** and copy the connection string. Put the database name `agentreplay` before the `?`, for example `mongodb+srv://USER:PASSWORD@cluster.mongodb.net/agentreplay?retryWrites=true&w=majority`.
2. **Render Blueprint.** In Render choose **New +** > **Blueprint**, pick this repository, and press **Apply**. When asked for `MONGO_URI`, paste the connection string from step 1. Leave `LLM_API_KEY` empty. The other settings are already filled in: `LLM_PROVIDER=demo` means the whole site works with no paid AI key.
3. **Check it.** When the deploy finishes, open the `onrender.com` address Render shows. Press **Try the demo**. You should see six runs and two tests. The free service sleeps when nobody visits, so the first visit after a while takes about a minute.
4. **Your own address (Hostinger).** In Render open the service > **Settings** > **Custom Domains** > **Add Custom Domain** and type `agentreplay.sritaraksolutions.in`. Render shows a target such as `agentreplay.onrender.com`. In Hostinger open **Domains** > `sritaraksolutions.in` > **DNS / Nameservers** and add a record: type `CNAME`, name `agentreplay`, target the address Render showed, TTL as offered. Back in Render press **Verify**. The padlock (HTTPS) appears by itself after a few minutes.
5. **The npm package** `@sritarak/agentreplay` is already published; nothing to do there unless you change `sdk/`.

Good to know:

- The demo workspace starts again from its story every hour. On a sleeping free service the reset also happens when the first visitor arrives after an hour.
- Storage is limited: 20 MB a day and 100 MB in total per workspace (5 MB a day for the demo) and **250 MB across everyone**, because the free Atlas cluster is shared with AgentGuard. Each run counts 1 KB on top of its steps. Counted bytes are a little less than what Atlas really uses (indexes and overhead), so the limits keep a safe margin. A daily clean-up works out each total again from the real data.
- Using a paid AI model later is optional: set `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY` and `LLM_ALLOWED_MODELS` in Render. The demo workspace always keeps using the free scripted model.

## Tests and checks

```bash
npm run typecheck   # SDK, server and client
npm test            # server tests use an in-memory MongoDB (downloaded on first run)
npm run build
```

There are 560 automated tests: 484 for the server and 76 for the SDK. GitHub Actions runs all three commands on every push and pull request, and two browser checks on desktop and phone width: the landing page, and `npm run check:hidden-mistakes`, which opens the demo, finds the wrong order, tries a fix, and then sends a LangGraph recording in over OpenTelemetry. The tests cover:

- **Hidden mistakes:** each rule, with runs that should be marked and runs that should not (`findings`).
- **OpenTelemetry:** recordings from the real libraries, runs arriving in pieces, the same step sent twice, secrets, keys and broken input (`otlp`).

- **SDK:** sending in the background in batches of at most 500 steps, never waiting on the network, the pause after repeated failures, never throwing, secret hiding, and the OpenAI and Anthropic wrappers returning the very same result or error (`sdk/tests`).
- **Recording:** SDK key checks (missing, unknown or switched-off keys, and a sign-in token used in place of a key), runs arriving ordered and masked, storage limits per workspace and across everyone (`ingest`, `sdkIngest`, `storageLimit`, `globalLimit`, `storageCleanup`).
- **Forks:** only AI steps are asked again, which edits are allowed, word-for-word replacement in later steps, time limits, and daily limits that repeated timeouts cannot get around, because a fork that reached a paid provider still counts (`fork`, `forkText`, `forkCosts`, `llmCosts`).
- **Tests and suites:** every check type, better, same or worse against the last run, and the daily limits (`checks`, `testsAndSuites`).
- **Workspaces and keys:** a team sees only its own apps and runs, another team cannot rotate or revoke your key, and the shared demo is protected (`apps`, `auth`, `runs`, `demoProtection`).
- **Links to AgentGuard:** link rules, and the guided demo app (`externalRef`, `agentGuardDemoLink`).

## Security notes

- Passwords are hashed with bcrypt, and signing in takes as long for an unknown email as for a wrong password.
- Sign-in, sign-up, ingest, forks and test runs each have their own rate limits.
- SDK keys start with `ar_` so secret scanners can spot them, are shown once and stored only as a hash. A key can be rotated or revoked.
- API keys, bearer tokens, passwords, emails and card numbers are hidden before a step is stored. Every piece of text is cut at 32 KB.
- Links to other systems must be `https://`, at most 500 characters, and carry no password or key. A link that breaks the rules is dropped and the step is still recorded.
- AgentReplay never calls AgentGuard. It only shows a link, so undo stays behind AgentGuard's permissions and audit trail.

## Known limitations (and what I would do next)

- **Streaming AI calls are not recorded** by the OpenAI and Anthropic wrappers yet. Next: record the joined stream when it ends.
- **A fork cannot show what a tool would really return** for a changed input, because tools never run. You can type the result yourself. Next: let an app register a safe, read-only "dry run" for a tool.
- **Answers are passed on only word for word.** A later step gets the fork's new answer only when it quoted the old answer exactly (8 characters or more).
- **Checks are simple word, cost and time checks.** There is no AI judge for open-ended answers yet.
- **Hidden-mistake rules are only rules.** They compare ids, numbers and errors. They cannot tell that a well-worded answer is wrong.
- **OpenTelemetry runs are shown in the order they arrive.** Programs send a long run in pieces, and a piece sent late is added at the end. Cost shows as a dash unless the program sends it.
- **Runs up to 1,000 steps**, 32 KB of text per step, and the storage limits above, because it runs on free hosting.
- **Free hosting:** the first visit after a quiet spell takes about a minute, and the shared demo resets every hour.


## License

MIT

## Links from recorded apps

A recording app can link to `/runs?externalId=<SDK run id>`. This finds exact recorded ids inside the signed-in workspace only, and the link survives sign-in. It does not treat the SDK id as a database run id, does not show runs across workspaces, and does not grant access through a link.

- **Exactly one match opens the run straight away.** "All runs" on that screen returns to the filtered list. If the same id exists in several apps, the list stays, with each app's name.
- **No match yet: "Your recording is on its way".** For up to a minute the page checks again by itself (background delivery can take a few seconds). After that it says the recording is not available in this workspace. It never shows a different recording in its place.
- **Signed out:** the sign-in screen says a recording is being opened, and that recordings from AgentGuard's guided demo open with **Try the demo**.
- **A run whose steps link to AgentGuard** shows a banner at the top: AgentReplay cannot change or undo anything, and "Open this action in AgentGuard" goes back to the action. Undo stays in AgentGuard.

### Checking that a recording arrived (for the recording app)

`GET /api/ingest/runs/:externalId?ref=<AgentGuard action id>`, with the app's SDK key in `x-api-key`, answers `{ externalId, status, stepCount, linked }`, or 404. Only the app's **own** runs are found; another app's run with the same id is "not found". `linked` is true only when a step links to that AgentGuard action. No recorded text is returned. It has its own rate limit (300 a minute per app), separate from sending.

### AgentGuard's guided demo

Optional: set `AGENTGUARD_DEMO_SDK_KEY` (`ar_` + 48 hex characters, secret) to the same value as AgentGuard's `AGENTREPLAY_API_KEY`. The demo workspace then keeps an **AgentGuard guided demo** app with that key:

- its key cannot be rotated or revoked by visitors;
- its recordings from the last 24 hours survive the hourly demo reset (forks of them, and everything visitors add, do not);
- it is checked at start-up and at every reset; removing the setting switches the old key off.

So a visitor who presses "View recording" in AgentGuard and then **Try the demo** sees their own booking's journey. These recordings are practice data in the shared demo, so every demo visitor can see them, and they count towards the demo's 5 MB a day storage limit.
