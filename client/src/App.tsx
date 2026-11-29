import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

function Router() {
  // make sure to consider if you need authentication for certain routes
  return (
    <Switch>
      <Route path={"/"} component={Home} />
      <Route path={"/404"} component={NotFound} />
      {/* Final fallback route */}
      <Route component={NotFound} />
    </Switch>
  );
}

// NOTE: About Theme
// - First choose a default theme according to your design style (dark or light bg), than change color palette in index.css
//   to keep consistent foreground/background color across components
// - If you want to make theme switchable, pass `switchable` ThemeProvider and use `useTheme` hook

const OFFLINE_MODE = import.meta.env.VITE_APP_MODE === "android-demo";

function AuthGate({ children }: { children: React.ReactNode }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const utils = trpc.useUtils();
  const me = trpc.auth.me.useQuery(undefined, { enabled: !OFFLINE_MODE, retry: false, refetchOnWindowFocus: false });
  const login = trpc.auth.login.useMutation({
    onSuccess: async result => {
      setPassword("");
      setFormError("");
      if ("mfaRequired" in result && result.mfaRequired) {
        setChallengeToken(result.challengeToken);
        return;
      }
      await utils.auth.me.invalidate();
    },
    onError: error => setFormError(error.message),
  });
  const verifyMfa = trpc.auth.verifyMfaLogin.useMutation({
    onSuccess: async () => {
      setChallengeToken("");
      setTotpCode("");
      setFormError("");
      await utils.auth.me.invalidate();
    },
    onError: error => setFormError(error.message),
  });

  if (OFFLINE_MODE) return <>{children}</>;

  if (me.isLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground">Проверка сессии…</div>;
  }
  if (me.data) return <><MfaSetupPanel />{children}</>;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    login.mutate({ email, password });
  };
  const submitTotp = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError("");
    verifyMfa.mutate({ challengeToken, code: totpCode });
  };

  if (challengeToken) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background px-4">
        <form onSubmit={submitTotp} className="w-full max-w-sm space-y-5 rounded-xl border border-border bg-card p-6 shadow-xl">
          <div className="space-y-2 text-center">
            <div className="text-xs font-semibold tracking-[0.3em] text-primary">SKILL TRADER AI MAX</div>
            <h1 className="text-2xl font-semibold">Подтверждение входа</h1>
            <p className="text-sm text-muted-foreground">Введите код приложения или 32-значный резервный код</p>
          </div>
          <label className="block space-y-2 text-sm">
            <span>Одноразовый код</span>
            <input
              type="text"
              inputMode="text"
              autoComplete="one-time-code"
              pattern="(?:[0-9]{6}|[A-Fa-f0-9]{32})"
              maxLength={32}
              required
              value={totpCode}
              onChange={event => setTotpCode(event.target.value.replace(/[^A-Fa-f0-9]/giu, "").slice(0, 32).toUpperCase())}
              className="w-full rounded-md border border-input bg-background px-3 py-3 text-center text-2xl tracking-[0.5em] outline-none focus:ring-2 focus:ring-ring"
            />
          </label>
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          <button type="submit" disabled={verifyMfa.isPending || (totpCode.length !== 6 && totpCode.length !== 32)} className="w-full rounded-md bg-primary px-4 py-2.5 font-medium text-primary-foreground disabled:opacity-50">
            {verifyMfa.isPending ? "Проверка…" : "Подтвердить"}
          </button>
          <button
            type="button"
            onClick={() => { setChallengeToken(""); setTotpCode(""); setFormError(""); }}
            className="w-full rounded-md border border-border px-4 py-2.5 text-sm"
          >
            Вернуться ко входу
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5 rounded-xl border border-border bg-card p-6 shadow-xl">
        <div className="space-y-2 text-center">
          <div className="text-xs font-semibold tracking-[0.3em] text-primary">SKILL TRADER AI MAX</div>
          <h1 className="text-2xl font-semibold">Вход администратора</h1>
          <p className="text-sm text-muted-foreground">Доступ только для владельца приложения</p>
        </div>
        <label className="block space-y-2 text-sm">
          <span>Email</span>
          <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2 outline-none focus:ring-2 focus:ring-ring" />
        </label>
        <label className="block space-y-2 text-sm">
          <span>Пароль</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2 outline-none focus:ring-2 focus:ring-ring" />
        </label>
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <button type="submit" disabled={login.isPending || !password} className="w-full rounded-md bg-primary px-4 py-2.5 font-medium text-primary-foreground disabled:opacity-50">
          {login.isPending ? "Проверка…" : "Войти"}
        </button>
      </form>
    </main>
  );
}

function MfaSetupPanel() {
  const [setup, setSetup] = useState<{ secret: string; provisioningUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [setupPassword, setSetupPassword] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryTotp, setRecoveryTotp] = useState("");
  const status = trpc.mfa.status.useQuery(undefined, { retry: false });
  const begin = trpc.mfa.beginEnrollment.useMutation({
    onSuccess: result => { setSetup(result); setSetupPassword(""); setError(""); },
    onError: mutationError => setError(mutationError.message),
  });
  const confirm = trpc.mfa.confirmEnrollment.useMutation({
    onSuccess: async result => {
      setSetup(null);
      setCode("");
      setRecoveryCodes(result.codes);
      setError("");
      await status.refetch();
    },
    onError: mutationError => setError(mutationError.message),
  });
  const recovery = trpc.mfa.generateRecoveryCodes.useMutation({
    onSuccess: result => { setRecoveryCodes(result.codes); setRecoveryPassword(""); setRecoveryTotp(""); setError(""); },
    onError: mutationError => setError(mutationError.message),
  });

  const mfaEnabled = recoveryCodes !== null || status.data?.enabled === true;
  if (!recoveryCodes && (status.isLoading || status.isError || !status.data)) return null;

  return (
    <details className="fixed bottom-4 right-4 z-50 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-border bg-card/95 p-3 text-card-foreground shadow-xl backdrop-blur">
      <summary className="cursor-pointer text-sm font-medium">
        Защита аккаунта · {mfaEnabled ? "MFA включена" : "MFA не настроена"}
      </summary>
      <div className="mt-3 space-y-3 text-sm">
        {mfaEnabled ? (
          <>
            <p className="text-emerald-500">Второй фактор включён. При следующем входе потребуется одноразовый код или резервный код.</p>
            {recoveryCodes && <p className="text-xs text-muted-foreground">После сохранения резервных кодов обновите страницу и войдите заново: прежние административные сессии отозваны.</p>}
            <p className="text-xs text-muted-foreground">Резервные коды позволяют войти, если приложение-аутентификатор недоступно. Новая генерация заменит предыдущий набор.</p>
            <form
              onSubmit={event => {
                event.preventDefault();
                setRecoveryCodes(null);
                recovery.mutate({ password: recoveryPassword, code: recoveryTotp });
              }}
              className="space-y-2 rounded-md border border-border p-2"
            >
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Текущий пароль</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={recoveryPassword}
                  onChange={event => setRecoveryPassword(event.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Текущий TOTP-код</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={recoveryTotp}
                  onChange={event => setRecoveryTotp(event.target.value.replace(/\D/gu, "").slice(0, 6))}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-center tracking-[0.4em]"
                />
              </label>
              <button
                type="submit"
                disabled={recovery.isPending || !recoveryPassword || recoveryTotp.length !== 6}
                className="w-full rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50"
              >
                {recovery.isPending ? "Генерация…" : "Проверить и заменить коды"}
              </button>
            </form>
            {recoveryCodes && (
              <div className="space-y-2 rounded-md border border-border p-2">
                <p className="text-xs font-semibold text-destructive">Сохраните коды сейчас. Повторно они не будут показаны.</p>
                <div className="grid grid-cols-2 gap-1">
                  {recoveryCodes.map(item => <code key={item} className="rounded bg-muted p-1 text-center text-xs">{item}</code>)}
                </div>
              </div>
            )}
          </>
        ) : !setup ? (
          <>
            <p className="text-muted-foreground">Подключите приложение-аутентификатор. После подтверждения вход будет требовать пароль и TOTP-код.</p>
            <form
              onSubmit={event => {
                event.preventDefault();
                setError("");
                begin.mutate({ password: setupPassword });
              }}
              className="space-y-2"
            >
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Подтвердите текущий пароль</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={setupPassword}
                  onChange={event => setSetupPassword(event.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
              </label>
              <button
                type="submit"
                disabled={begin.isPending || !setupPassword}
                className="w-full rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground disabled:opacity-50"
              >
                {begin.isPending ? "Подготовка…" : "Подтвердить пароль и настроить MFA"}
              </button>
            </form>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">Добавьте аккаунт в приложение-аутентификатор, используя секрет или URI ниже. Секрет показывается только на этом экране.</p>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Секрет Base32</span>
              <code className="block break-all rounded bg-muted p-2 text-xs">{setup.secret}</code>
            </div>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">URI для ручного импорта</span>
              <code className="block max-h-20 overflow-auto break-all rounded bg-muted p-2 text-xs">{setup.provisioningUri}</code>
            </div>
            <form
              onSubmit={event => { event.preventDefault(); confirm.mutate({ code }); }}
              className="space-y-2"
            >
              <label className="block space-y-1">
                <span>Код из приложения</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={event => setCode(event.target.value.replace(/\D/gu, "").slice(0, 6))}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-center text-lg tracking-[0.4em]"
                />
              </label>
              <button
                type="submit"
                disabled={confirm.isPending || code.length !== 6}
                className="w-full rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground disabled:opacity-50"
              >
                {confirm.isPending ? "Проверка…" : "Подтвердить и включить"}
              </button>
            </form>
            <button
              type="button"
              onClick={() => { setSetup(null); setCode(""); setError(""); }}
              className="w-full rounded-md border border-border px-3 py-2 text-xs"
            >
              Закрыть настройку
            </button>
          </>
        )}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </details>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        defaultTheme="dark"
        // switchable
      >
        <TooltipProvider>
          <Toaster />
          <AuthGate><Router /></AuthGate>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
