# PWA N64 0.2.9: 60 VI checkpoints / replay handoff

**現行配備の更新:** 利用者の追加指示で通常版を0.2.4へ復元済み。開発版は0.2.9。詳細は `PWA_ROLLBACK_0_2_4_20261214.md` を参照。本書の通常版0.2.9公開記録は復元前の履歴。

更新: 2026-12-14 JST。利用者の指定は「60fごと・直近10回分（約10秒）」。対象worktreeは `integral-emulator-pwa-n64-logs`、branchは `codex/pwa-n64-diagnostics`。0.2.5以降の既存未コミット変更を保持し、この作業ではcommit/pushしていない。

## 目的と現状

0.2.8のユーザーログでは、最初のTLB例外は0への命令fetch。入口PC/RA=0x8015b950、t9=0。実RAMの命令列は `lw t9,0x5c8(t7); or a0,s2,zero; jalr ra,t9; nop` で、候補読出先0x8026fe68の実値・書込元はまだ不明。停止の根本原因を修正したものではない。停止前の状態から、同じRuntimeで観察・再操作する手段を追加する。

実装とローカル検証は完了。利用者の次の手動試行の新しい `.n64repro` は未取得。古いJSONから過去のステートは作れない。市販ROMを自動起動していない。

## 実装

- `tools/n64/checkpoint_patch.py`: pinned coreのretro_run完了境界で実コアVIが60の倍数になったときJS通知。描画callback数や壁時計の1秒では代用しない。チェックポイントABI=1。通常プレイでは再生用before-core-frame callbackは無効。
- RetroArch task_saveの `content_deserialize_state` の直後に、実際の成功/失敗をJSへ通知するhookを追加。`importState` はこれを待ち、復元後のメインループを停止する。単なる固定時間待ちによる読込完了判定はしない。
- `n64-runtime.js`: native serialization、restore、frontend frame、ローカル再生時だけの入力callback。nativeヘッダーはこの機能では変更せず、CPU/GPR採取・描画設定・Transfer Pakの既存仕様を維持。
- `n64-checkpoints.js`: 1件だけin-flight。状態をコピーし、SAV/RTC/コントローラーパック、選択ROMのSHA、時刻、実設定、frame付き入力をまとめてWorkerへtransfer。最初のTLB例外または「記録」で固定し、異常後の状態で直前の履歴を押し流さない。TLB検知時は診断snapshotも採取。
- `n64-checkpoint-worker.js`: gzip圧縮・IDB書込み。ブラウザーごとのBlob永続化差を避けるためArrayBufferを保存する。
- `n64-checkpoint-store.js`: 専用DB `integral-n64-checkpoints-v1` schema2、runs / states / catalog。各試行10件、試行10件、全体192MiB。catalogは大きなbinaryを含めず、prune/list時に全履歴のbinaryを再読込みしない。保存障害時は採取を止め、ゲームと通常のSAV同期は続行。
- `n64-repro.js`: `INTN64R1` + uint32LE manifest長 + JSON inventory + binary連結。各ファイルSHA-256照合、全体80MiB/展開state32MiBの上限。拡張子`.n64repro`はZIPではない。ROMファイル・認証情報は含めず、ゲストRAMおよびSAV内容は含む。自動uploadなし。Gitとsource builderから除外。
- 診断UI: 既定OFF、次回起動からON。ログ記録も同時にON。試行と保持frameを選び、1つずつ書き出す。「記録」はゲームをpauseしない。EXIT/SAV処理からWorker完了を独立させる。
- `tools/replay_n64.py/.html/.mjs`: 同じPWA資材を使うloopback専用・read-onlyの検証ページ。同じROM・JS/WASM hash・全実設定を確認し、stateを復元後pause。持続入力と保存後の入力変更をcoreframe境界で反映。時計は保存したUTCから再開する。SAVの既存API同期は行わず、元データは変更しない。

入力履歴は20,000変更で有界。固定済みの末尾が連続しているかをmanifestの `run.inputTraceComplete` へ記録する。クラッシュ後など末尾が不明なら自動入力再生を拒否するが、「保存後の入力も再生」を外すことでステートのみ復元し、手動操作できる。

## ビルドと根拠

Emscripten 3.1.74、固定core4a3925d系・frontend97f2cfa系（完全IDは `tools/n64/sources.lock.json`）、GLideN64/HLE/cached_interpreter、640x480、preserveDrawingBuffer=true、CopyColorFromRDRAM=False。既存SDKを読み取り再利用し、独立investigationのソースは変更していない。

native hookを含めたcore/frontendのソースビルドを実行済み。初回はtask_save.cのEM_ASM用include不足で失敗し、Emscriptenヘッダーを明示追加して再ビルド成功。native出力:

- JS: `fa89aae938e49b6719fe8ea3b3d14616790f0e83018e97b28d292c63119ad824`
- WASM: `8e9dba8b9335edc45cd20292051fd2b0c4073e37693f6675281fd11705bb7559`
- patched native source.tar.gz: `bbf8baf690d20b6f4fee3a03c4d1e0f3167f4adb78ee192ec43f79ad5cee0c5e`

source archiveの13,438ファイル全inventoryとhashを照合。新しいABI、callback、state formatのprovenanceも配布に含める。再ビルドは `N64_EMSDK=/absolute/path/to/emsdk bash PWAClient/tools/build_n64_runtime.sh`。ヘッダー変更時は既存fingerprintでcore cleanを行う。ビルド途中で入力ヘッダーを変更しないこと。

## ローカル検証

根拠は `dist/n64-checkpoints-0.2.9/`。すべてCC0合成ROM、通常のローカルAPI/ブラウザーによる検証で、市販ROMは使用しない。

- Node126件 pass: `unit-tests-final.log`。containerのpayload round-trip/破損SHA拒否、gzip、欠落した入力末尾の検出を追加。
- 配備builder/deployer Python14件 pass: `python-tools-final.log`。初回は新資材追加後のcache未同期を正しく拒否。version同期後に全件成功。
- WebKit `input-webkit/browser.json`: 11回以上保存後、直近10件を60間隔で保持。選択した660fのbundleを実UIからDL。保存前後のframe不変、入力のpress/releaseも保存。保存後も既存の全N64ボタン/スティック/キー/Gamepad、4ポートTransfer Pak/SAV/RTC、RESET/EXIT/再読込、GB1/2slot切替を通過。
- WebKit `final-webkit/browser.json`: catalog分離後の保持・書出しと同じ受入を通過。直近10回のserialization（SAV/mempak採取を含む）は4–5ms、圧縮後payloadは約313KB/回。Macの単純な合成ROMの値であり、iPhoneや商用ROMの性能保証ではない。
- Chromium `native-chromium/browser.json`: native checkpointと従来の受入を通過（catalog分離前）。
- Chromium `freeze-chromium/browser.json`: 2回のTLB例外を起こす合成ROMで、最初のTLB=119付近の前の60fだけを保持し、300f以降も上書きされないことを確認。実際の採取VIはJSONのfirstTlbFault.vi=118。
- WebKit `final-replay-webkit/result.json`: 保存されたゲストRAMのフレーム値661を完全に復元（コールドブートの数フレームと区別）、その後812まで進行。保存後の入力2変更もcorecallbackへ再送。実際の非黒画素・draw/VI増加・割込みqueue正常を確認。再生ログと画面を保存。
- Chromium `replay-chromium/result.json`: 同様に661→808、実描画・状態復元を確認（保存後入力なしの先行bundle）。
- WebKit `final-logs-webkit/result.json`: 実Worker/IDB/再読込/JSON DL/削除と既存ログのfirst-fault固定を通過。
- C RTC試験: ninth day bit、511日桁上がり、halt/resume、latch pass。

初回のWebKitではraw state 16,793,440bytesのserialization自体は約11msで成功したが、Blobを含むIDB rowが失敗。ArrayBufferへ変更後に実際の保存・書出し・復元が成功した。失敗した試行もdistに残した。

## 制限と次の解析

- このstateはゲストstateであり、WASM native heapの全配置、allocator、GLideN64の全cache、WebGL/GPUやSafariの内部状態を保存しない。再現しなくてもheap破損やGPU/timingの可能性は排除しない。
- RTCは保存UTCから再開するが、元のpause/background時間・OS schedulingまで再現しない。入力はfrontend frameを用いたcore境界再送であり、命令単位の完全な決定的リプレイではない。
- serialization自身の同期停止、native配置の変更、worker負荷により症状を緩和/悪化させる可能性がある。採取時間・欠落・端末メモリーを新しいログで確認する。処理中なら次の60f採取をskipし、ログへ明示する。
- iPhone実機/PWAでの保存容量・メモリー・長時間負荷、および問題のポケスタ金銀の再現は未確認。既定OFFにし、利用者の次の手動試行で有効化する。
- 独立labの別debug/release WASMへのraw `.state` 読込み互換性やTransfer Pak再構成は未検証。まず本リリースと同一のJS/WASM/設定を使うローカル再生で比較する。別ビルドに持ち込めなかったこと自体をエミュレーション不具合の証拠にしない。

既存frontendの `EmulatorJSGetMemoryData` / `get_memory_data` はstack上の文字列を返してfreeする経路のため、この機能では使っていない。将来RAMの追加読取りを行う際はそのまま利用しないこと。この未使用経路を今回の停止原因と断定するものではない。

次担当はREADME0.2.9節、上記結果、既存0.2.8の診断文書を読む。ユーザーから`.n64repro`と症状・時刻を取得後、同一Runtimeで直前を復元し、コールバック候補0x8026fe68の実値・更新箇所を調べる追加計測を検討する。現時点で根本原因修正を宣言しない。

## 配備

PWAのみ0.2.8→0.2.9を公開済み。公開URL: https://kanachan.mydns.jp/integral_emulator_pwa/ 。API/Relay/Gateway/DB/C Clientの変更・再起動なし。配備前後ともAPI PID132957、Relay132959はactive、Gateway PID0はinactive（前版時点と同じ）。PID・ActiveState・NRestartsの記録が完全一致。

- snapshot: `20261214T030254Z`
- cache: `dec818a4f0c4b465`
- release manifest SHA-256: `6218826acdb78e585a76e7af9a5c45dfc7abb6b4703268b85441331bc57a502d`
- static archive SHA-256: `ee7bea60bbe58e53f3e112a08a86d73e51418f873de50a7e680cfcf314cb1445`
- source ZIP SHA-256: `fc342a347f947dbc8ce6ddb82bd71efa64bbad8b782c30107b26e1d1de88fc55`
- backup: `/home/yuska/integral-pwa/backups/20261214T030254Z`
- public source: https://kanachan.mydns.jp/integral_emulator_pwa/source/INTEGRAL_PWA_0.2.9_20261214T030254Z_SOURCE.zip

`deploy-dry-run.json` → `deploy-result.json` の順に照合・反映。公開58資材とsource ZIP/hash/native provenanceを検証済み（`public-verification.json`）。公開WebKitでは、既定OFF→ONの設定保持、11回の書込み後に10件だけ保持、再読込後の選択・containerのDLとhash/内容照合、ログとステート両DBからの削除を確認（`public-browser-verification.json`）。この公開試験のpayloadはSTORAGE-ONLY-NO-ROMで、ROM起動・認証・既存APIへの書込みは行っていない。実N64動作は前節のローカル合成ROM試験と区別する。

次の手動試行: Settingsの更新で0.2.9を確認 → N64診断ログで60fステート記録をON → N64を新規起動 → 異常時は画面の「記録」 → 該当試行/フレームの`.n64repro`をDL。記録負荷のiPhone実測と、実際の停止のステート再現は引き続き未確認。

## 利用者指定の開発用配置先

追加指示により同じ0.2.9を `/home/yuska/hp/integral-emulator_pwa_dev` に配置。URLは https://kanachan.mydns.jp/integral-emulator_pwa_dev/ 。通常版の配信ディレクトリーと配備stateを分離し、開発版のstateは `/home/yuska/integral-pwa-dev/current.json`。対象フォルダーは新規作成で、Caddyの既存 `/home/yuska/hp` file_serverで公開するため設定変更・サービス再起動なし。

配置元は直前に検証・公開した0.2.9 source ZIP。WASMとアプリ機能をそのまま使い、変更した公開資材は `index.html` の対応ソースURLと `service-worker.js` だけ。HTML/source URLを開発用pathに合わせ、実CacheStorage名を `integral-pwa-dev:integral-pwa-shell-<hash>` とする。dev側のcleanupもこの専用prefixだけを対象にする。通常版workerの既存cleanup（integral-pwa-shell-で始まるcache）にも該当せず、双方のactivate時に相手cacheを削除しない。定数CACHE自体は既存release verifierの形式を維持し、caches.openにはSCOPED_CACHEを使う。

API/Gatewayは従来の `/WAKABA/` と `/WAKABA/gb-room-relay` を利用する。同一originのIndexedDB/localStorageと実アカウントは共有し、独立したテストDBやSAV同期先は作っていない。ROMの別upload経路は追加しない。manifestのrelative id/start_url/scopeによりインストール先はdev pathになる。

根拠は `dist/n64-checkpoints-0.2.9/dev-deployment/`。`build.py` は検証済みsource ZIPを展開・path/cacheだけ調整して `build_release.build(..., public_path='/integral-emulator_pwa_dev/', root=...)` で生成する。初回配置なので previous=None。今後このフォルダーを更新する際は、開発版current.jsonをpreviousに使い、専用cache namespaceを保持し、target/state-dirを明示すること。通常版用deployのdefault値は使わない。

- snapshot: `20261214T032235Z`
- manifest SHA-256: `a9daa20dd35e947388ba31589c20c9a49648e023795b0fc945c528581ff4991c`
- archive SHA-256: `91ddf1e84dac5983cc122c800bc123c9b1c4ce416a3edc6ceabe598995c7a519`
- manifest cache ID: `8efd7c399cb0697c`
- actual browser cache: `integral-pwa-dev:integral-pwa-shell-8efd7c399cb0697c`

公開58資材・対応source ZIPのSHA-256と内部inventoryを検証成功。通常版の配備stateと全資材のhashも前後一致。source ZIP SHA-256は `d9d85fcb3d55c4fc6bd33fbaab32881f00db9cd5820415b76792defc1f1f743f`、URLは https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_0.2.9_20261214T032235Z_SOURCE.zip 。WebKitで開発版の初回activateが通常版のcache markerを消さないこと、通常版workerをactivateしても開発版cacheが残ることを双方確認。設定の再読込後の保持、直近10件のIDB保存、再現containerのDL・payload hash、両DBからの削除も成功。public試験はSTORAGE-ONLY-NO-ROM payloadで、ROM起動やAPI書込みは行わない。結果はpublic-verification.json / public-browser-verification.jsonに保存。
