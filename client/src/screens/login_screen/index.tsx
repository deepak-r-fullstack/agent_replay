import { FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { DisplayButton, DisplayError } from "components/display_components";
import { authService } from "utils/services/api_services/agentreplay_service";
import { getErrorMessage } from "utils/services/api_services/apiClient";
import { useAuthStore } from "utils/store/authStore";
import { IntroDetails, IntroHero } from "./ProductIntro";

type Mode = "signin" | "signup";

// One screen for signing in, creating an account and trying the demo.
export const LoginScreen = () => {
  const setSession = useAuthStore((state) => state.setSession);
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState<"form" | "demo" | null>(null);

  const run = async (kind: "form" | "demo", request: () => ReturnType<typeof authService.login>) => {
    setError("");
    setLoading(kind);
    try {
      const response = await request();
      setSession(response.data.token, response.data.user);
      navigate(location.pathname === "/" ? "/runs" : location.pathname + location.search, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(null);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    run("form", () =>
      mode === "signin" ? authService.login(email, password) : authService.signup({ name, workspaceName, email, password })
    );
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError("");
  };

  // Someone opened a link to one recording (for example "View recording" in AgentGuard's guided demo). They land on it after signing in.
  const openingRecording = new URLSearchParams(location.search).has("externalId") || /^\/runs\/[^/]+/.test(location.pathname);

  const canSubmit = mode === "signin" ? Boolean(email && password) : Boolean(name && workspaceName && email && password.length >= 8);

  return (
    // Phone: the story's top, then the sign-in card, then the rest of the story.
    // Computer: the story fills a dark panel on the left and the sign-in card stays in view on the right.
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
      <div className="bg-night lg:col-start-1 lg:row-start-1">
        <IntroHero />
      </div>

      <div className="px-4 py-10 sm:px-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:px-10 lg:py-12">
        <div id="try-the-demo" className="mx-auto w-full max-w-md scroll-mt-6 lg:sticky lg:top-8">
          {openingRecording && (
            <p className="mb-6 rounded-lg border border-brand/30 bg-brand-tint px-4 py-3 text-sm" role="note">
              <span className="font-semibold">You are opening a recording.</span> If it came from AgentGuard's guided demo, press <span className="font-semibold">Try the demo</span>{" "}
              and it opens straight away. For your own team's recordings, sign in as usual.
            </p>
          )}

          <section className="rounded-xl border border-line bg-sheet p-5 shadow-lg sm:p-6">
            <h2 className="font-serif text-2xl">Just looking around?</h2>
            <p className="mt-1 text-sm text-ink-soft">Open the demo with sample runs. No account or password needed.</p>
            <DisplayButton
              variant="primary"
              size="lg"
              className="mt-3 w-full"
              loading={loading === "demo"}
              disabled={Boolean(loading)}
              onClick={() => run("demo", () => authService.demo())}
            >
              Try the demo
            </DisplayButton>
          </section>

          <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3 rounded-xl border border-line bg-sheet p-5 sm:p-6" noValidate>
            <div className="flex gap-1 rounded-md bg-ink/5 p-1" role="tablist" aria-label="Sign in or create an account">
              {(["signin", "signup"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={mode === item}
                  onClick={() => switchMode(item)}
                  className={`flex-1 rounded px-3 py-1.5 text-sm font-medium transition-colors ${
                    mode === item ? "bg-sheet text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                  }`}
                >
                  {item === "signin" ? "Sign in" : "Create account"}
                </button>
              ))}
            </div>

            {mode === "signup" && (
              <>
                <div>
                  <label htmlFor="name" className="field-label">
                    Your name
                  </label>
                  <input id="name" autoComplete="name" className="field-input" value={name} onChange={(event) => setName(event.target.value)} required />
                </div>
                <div>
                  <label htmlFor="workspaceName" className="field-label">
                    Your team or company name
                  </label>
                  <input
                    id="workspaceName"
                    autoComplete="organization"
                    className="field-input"
                    value={workspaceName}
                    onChange={(event) => setWorkspaceName(event.target.value)}
                    required
                  />
                </div>
              </>
            )}
            <div>
              <label htmlFor="email" className="field-label">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                className="field-input"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="password" className="field-label">
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                className="field-input"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              {mode === "signup" && <p className="mt-1 text-xs text-ink-faint">Use at least 8 characters.</p>}
            </div>
            {error && <DisplayError message={error} />}
            <DisplayButton type="submit" variant="primary" size="lg" loading={loading === "form"} disabled={!canSubmit || Boolean(loading)}>
              {mode === "signin" ? "Sign in" : "Create my account"}
            </DisplayButton>
          </form>
        </div>
      </div>

      <div className="bg-night lg:col-start-1 lg:row-start-2">
        <IntroDetails />
      </div>
    </div>
  );
};
