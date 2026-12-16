# 開発版999.0.11: Pure Interpreterの選択

## 要求と対象

ユーザーは供給停止の推定判定を広げる修正を保留し、Pure Interpreterの選択と開発版VPS反映を依頼。基準は配備済み999.0.10。既存の未コミット999.0.9/.10を保持する。通常版PWA・API・Relay・Gateway、調査用mupen64plus-next-webglは変更しない。

## 方式の判断

固定コア4a3925d2861f17719586dffb178c1dd5339d3a68の `libretro/libretro_core_options.h` にpure_interpreterとcached_interpreterの両方があり、`libretro/libretro.c` の設定処理で前者をEMUMODE_PURE_INTERPRETERへ対応付けている。`mupen64plus-core/src/device/r4300/r4300_core.c` では当該モードをrun_pure_interpreterへ分岐する。既存WASMに両CPU実装が含まれているため、再ビルドやバイナリ複製は不要。起動前のcore optionを切り替える。

メモリ9構成とは独立したCPU選択を追加。従来のCached Interpreterが既定で、選択はlocalStorageに記憶する。起動前またはゲームメニューのN64診断ログから変更し、次回START/RESETで適用。起動中のCPUには作用させない。ステートからの再走と自動復旧では、試行開始時のCPUを維持し、選択画面の次回設定を使わない。

## 変更

- `n64-cpu.js`: 許可するCPUの定義・検証、ランタイム診断情報への起動設定付与。unknown backend拒否。
- `n64-log-ui.js` / `index.html`: CPU欄と選択記憶。ログ・ステート・ロールバック・メモリ設定の独立性は維持。
- `n64-emulator.js`: activeCPUBackendを保持しiframeのhashへ渡す。runtime metadataと再走記録にもCPUを含める。
- `n64-runtime.js`: callMain前にmupen64plus-cpucoreを設定。実効core optionが要求と一致しない場合は起動失敗とし、暗黙のfallbackを成功扱いしない。ready/snapshot/statusへCPUを記録。
- `public-assets.json` / `service-worker.js`: 新しいJSを公開・オフラインcacheへ追加。
- `tools/test_n64.py` / browser試験: `--cpu-backend` と比較試験。単体試験追加。READMEへ利用と再実行方法を記録。
- バージョン関連4ファイルを999.0.11へ同期。

CPUが一致しないcheckpointのimport拒否は既存のeffectiveCoreOptions照合を再利用。今回追加した回帰試験でimport前に拒否され、SAV未準備状態を維持することを確認。

WASM、生成済みネイティブJS、provenance/source archive、メモリ/Asyncify設定は不変。GLideN64・音声設定・ステート形式・復旧判定・checkpoint捕捉条件・操作配置も不変。通常のゲーム内割当でCPUごとの実メモリ使用量が変わることはあるが、リンク時メモリ値は同じ。

## 検証

単体試験175件とPython配布/配備21件が成功。合成ROMのみを使用し商用ROMは起動しない。

- WebKit / A / Pure: WebGL2による実ピクセル出力、core option実効値、4個のTransfer Pak、10世代checkpoint、2回の再生成とRAM復元、CPU維持、同一log/Worker/session/lease、設定再読込み保持が成功。
- Chromium / E-AS512 / Pure: 同じ試験が成功。メモリ選択とCPUが独立して働くことを確認。
- 双方で、実行中の次回CPU選択が進行中CPUを変えず、RESET時にCached→Pureへ各々切り替わることを確認。
- WebKit / A / CPU指定なし / ログ・ステートOFFでも従来のCachedが選ばれ、実描画と終了・設定保持が成功。
- 既存のIRQハンドラーを持つ合成ROMでもPure起動・描画・RESET切替が成功（資材名pure-hle-irq-webkit）。このROMは直接RDP方式であり、HLEグラフィック/音声タスク全般の互換性試験と扱わない。

最初のWebKit試験は追加ランナーがgfxTasksだけを確認したため、直接RDP描画をする合成ROMに対して誤った不合格を出した。実ログのrdpDispatch/glideRdpReturnedが進行していたため、ランナーでDList/RDP両経路の供給・完了を確認するよう修正し、全経路を再実行して成功。製品の描画や復旧条件を変更したものではない。

証拠はignored `dist/pwa-dev-999.0.11-pure-cpu-20261215/`。iPhone実機、商用ROMの停止再現と性能比較は未実施。本変更はPure実行の比較を可能にするもので、既知の停止を解決したという結果ではない。

## 開発版への反映

2026-12-15日本時間、`https://kanachan.mydns.jp/integral-emulator_pwa_dev/` を999.0.11へ更新。所有者権限で展開・検証・dry-run後に既存配備ツールを適用。sudoやサービス再起動は不要。

- snapshot `20261215T140118Z`
- 静的tar SHA-256 `5b4ac0781bf81c7fdd980401e5746919b7c55125f9346d036ee913bad9154acf`
- manifest SHA-256 `5aa71e853cf5f27def7c7cc31b9118f140dd59af29796f507cfd384c7be671d8`
- 公開cache `eaffafc53e458458`
- backup `/home/yuska/integral-pwa-dev/backups/20261215T140118Z`
- 公開87資材、source ZIP317ファイル。追加はn64-cpu.jsのみで、配備前からの変更はindex.html/manifest.json/n64-emulator.js/n64-log-ui.js/n64-runtime.js/service-worker.js。
- runtime/配布資材34件、復旧判定/CPU probe/checkpoint捕捉/配置CSSの計38件は999.0.10とhash一致。通常版0.2.4のstateと全47資材は不変。
- API/RelayのPID132957/132959、Gateway停止状態、各再起動回数0が配備前後で一致。

隔離したWebKitで更新前999.0.10をキャッシュし、配備後に実際の「最新版に更新」を押して999.0.11へ遷移。CPU Pure選択の記憶・切替・再読み込み後保持、メモリ9構成、ログ/ステート/ロールバックの独立設定、ROM/SAV/settings/screenshotsの試験データ保持、cache分離、通常版0.2.4と開発版999.0.11のオフライン表示を確認。公開API書込みとROM起動は行わない。

公開87資材、source ZIP全317ファイル、native sourceと9構成をHTTPSで取得してhash一致を確認。Source ZIPは https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.11_20261215T140118Z_SOURCE.zip 、SHA-256は `a81eb1b75034b849c078eb65a7a1c3f9309b4f2c94c3fe9b6ae48de4206c74ac`。詳細値はignored `public-verification.json` と `summary.json` を参照。
