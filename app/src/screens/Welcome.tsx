import { useApp } from "../app/context.ts";
import { Footer } from "../components/chrome.tsx";
import { markWelcomeSeen } from "../lib/welcome.ts";

// First-run notice (NFR-05, C-02..C-05). Shown once and reopenable from the saved-drafts screen.
export function Welcome() {
  const { nav } = useApp();
  // The first entry of a visit is the first run; a reopened notice was pushed on top of another screen.
  const firstRun = nav.entry.depth === 0;

  const done = () => {
    if (firstRun) {
      markWelcomeSeen();
      nav.replace({ view: "composer" });
    } else {
      nav.back();
    }
  };

  return (
    <>
      <main className="screen welcome">
        <h1 className="welcome-title">LT Share</h1>
        <p className="welcome-lead">LTを聞きながら、記録からXへの共有までを少ない操作で。</p>
        <ol className="welcome-steps">
          <li>
            <span className="step-number">1</span>
            イベントのハッシュタグを設定
          </li>
          <li>
            <span className="step-number">2</span>
            サーバーで投稿文を作成、または手入力して確認
          </li>
          <li>
            <span className="step-number">3</span>
            Xで確認して、あなたが投稿
          </li>
        </ol>
        <section className="welcome-notes" aria-label="データの扱い">
          <h2>データの扱い</h2>
          <ul>
            <li>下書きや写真・動画はこのページを開いている間だけ使えます。再読み込みやタブの終了、OSによるページの破棄で消えます。</li>
            <li>残したい写真・動画は「端末に保存」から書き出せます。Xへの投稿は自分で確定します。</li>
            <li>自動要約は初期設定でオンです。要約時に縮小画像をCloudflareへ送ります。動画は静止画のみです。無料枠が終了したら手入力で続けられます。</li>
            <li>ブラウザにはこの案内を見たことと、自動要約の設定だけを記録します。</li>
          </ul>
        </section>
      </main>
      <Footer>
        <button type="button" className="primary-button" onClick={done}>
          {firstRun ? "はじめる" : "閉じる"}
        </button>
      </Footer>
    </>
  );
}
