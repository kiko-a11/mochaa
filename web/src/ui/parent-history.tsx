"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CommonError, Loading, Logout } from "./access";
import { ApiFailure, appApi } from "./api";
import { clearMemory } from "./memory";

const dayFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false,
});
const reasonNames: Record<string, string> = {
  phone: "電話番号",
  email: "メールアドレス",
  url: "リンク",
  danger: "危険な内容",
  inappropriate: "年齢に適さない内容",
  solicitation: "個人情報の聞き出し",
  model_refused: "モデルによる拒否",
};

export function ParentHistory() {
  const router = useRouter();
  const [groups, setGroups] = useState<Awaited<ReturnType<typeof appApi.parentHistory>>>();
  const [failed, setFailed] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState("");

  async function clearAll() {
    if (clearing || !window.confirm("すべての会話履歴と、このブラウザーの長期記憶を削除します。元に戻せません。削除しますか？")) return;
    setClearing(true);
    setNotice("");
    try {
      await appApi.clearHistory();
      setGroups([]);
      try {
        clearMemory(localStorage);
        setNotice("会話履歴と、このブラウザーの長期記憶を削除しました。");
      } catch {
        setNotice("会話履歴は削除しました。このブラウザーの長期記憶は削除を確認できませんでした。");
      }
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) router.replace("/login");
      else if (error instanceof ApiFailure && error.status === 403) router.replace("/");
      else if (error instanceof ApiFailure && error.status === 409) {
        setNotice("会話の処理中です。返答が終わってから削除してください。");
      } else {
        setNotice("削除を確認できませんでした。再読み込みして履歴を確認してください。");
      }
    } finally {
      setClearing(false);
    }
  }

  useEffect(() => {
    const operation = new AbortController();
    void appApi.parentHistory(operation.signal).then((result) => {
      if (!operation.signal.aborted) setGroups(result);
    }).catch((error: unknown) => {
      if (operation.signal.aborted) return;
      if (error instanceof ApiFailure && error.status === 401) router.replace("/login");
      else if (error instanceof ApiFailure && error.status === 403) router.replace("/");
      else setFailed(true);
    });
    return () => operation.abort();
  }, [router]);

  if (failed) return <CommonError />;
  if (!groups) return <Loading />;
  return (
    <main className="parent-screen">
      <header className="room-header"><h1>会話履歴</h1><Logout /></header>
      <section className="surface history-day" aria-label="データの削除">
        <button type="button" className="clear-history-button" disabled={clearing} onClick={() => void clearAll()}>
          {clearing ? "削除中…" : "会話履歴と長期記憶を削除"}
        </button>
        <p>すべての端末の共有履歴と、このブラウザーの長期記憶を削除します。ほかの端末では、お部屋を開き直してください。</p>
        {notice && <p role="status">{notice}</p>}
      </section>
      {groups.length === 0 && <p className="surface history-day">会話履歴はまだありません。</p>}
      {groups.map(({ date, entries }) => (
        <section key={date} className="surface history-day">
          <h2>{dayFormat.format(new Date(`${date}T00:00:00+09:00`))}</h2>
          <ol>
            {entries.map((entry) => (
              <li key={entry.requestId}>
                <time dateTime={entry.createdAt}>{timeFormat.format(new Date(entry.createdAt))}</time>
                <div>
                  {entry.status === "safety_rejected" && <strong className="refusal-label">安全上の理由で拒否されました</strong>}
                  {entry.rejectionReason && <p>理由　{reasonNames[entry.rejectionReason] ?? entry.rejectionReason}</p>}
                  {entry.userMessage !== null && <p><b>きみちゃん</b> {entry.userMessage}</p>}
                  {entry.assistantReply !== null && <p><b>もちゃー</b> {entry.assistantReply}</p>}
                  {entry.status === "failed" && <p>返答なし</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </main>
  );
}
