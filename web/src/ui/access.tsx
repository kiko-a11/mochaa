"use client";

import { signIn, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { Role } from "../shared/api-contract";
import { ApiFailure, appApi } from "./api";
import { CreatureFace } from "./play-room";

export function roleHome(role: Role | null) {
  if (role === "child") return "/room";
  if (role === "parent") return "/parent/history";
  return "/login";
}

export function CommonError() {
  return <main className="center-screen"><section className="surface center-card">
    <p role="alert">いまはあそべないもちゃー。ごめんね！</p>
    <button type="button" className="action" onClick={() => location.reload()}>ページを再読み込み</button>
  </section></main>;
}

export function Loading() {
  return <main className="center-screen" role="status">よみこみ中…</main>;
}

export const invalidatingSession = "mochaa:invalidating-session";
const recheckSession = "mochaa:recheck-session";

export function Access({ page, children }: { page: "home" | "login" | Role; children?: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "ready" | "error" | "redirect">("loading");

  useEffect(() => {
    let current: AbortController | undefined;
    let expiry: number | undefined;
    let expiresAt: number | undefined;
    let blocked = false;
    function invalidate() {
      blocked = true;
      current?.abort();
      window.clearTimeout(expiry);
      setState("loading");
    }
    function onExpiry() {
      const remaining = (expiresAt ?? 0) - Date.now();
      if (remaining > 0) {
        expiry = window.setTimeout(onExpiry, Math.min(remaining, 2_147_483_647));
        return;
      }
      dispatchEvent(new Event(invalidatingSession));
      router.replace("/login");
    }
    function check() {
      if (blocked) return;
      if (!navigator.onLine && expiresAt && expiresAt > Date.now()) return;
      current?.abort();
      const operation = new AbortController();
      current = operation;
      appApi.session(operation.signal).catch((error: unknown) => {
        if (error instanceof ApiFailure && error.status === 401) return null;
        throw error;
      }).then((session) => {
        if (operation.signal.aborted) return;
        const role = session?.role ?? null;
        if (page === "login" && role === null) setState("ready");
        else if (page === role && session) {
          expiresAt = session.expiresAt;
          window.clearTimeout(expiry);
          setState("ready");
          onExpiry();
        } else {
          if (expiresAt) dispatchEvent(new Event(invalidatingSession));
          else setState("redirect");
          router.replace(roleHome(role));
        }
      }).catch(() => {
        if (!operation.signal.aborted) setState("error");
      });
    }
    function resume() {
      if (document.hidden) return;
      if (!blocked && expiresAt && expiresAt <= Date.now()) onExpiry();
      else check();
    }
    function recheck() {
      blocked = false;
      check();
    }
    check();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener(invalidatingSession, invalidate);
    window.addEventListener(recheckSession, recheck);
    return () => {
      current?.abort();
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener(invalidatingSession, invalidate);
      window.removeEventListener(recheckSession, recheck);
    };
  }, [page, router]);

  if (state === "error") return <CommonError />;
  if (state !== "ready") return <Loading />;
  return children;
}

export function Logout() {
  const router = useRouter();
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState(false);
  return <div>
    <button type="button" className="quiet-button" disabled={busy} onClick={async () => {
      setBusy(true);
      setProblem(false);
      dispatchEvent(new Event(invalidatingSession));
      try {
        await signOut({ redirect: false });
        router.replace("/login");
      } catch {
        setProblem(true);
        setBusy(false);
        dispatchEvent(new Event(recheckSession));
      }
    }}>ログアウト</button>
    {problem && <p role="alert">ログアウトできませんでした。</p>}
  </div>;
}

export function Login() {
  const router = useRouter();
  const [role, setRole] = useState<Role>();
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!role || !password || pending) return;
    setProblem("");
    setPending(true);
    try {
      const result = await signIn("credentials", { redirect: false, role, password });
      if (!result?.ok || result.error) {
        setProblem("ログインできませんでした。パスワードをかくにんしてね。");
        return;
      }
      const confirmedRole = await appApi.session();
      if (confirmedRole) router.replace(roleHome(confirmedRole.role));
      else setProblem("ログインをかくにんできませんでした。");
    } catch {
      setProblem("つうしんできませんでした。もういちど おしてね。");
    } finally {
      setPassword("");
      setPending(false);
    }
  }

  return (
    <main className="center-screen">
      <section className="surface center-card">
        <span className="login-creature"><CreatureFace /></span>
        <h1>もちゃー</h1>
        <form className="login-form" onSubmit={submit}>
          <fieldset disabled={pending}>
            <legend>どちらで はじめる？</legend>
            <div className="role-options">
              <label><input type="radio" name="role" value="child" checked={role === "child"} onChange={() => setRole("child")} /> 子ども</label>
              <label><input type="radio" name="role" value="parent" checked={role === "parent"} onChange={() => setRole("parent")} /> 保護者</label>
            </div>
          </fieldset>
          <label className="password-label">パスワード
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required disabled={pending} />
          </label>
          {problem && <p role="alert">{problem}</p>}
          <button type="submit" className="action" disabled={!role || !password || pending}>
            {pending ? "かくにん中…" : "ログイン"}
          </button>
        </form>
      </section>
    </main>
  );
}
