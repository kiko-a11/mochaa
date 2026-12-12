"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { validChatMessage, type BudgetState, type HistoryEntry } from "../shared/api-contract";
import { CommonError, invalidatingSession, Loading, Logout } from "./access";
import { ApiFailure, appApi } from "./api";
import { memoryResetKey, readMemory, saveMemory } from "./memory";
import { PlayRoom } from "./play-room";

const refusal = "そのおはなしには おへんじできないもちゃー。";
const conversationFailure = "おへんじできなかったもちゃー。";
const unknownFailure = "いまはあそべないもちゃー。ごめんね！";
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });

type Turn = Pick<HistoryEntry, "requestId" | "userMessage" | "assistantReply"> & {
  status: "success" | "failed" | "refused";
};

type Pending = { controller: AbortController; message: string };

function subscribeLandscape(listener: () => void) {
  const media = matchMedia("(orientation: landscape)");
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function nextBudgetDate(yearMonth: string) {
  if (!monthPattern.test(yearMonth)) return null;
  const [year, month] = yearMonth.split("-").map(Number);
  return month === 12 ? `${year + 1}年1月1日` : `${year}年${month + 1}月1日`;
}

export function Room() {
  const router = useRouter();
  const [screen, setScreen] = useState<"loading" | "ready" | "error">("loading");
  const [history, setHistory] = useState<Turn[]>([]);
  const [budget, setBudget] = useState<BudgetState>();
  const [budgetCheckFailed, setBudgetCheckFailed] = useState(false);
  const [checkingBudget, setCheckingBudget] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [softwareKeyboard, setSoftwareKeyboard] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [afterReply, setAfterReply] = useState(false);
  const [problem, setProblem] = useState("");
  const [correction, setCorrection] = useState<string>();
  const [generation, setGeneration] = useState(0);
  const [poseCommand, setPoseCommand] = useState(0);
  const [populationCommand, setPopulationCommand] = useState<{ delta: 1 | -1 }>();
  const life = useRef<AbortController | null>(null);
  const pending = useRef<Pending | null>(null);
  const waitTimer = useRef<number | undefined>(undefined);
  const composition = useRef(false);
  const timeline = useRef<HTMLDivElement | null>(null);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const landscape = useSyncExternalStore(subscribeLandscape,
    () => matchMedia("(orientation: landscape)").matches, () => false);

  const finishWaiting = useCallback(() => {
    setWaiting(false);
    setAfterReply(true);
    window.clearTimeout(waitTimer.current);
    waitTimer.current = window.setTimeout(() => setAfterReply(false), 1400);
  }, []);

  useEffect(() => {
    const operation = new AbortController();
    life.current = operation;
    function resetFromParent(event: StorageEvent) {
      if (event.key === memoryResetKey) {
        operation.abort();
        pending.current?.controller.abort();
        location.reload();
      }
    }
    window.addEventListener("storage", resetFromParent, { signal: operation.signal });
    const initial = Promise.resolve().then(() => {
      readMemory(localStorage);
      return Promise.allSettled([appApi.history(operation.signal), appApi.budget(operation.signal)]);
    }).then(([restored, state]) => {
      if (operation.signal.aborted) return;
      const errors = [restored, state].flatMap((result) => result.status === "rejected" ? [result.reason] : []);
      if (errors.some((error) => error instanceof ApiFailure && error.status === 401)) router.replace("/login");
      else if (errors.some((error) => error instanceof ApiFailure && error.status === 403)) router.replace("/");
      else if (restored.status === "fulfilled" && state.status === "fulfilled") {
        setHistory(restored.value);
        setBudget(state.value);
        setScreen("ready");
      } else setScreen("error");
    });
    void initial.catch(() => {
      if (!operation.signal.aborted) setScreen("error");
    });

    let budgetCheck: AbortController | undefined;
    function disconnect() {
      budgetCheck?.abort();
      setOnline(false);
      setCheckingBudget(false);
      const active = pending.current;
      if (!active) return;
      pending.current = null;
      active.controller.abort();
      setHistory((current) => [...current, {
        requestId: crypto.randomUUID(), status: "failed", userMessage: active.message, assistantReply: null,
      }]);
      finishWaiting();
    }
    function reconnect() {
      setOnline(true);
      setCheckingBudget(true);
      budgetCheck?.abort();
      const check = new AbortController();
      budgetCheck = check;
      void appApi.budget(check.signal).then((state) => {
        if (check.signal.aborted || operation.signal.aborted) return;
        setBudget(state);
        setBudgetCheckFailed(false);
      }).catch((error: unknown) => {
        if (check.signal.aborted || operation.signal.aborted) return;
        if (error instanceof ApiFailure && error.status === 401) router.replace("/login");
        else if (error instanceof ApiFailure && error.status === 403) router.replace("/");
        else setBudgetCheckFailed(true);
      }).finally(() => {
        if (!check.signal.aborted && !operation.signal.aborted) setCheckingBudget(false);
      });
    }
    function invalidate() {
      operation.abort();
      budgetCheck?.abort();
      pending.current?.controller.abort();
      pending.current = null;
    }
    addEventListener("offline", disconnect);
    addEventListener("online", reconnect);
    addEventListener(invalidatingSession, invalidate);
    return () => {
      operation.abort();
      budgetCheck?.abort();
      pending.current?.controller.abort();
      pending.current = null;
      window.clearTimeout(waitTimer.current);
      removeEventListener("offline", disconnect);
      removeEventListener("online", reconnect);
      removeEventListener(invalidatingSession, invalidate);
    };
  }, [finishWaiting, router]);

  useEffect(() => {
    const viewport = window.visualViewport;
    function update() {
      setSoftwareKeyboard(Boolean(viewport && window.innerHeight - viewport.height > 120));
    }
    viewport?.addEventListener("resize", update);
    return () => viewport?.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [history, waiting]);

  const unavailable = budgetCheckFailed || budget?.temporarilyUnavailable;
  const sendable = screen === "ready" && !landscape && online && budget && !budget.stopped
    && !unavailable && !checkingBudget && !waiting && validChatMessage(draft);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sendable || pending.current || composition.current) return;
    const message = draft;
    const command = message.trim();
    const delta = command === "ふえて" || command === "増えて" ? 1
      : command === "へって" || command === "減って" ? -1 : undefined;
    const pose = ["ポーズ", "ぽーず", "ポーズして", "ぽーずして"].includes(command);
    if (pose || delta !== undefined) {
      if (pose) setPoseCommand((value) => value + 1);
      else if (delta !== undefined) setPopulationCommand({ delta });
      setGeneration((value) => value + 1);
      setDraft("");
      setCorrection(undefined);
      setProblem("");
      return;
    }
    let storage: Storage;
    let memory: ReturnType<typeof readMemory>;
    try {
      storage = localStorage;
      memory = readMemory(storage);
    } catch {
      setProblem(unknownFailure);
      return;
    }
    const active = { message, controller: new AbortController() };
    const scope = life.current;
    pending.current = active;
    const current = () => scope === life.current && !scope?.signal.aborted && pending.current === active;
    const repairMemory = (requestId: string, updates: Parameters<typeof saveMemory>[2], repair?: Parameters<typeof saveMemory>[3]) => {
      const result = saveMemory(storage, memory, updates, repair);
      if (result !== "saved") void appApi.logMemoryFailure(requestId, result);
    };
    setGeneration((value) => value + 1);
    setWaiting(true);
    setDraft("");
    setCorrection(undefined);
    setProblem("");
    const context = history.flatMap((turn) =>
      turn.status === "success" && turn.assistantReply !== null ? [{
        userMessage: turn.userMessage, assistantReply: turn.assistantReply,
      }] : []).slice(-5);
    try {
      const reply = await appApi.chat({ message, history: context, memories: memory.value }, active.controller.signal);
      if (!current()) return;
      setBudget(reply.budget);
      setHistory((turns) => [...turns, {
        requestId: reply.requestId, userMessage: message, assistantReply: reply.reply, status: "success",
      }]);
      repairMemory(reply.requestId, reply.memoryUpdates, reply.memoryRepair);
    } catch (error: unknown) {
      if (!current()) return;
      if (error instanceof ApiFailure) {
        const { status, details } = error;
        if (status === 401 || status === 403) {
          dispatchEvent(new Event(invalidatingSession));
          router.replace(status === 401 ? "/login" : "/");
          return;
        }
        if (details.budget) setBudget(details.budget);
        if (status === 400) {
          setProblem("ことばを かくにんして、もういちど おしてね。");
          setCorrection(message);
          setDraft((next) => next || message);
        } else if (status === 422) {
          setHistory((turns) => [...turns, {
            requestId: details.requestId ?? crypto.randomUUID(), status: "refused", userMessage: "",
            assistantReply: details.reply || refusal,
          }]);
          if (details.requestId && details.memoryRepair) repairMemory(details.requestId, [], details.memoryRepair);
        } else if (status === 429) {
          if (!details.budget) setBudgetCheckFailed(true);
        } else if (status === 503) {
          setBudgetCheckFailed(true);
        } else {
          if (status !== 409 && details.code !== "LEASE_EXPIRED") setHistory((turns) => [...turns, {
            requestId: details.requestId ?? crypto.randomUUID(), status: "failed",
            userMessage: message, assistantReply: null,
          }]);
          if (status !== 504) setProblem(unknownFailure);
        }
      } else {
        setHistory((turns) => [...turns, {
          requestId: crypto.randomUUID(), status: "failed", userMessage: message, assistantReply: null,
        }]);
      }
    } finally {
      if (current()) {
        pending.current = null;
        finishWaiting();
      }
    }
  }

  if (screen === "error") return <CommonError />;
  if (screen === "loading") return <Loading />;
  const visibleHistory = history.length > 0 || waiting;

  return (
    <main className="room-screen">
      <header className="room-header"><h1>もちゃーのお部屋</h1><Logout /></header>
      <PlayRoom autonomous={!waiting && !afterReply && !focused} landscape={landscape}
        compact={softwareKeyboard} cancelTouch={generation} populationCommand={populationCommand} poseCommand={poseCommand} />
      <div className="room-chat" hidden={landscape}>
        <div className="timeline" role="log" aria-label="会話履歴" ref={timeline}>
          {!visibleHistory && <p className="empty-chat">もちゃーに はなしかけてね。</p>}
          {history.map((turn) => (
            <div className="turn" key={turn.requestId}>
              {turn.status !== "refused" && <div className="chat-bubble from-child"><b>きみちゃん</b>{turn.userMessage}</div>}
              <div className="chat-bubble from-mochaa"><b>もちゃー</b>{turn.assistantReply ?? conversationFailure}</div>
            </div>
          ))}
          {waiting && <p className="waiting" role="status">もちゃーが おへんじを かんがえてるよ…</p>}
        </div>
        <div className="composer">
          {problem && <p className="notice" role="alert">{problem}</p>}
          {budget?.stopped ? <p className="notice" role="status">
            {nextBudgetDate(budget.yearMonth)
              ? `${nextBudgetDate(budget.yearMonth)}から また おはなしできるよ。` : "いまは おはなしできないよ。"}
          </p> : <>
            {(!online || unavailable || checkingBudget) && <p className="notice" role="status">
              {!online ? "つうしんが きれたよ。もちゃーを なでて あそべるよ。"
                : checkingBudget ? "おはなしできるか かくにん中…" : <>おはなしを おやすみ中だよ。 <button type="button" className="quiet-button" onClick={() => location.reload()}>ページを再読み込み</button></>}
            </p>}
            <form onSubmit={submit}>
              <label className="sr-only" htmlFor="message">メッセージ</label>
              <textarea id="message" placeholder="もちゃーに はなす" ref={textarea} rows={2}
                disabled={!online || landscape} value={draft} onChange={(event) => setDraft(event.target.value)}
                onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
                onCompositionStart={() => { composition.current = true; }}
                onCompositionEnd={() => { composition.current = false; }} />
              <div className="composer-actions">
                {correction && correction !== draft && <button type="button" className="quiet-button"
                  onClick={() => {
                    if (draft && !window.confirm("いまのメッセージのかわりに、まえのメッセージをなおす？")) return;
                    setDraft(correction);
                    textarea.current?.focus();
                  }}>まえのメッセージをなおす</button>}
                <span aria-label="文字数">{Array.from(graphemes.segment(draft)).length} / 200</span>
                <button type="submit" className="action" disabled={!sendable}>送信</button>
              </div>
            </form>
          </>}
        </div>
      </div>
    </main>
  );
}
