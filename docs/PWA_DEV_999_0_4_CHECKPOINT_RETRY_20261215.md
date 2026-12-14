# N64直近ステート再走 / 開発版999.0.4（最終）

## 要求・対象

999.0.2（E-AS32/E-AS128/E-AS512を含む9構成）を維持し、N64ゲームメニューに「直近ステートから再走」を追加する。ログは新しいファイルへ分割せず、同じ記録へ継続する。開発版VPSのみ対象。通常版0.2.4、API/Relay/Gateway、c_client、nativeソース・ビルド設定・WASMは変更しない。

## 実装と設計判断

- 現在の試行のCheckpointStoreをflush後、最後に保存できた1件のみ読み込む。ROM・TP ROMは現在のメモリ上のものを使い、アップロードしない。
- 旧インスタンスのsave()には頼らず、保存済みstate.gz・save0..4.sav・mempakを使う。旧iframeを終了し、新しいWASMインスタンスへ既存のimportState() APIで復元する。
- 実行中のmemoryProfile（Asyncify構成を含む）を固定し、コア設定一致を検証する。次回起動用の選択変更は再走には適用しない。RTC時計は既存のサーバー同期時計を維持する。
- 認証とSAVロックの更新確認を従来経路で行う。成功後のSAVは既存の自動同期・SYNC SAV・EXITの規則に従う。新規ゲームセッションや別ログインは作成しない。
- N64DiagnosticsとWorker、ログID・ファイル名・event seqを維持。checkpoint-retry-requested/completed/failedを追記する。ネイティブのフレーム数とリングカーソルが戻るため、VideoProgressTracker/CpuHistoryTracker等だけをリセットし、snapshot.runtimeGenerationを付ける。
- CheckpointStoreの既存スキーマを維持。entry.frameは単調増加する内部キー、metadata.frameは実フレーム、metadata.generationは再走番号。直近10件・総量192MiBの既存制限を維持する。
- 同じCheckpoint Workerを再利用して記録を再開する。入力seqは継続するが入力列とheld状態は新しい分岐で分ける。古い分岐の末尾を保証できない場合、再現データのinputTraceComplete=falseとする。既存データ（generationなし）は0として読める。
- ログON/OFFとステートON/OFFは独立したまま。設定変更は従来どおり次回起動/RESETから。ステート未保存・復元失敗を表示する。失敗してもログを終了しない。押したままの入力は復元後に解除する。

## 検証・制約

資材はignored `dist/pwa-dev-999.0.3-retry-20261215/`。自動ROM実行はCC0合成ROMのみ。iPhone実機やポケスタ金銀のフリーズ改善を確認したとは扱わない。

ブラウザ全体が応答しない場合、メニューは操作できない。ページを再読み込みした別試行へ復帰する機能は今回の対象外。ログの既存リング容量上限は維持するため、長時間の全イベントを無制限保持する機能ではない。


## 追加のSAV保護と検証経過

999.0.3を配備・公開検証した後、最終レビューで復元失敗時の経路を確認した。importStateまたは設定検証に失敗してもloadがready=trueとしていたため、app.reportのcheckpoint(false)が不完全な新WASMからSAVを取得できた。999.0.4では新WASMのロード後から復元・ログflush完了までready=falseとし、失敗時にsave()を拒否する。既存の正常SAVジャーナル・ログ・ステートを保持し、同じメニューから再試行できる。失敗注入の単体試験でsave()拒否と同一ログ・元ROM保持を検証した。

試験側でasyncなwaitForFunctionが新checkpoint保存完了の確認になっておらず、保存前にメニューを開いていたケースがあった。Node側でIDBのgenerationを明示的にpollし、実際に保存できたことをassertするように修正した。製品のcheckpoint書込み処理の不具合ではなかった。

999.0.3の全回帰試験は最初のapp.js取得でECONNRESETが1回発生し、ブラウザ操作開始前に終了した。同じ試験を単独で再実行して合格。ログは両方残している。

- Node回帰: 999.0.3は134件、999.0.4は失敗復元のSAV保護を加え135件合格。
- Pythonの配布・配備・バージョン・メモリ検証21件が999.0.3で合格。最終999.0.4も再実行。
- WebKit/E-AS128でメニューから2回の再走、ゲストRAMマーカーの完全一致、新iframe、同一ログWorker/ID、単調event seq、SAVロック維持、実行中profile維持を確認。再走後の新ステート保存とgeneration別の一覧・書き出しも確認。
- Chromium/EのログOFF・stateONでも同じ2回の再走・以後の保存・書き出しに合格。保存試行はlog0件/run1件。ログONはlog1件/run1件。
- 2回目の再走後に書き出したbundleを既存ローカルreplayで復元。ゲストRAMフレーム完全一致、以後のゲーム進行と640×480の描画を確認。
- WebKit/E-AS32の全回帰でN64入力・ゲームパッド・スクリーンショット・EEPROM・Transfer Pak4個/RTC・SAV同期・cold RESET・背景復帰・GB1/2SLOTを維持。
- 34個のruntime/配布資材は999.0.2からhash不変。WASMの再ビルド・メモリ設定・描画設定・core patch変更なし。E/E-AS全WASM SHA-256=96d14768e86262c354b6cac8fcaea013bd4d79c60c957f3d3bef95758e36be6a。


## 最終配備・公開確認（完了）

- 開発版999.0.4を `/home/yuska/hp/integral-emulator_pwa_dev` に配備。backup: `/home/yuska/integral-pwa-dev/backups/20261214T152518Z`。最終証拠は `dist/pwa-dev-999.0.4-retry-guard-20261215/summary.json` とその配下。
- Node 135件 / Python21件、最終版WebKit/E-AS128の2回再走・同一log1件/run1件を確認。135件には復元失敗時のSAV取得拒否を含む。
- 公開83資材・ソースZIP全302ファイル・nativeソース・GLideN64 stage2パッチ・9つの比較構成のhashを検証。通常版0.2.4の47資材/current.jsonとAPI/Relay/GatewayのPID・状態・再起動回数は完全不変。
- 専用WebKitで実際の「最新版に更新」を押して999.0.3→999.0.4へ切替。端末内4ストア・設定と通常版cacheを保持。state-only書き出し・任意構成のon-demand cache、offlineの開発999.0.4/通常0.2.4を確認。公開検証はROM起動なし/API書込み0件。ブラウザ・ローカル試験サーバーは終了。
- Source ZIP: https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.4_20261214T152518Z_SOURCE.zip
- Source SHA-256: `165353eebf305ee4c282aaf4ba2bdfe2a5f093f794e238d0b883bbe83bc4aeee`
- Release manifest SHA-256: `e1956de2ea1c08b831c8536b9bf0bd6439039654de3f66678fefc6bc71f36cb0`
- Static tar SHA-256: `2bdbf2c983e9d9774b0c6bfcda4c7556b41105be8ac2faee1a5ffbc8016941f8`
- 開発版current.json SHA-256: `24daadb0e4930436f91f0b0300295def40ce23adfbc14e11231ecb77ae3a3a53`。cache: `d518d583813415ea`。
- 再開時は最新開発版999.0.4を基準とする。既存999.0.2のAsyncify比較作業を保持したまま変更。その後のユーザー依頼に従い、Asyncify比較とステート再走の変更・検証記録をまとめてcommit/pushする。検証資材dist/はGit対象外を維持する。
