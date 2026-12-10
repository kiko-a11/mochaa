"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CommonError, Loading, Logout } from "./access";
import { ApiFailure, appApi } from "./api";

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
