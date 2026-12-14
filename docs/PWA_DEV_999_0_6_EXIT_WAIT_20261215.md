# N64終了待機 / 開発版999.0.6

## 対象・基準

ユーザー要求は、終了処理の完了まで次のSTARTを待たせる修正とVPS開発版への反映。ROMを起動する動作検証はユーザーが行う。
配備済み999.0.5（snapshot20261214T164359Z）を基準にし、同作業ツリーの自動復旧・SAV保留の変更を維持する。基準app/n64-emulator/n64-runtimeを配備ソースZIPとhash照合済み。基準ファイルのコピー・差分はignored `dist/pwa-dev-999.0.6-exit-wait-20261215/`。

## 実装

- N64Emulator.close()を終了完了Promiseとして公開。同時のclose()は同じPromiseを返す。
- AudioContextの終了、ログWorkerのfinish/terminate、ステートWorkerのflush/terminateを待つ。旧音声コンテキストの状態変更コールバックを外し、gainを切断する。
- 終了中はSTARTを無効化。trusted gestureでのprepareAudio()にもガードを置き、新しい音声コンテキストを作らない。START処理の入口でwaitForClose()を待ち、終了前に新しいサーバーロックを取らない。
- EXITは従来どおりSAV同期（SAV保留時は破棄確認）・サーバーロック解放・ジャーナル削除を先に行う。その後close()完了を待ち、N64起動画面に戻る。終了処理エラー時は次の起動を止め、手動のページ再読み込みを案内する。
- N64 Runtimeの置換時も、終了させたWorkerの後処理を待つ。continuationではログ・ステートWorkerを終了せず同一記録を維持する。runtimeTokenによる古い応答の棄却を維持。
- iframe破棄前にRuntimeのWASM/ROM/Transfer Pak/音声参照、Moduleの親向けcallback、EJS factory、音声proxy、WebGL参照を外す。閉じたcanvasを0×0とし、iframeをabout:blankへ遷移・除去する。ゲーム中の描画設定は変えない。
- teardown後にイベントループへ1回制御を戻す。これはGCの機会を作る処理であり、固定時間待機で回収完了を判定するものではない。ブラウザの物理メモリ回収時刻や、元の症状の改善を保証しない。
- WASM/ネイティブソース/初期メモリ/Asyncify容量/描画設定/自動復旧の方針は維持。34個のruntime/資材のhashは999.0.5と一致。

## 自動確認範囲

ユーザーが検証を行う指定に従い、ブラウザ・ROMは起動しない。
app.js/n64-emulator.js/n64-runtime.jsの構文、version/cache整合性と差分を確認。
実WASMを使わない単体確認2件で、ログ・ステート・音声が全て完了するまでclose()が未完了であること、終了中の音声準備の拒否、参照の解除、終了エラー時の次のSTARTの拒否を確認。
配布ビルド・VPSステージング・配備後HTTPSの資材/source ZIPのSHA-256を照合する。

## 手動確認

「最新版に更新」で999.0.6を確認し、同じ構成・ROMでSTART→EXIT→STARTを繰り返す。
EXIT中は終了処理中の表示となり、完了後にN64起動画面へ戻ってSTARTが有効になることを確認する。
メインメニューへの意図しない遷移や、サーバー上の実行中扱いが残るかを確認する。改善しなければ、①のみで解消したとは扱わず追加調査を行う。


## 配備結果（完了）

- 999.0.6 / snapshot20261214T200151Zを開発版 `/home/yuska/hp/integral-emulator_pwa_dev` へ配備。backup: `/home/yuska/integral-pwa-dev/backups/20261214T200151Z`。
- 基準999.0.5の配信ファイルとの比較で、公開変更はapp.js/index.html/manifest.json/n64-emulator.js/n64-runtime.js/service-worker.jsの6件。自動復旧の追加資材とWASMは不変。
- 公開HTTPSで84資材、source ZIP全306ファイル、完全native sourceと9構成のhashを確認。通常版0.2.4の47資材/current.json、API/Relay/GatewayのPID・状態・再起動回数は不変。
- Source ZIP: https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.6_20261214T200151Z_SOURCE.zip
- Source SHA-256: `e8e0dba4c8bbe20fd5913aabf7b7a619e8452d5a7ce4b1abbb0cd46020b52cf1`
- Manifest SHA-256: `b776c05cbe6ee3de47d170ae9b6d431d21d1d801fe95319e9fafdb81b3319948`
- Static tar SHA-256: `b2409caaed09a1f522b3c4d2fc1958111f2952ce7c7144c1605fa6ac6d150281`
- Dev current.json SHA-256: `b093843a64dd922514192beca715b90fafe2e6e713c5355f14f82d11eef67fa2`。公開cache: `bcdfef3e646b585c`。
- 証拠: `dist/pwa-dev-999.0.6-exit-wait-20261215/summary.json` / `exit-unit-tests.log` / `public-verification.json` / `deploy-result.json`。ブラウザ・ROMは起動していない。更新ボタンの実操作・実機のSTART→EXIT→START・メモリ圧迫の改善確認はユーザー側で行う。
- コミット/pushは今回の依頼範囲外。先行999.0.5の作業ツリー変更を維持して999.0.6を追加した。
