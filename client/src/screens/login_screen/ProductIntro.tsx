import { ReactNode } from "react";
import { ArrowRight, FlaskConical, Github, GitFork, KeyRound, Link2, PlayCircle, Radio, Rewind, Zap } from "lucide-react";

// The landing page's story, shown next to the sign-in card. Every sentence here is true of the code in this repo,
// and the replay picture uses the demo's own refund story (server/src/services/demo/demoStory.ts).

const GITHUB_URL = "https://github.com/deepak-r-fullstack/agent_replay";
const NPM_URL = "https://www.npmjs.com/package/@sritarak/agentreplay";
const AGENTGUARD_URL = "https://agentguard.sritaraksolutions.in";
const PORTFOLIO_URL = "https://deepak.sritaraksolutions.in";

const STEPS = [
  { icon: Radio, title: "Record", text: "The SDK sends every AI call and tool call in the background." },
  { icon: Rewind, title: "Replay", text: "Each run is a timeline: what went in, what came out, cost and time." },
  { icon: GitFork, title: "Fork", text: "Change one step and ask the AI again. Tools never run twice." },
  { icon: FlaskConical, title: "Test", text: "Save the fixed answer as a test, and run them all after any change." },
];

const FEATURES = [
  { icon: GitFork, title: "Forks are safe to press", text: "Only AI steps are asked again. Refunds and emails reuse their recorded result." },
  { icon: Zap, title: "Never slows your app", text: "Batches in the background, a 3-second timeout, and it never throws." },
  { icon: KeyRound, title: "Secrets hidden twice", text: "In the SDK before sending, and again on the server. SDK keys are stored as hashes." },
  { icon: Link2, title: "Undo stays in AgentGuard", text: "A step links to the AgentGuard action it caused; AgentReplay never undoes anything." },
];

// The demo's wrong refund: the lookup found the wrong order, and every step after it "succeeded".
const TIMELINE = [
  { name: "find_order", type: "lookup", detail: "returned order 1041, ₹1,800", time: "40 ms", wrong: true },
  { name: "draft_answer", type: "AI · gpt-4o-mini", detail: "“Your refund for order 1041 is ₹1,800…”", time: "650 ms", wrong: false },
  { name: "issue_refund", type: "tool", detail: "refunded ₹1,800", time: "1.3 s", wrong: false },
  { name: "send_email", type: "tool", detail: "sent", time: "450 ms", wrong: false },
];

// The smallest real use of the SDK (see sdk/README.md).
const CODE_LINES = [
  "$ npm install @sritarak/agentreplay",
  "",
  "init(); // reads AGENTREPLAY_API_KEY",
  'const run = startRun({ name: "Support chat" });',
  'await run.trace("retrieval", "find_order", () => findOrder(id));',
  "run.end();",
];

const ExternalLink = ({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className={className}>
    {children}
  </a>
);

const linkStyle = "font-medium text-white underline decoration-glow underline-offset-4 hover:text-glow";

// ---------- Top of the page: name, promise, two ways in ----------

export const IntroHero = () => (
  <section className="relative overflow-hidden bg-night px-6 pb-10 pt-8 text-white sm:px-10 lg:px-14 lg:pt-12">
    {/* A soft glow and a faint grid give the panel depth without competing with the words. */}
    <div aria-hidden className="pointer-events-none absolute -right-24 -top-32 h-96 w-96 rounded-full bg-glow/15 blur-3xl" />
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 opacity-[0.07]"
      style={{ backgroundImage: "radial-gradient(#ffffff 1px, transparent 1px)", backgroundSize: "22px 22px" }}
    />

    <div className="relative">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <PlayCircle className="h-7 w-7 text-glow" aria-hidden />
          <span className="text-xl font-semibold tracking-tight">AgentReplay</span>
        </div>
        <ExternalLink
          href={GITHUB_URL}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Github className="h-4 w-4" aria-hidden />
          GitHub
        </ExternalLink>
      </div>

      <p className="mt-10 inline-flex items-center gap-2 rounded-full border border-night-line bg-night-soft px-3 py-1 text-xs font-medium text-white/85">
        <span className="h-1.5 w-1.5 rounded-full bg-glow" aria-hidden />
        Open source · Replay, fork and test AI agent runs
      </p>

      <h1 className="mt-4 max-w-xl font-serif text-[34px] leading-[1.15] sm:text-[42px]">
        See exactly what your AI did, <span className="text-glow">step by step.</span>
      </h1>
      <p className="mt-4 max-w-xl text-lg text-white/80">
        AI agents fail quietly: the wrong order, the wrong refund, a polite email, and nothing crashes. AgentReplay records every step so you can
        find the one that went wrong, try a fix safely, and keep it from coming back.
      </p>

      <div className="mt-7 flex flex-wrap gap-3">
        {/* On a phone the sign-in card comes next; on a computer it is already beside this panel. */}
        <a
          href="#try-the-demo"
          className="inline-flex items-center gap-2 rounded-md bg-glow px-5 py-2.5 font-semibold text-night transition-colors hover:bg-white"
        >
          Try the demo
          <ArrowRight className="h-4 w-4" aria-hidden />
        </a>
        <ExternalLink
          href={GITHUB_URL}
          className="inline-flex items-center gap-2 rounded-md border border-white/30 px-5 py-2.5 font-medium text-white transition-colors hover:border-white hover:bg-white/10"
        >
          <Github className="h-4 w-4" aria-hidden />
          Read the code
        </ExternalLink>
      </div>
    </div>
  </section>
);

// ---------- The rest of the story: a replay, how it works, the SDK, what is inside ----------

export const IntroDetails = () => (
  <section className="bg-night px-6 pb-12 pt-2 text-white sm:px-10 lg:px-14 lg:pb-16" aria-labelledby="how-it-works">
    {/* A picture of the product: the demo's wrong refund on the replay timeline. Demo data, not a live run. */}
    <figure>
      <div className="rounded-xl bg-sheet p-5 text-ink shadow-2xl ring-1 ring-black/5" aria-hidden>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">Refund request, order 1042</span>
          <span className="text-sm text-ink-soft">4 steps · 2.5 s</span>
        </div>
        <ol className="mt-4 border-l-2 border-line pl-4">
          {TIMELINE.map((step, index) => (
            <li key={step.name} className="relative pb-3 last:pb-0">
              <span
                className={`absolute -left-[23px] top-1.5 h-3 w-3 rounded-full ring-2 ring-sheet ${step.wrong ? "bg-refused" : "bg-brand"}`}
              />
              <div
                className={`flex flex-wrap items-baseline justify-between gap-x-3 rounded-md px-2 py-1 ${step.wrong ? "bg-refused-tint" : ""}`}
              >
                <span className="font-mono text-sm font-semibold">
                  {index + 1}. {step.name} <span className="font-sans text-xs font-normal text-ink-soft">{step.type}</span>
                </span>
                <span className="text-xs text-ink-soft">{step.time}</span>
                <span className={`w-full text-sm ${step.wrong ? "font-medium text-refused" : "text-ink-soft"}`}>
                  {step.detail}
                  {step.wrong && " (the customer asked about 1042)"}
                </span>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md bg-paper px-3 py-2 text-sm">
          <GitFork className="h-4 w-4 text-brand" />
          <span className="font-medium">Fork with order 1042:</span>
          <span className="rounded bg-refused-tint px-1.5 text-refused line-through">₹1,800</span>
          <span className="rounded bg-done-tint px-1.5 font-semibold text-done">₹2,400</span>
          <span className="text-ink-soft">· refund tool not run again</span>
        </div>
      </div>
      <figcaption className="mt-2 text-sm text-white/70">
        The demo's story: a support bot refunded the wrong order. Press Try the demo to replay and fork it yourself.
      </figcaption>
    </figure>

    <h2 id="how-it-works" className="mt-10 text-sm font-semibold uppercase tracking-wider text-glow">
      How it works
    </h2>
    <ol className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {STEPS.map((step, index) => (
        <li key={step.title} className="rounded-lg border border-night-line bg-night-soft p-4">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-glow text-sm font-bold text-night">{index + 1}</span>
            <step.icon className="h-4 w-4 text-glow" aria-hidden />
            <span className="font-semibold">{step.title}</span>
          </div>
          <p className="mt-2 text-sm text-white/75">{step.text}</p>
        </li>
      ))}
    </ol>

    <h2 className="mt-10 text-sm font-semibold uppercase tracking-wider text-glow">Add it to your agent</h2>
    <pre className="mt-4 overflow-x-auto rounded-lg border border-night-line bg-[#051E24] p-4 font-mono text-[13px] leading-6 text-white/90">
      <code>
        {CODE_LINES.map((line, index) => (
          <span key={index} className={`block ${line.startsWith("$") ? "text-white/70" : ""}`}>
            {line || " "}
          </span>
        ))}
      </code>
    </pre>
    <p className="mt-2 text-sm text-white/70">
      The SDK is{" "}
      <ExternalLink href={NPM_URL} className={linkStyle}>
        on npm
      </ExternalLink>{" "}
      with no runtime dependencies, and wraps OpenAI and Anthropic clients too.
    </p>

    <h2 className="mt-10 text-sm font-semibold uppercase tracking-wider text-glow">What is inside</h2>
    <ul className="mt-4 grid gap-x-6 gap-y-5 sm:grid-cols-2">
      {FEATURES.map((feature) => (
        <li key={feature.title} className="flex gap-3">
          <feature.icon className="mt-0.5 h-5 w-5 shrink-0 text-glow" aria-hidden />
          <div>
            <p className="font-semibold">{feature.title}</p>
            <p className="mt-0.5 text-sm text-white/75">{feature.text}</p>
          </div>
        </li>
      ))}
    </ul>

    <div className="mt-10 border-t border-night-line pt-6 text-sm text-white/75">
      <p>Built with Node.js, Express, MongoDB, React and Vite, TypeScript throughout.</p>
      <p className="mt-2">
        Sister project:{" "}
        <ExternalLink href={AGENTGUARD_URL} className={linkStyle}>
          AgentGuard
        </ExternalLink>{" "}
        puts a person in charge of what AI agents do, and undoes their mistakes. Built by{" "}
        <ExternalLink href={PORTFOLIO_URL} className={linkStyle}>
          Deepak R
        </ExternalLink>
        .
      </p>
    </div>
  </section>
);
