# PWA開発版999.0.1: WASMメモリA〜F

## 実装・再現手順

999.0.0（PWA commit b6062ca）の固定コア・GLideN64 stage2を基準に、以下の6リンク設定を追加。通常版0.2.4、c_client、API/Relay/Gatewayのソース・設定は変更しない。

| ID | INITIAL_MEMORY (MiB) | STACK_SIZE (MiB) | ALLOW_MEMORY_GROWTH |
| --- | ---: | ---: | ---: |
| A | 512 | 128 | 1 |
| B | 512 | 128 | 0 |
| C | 512 | 64 | 1 |
| D | 512 | 32 | 1 |
| E | 768 | 128 | 1 |
| F | 768 | 128 | 0 |

コア4a3925d…・frontend97f2cfa…・Emscripten3.1.74、ASYNC=1、threads=0、640×480、preserveDrawingBuffer=true、HLE/cached_interpreter、CopyColorFromRDRAM=False、ステート形式を維持。変えるのは上記3つのメモリ引数だけ。上流Makefileで固定だったALLOW_MEMORY_GROWTHをmake引数へ置換するidempotent patchを追加した。INITIAL_HEAPという上流make変数は-s INITIAL_MEMORYの値を渡す別名である。

ビルドは `N64_EMSDK=/path/to/emsdk bash PWAClient/tools/build_n64_runtime.sh`。coreを1回作り、6種類をリンクし直す。HAVE_THREADS/PROXY無効のため3項目はlink-onlyで、frontendの同じobjectを使う。makeが引数変更を追跡しないためJS/WASMの生成targetを毎回消して強制リンクする。

AのJS/WASMは999.0.0とhash完全一致させる。基準版のソースアーカイブbuildではcoreのGIT_VERSIONが外側のPWA Git HEADを参照していた。初回ビルドでde05184→b6062caという表示文字列の差を検出したため、基準版が埋め込んだsuffixを明示的に固定した（実コアの固定commitは4a3925d…のまま）。将来の再ビルドも外側のHEADへ依存しない。memory-baseline.jsonに基準のsuffixとJS/WASM hashを記録する。

`verify_memory.py` は実WASM memory sectionのmin/max、stack pointer globalとAからの差、全file hashを確認。Aの絶対stack値は基準バイナリとの一致で担保。GROWTH=1のmaxは従来2GiB、0はminと同じ。INITIAL_MEMORYはstack込みの線形メモリ初期総量であり、ブラウザー/JS/GPU/圧縮Worker等を含む全プロセスメモリではない。

## UI・記録・保存

N64起動前画面に「N64 診断ログ」ボタンを追加。ログイン・SETTINGS・ゲームメニューからも同じdialogに入れる。A〜Fの選択はlocalStorageに保存し、次回起動/RESETで新しいiframe/WASMを作って反映する。現在の実行は選択変更だけでは切り替えない。ログ・60VI直近10stateの各ON/OFFは独立して維持。

Aは従来のruntime/n64/直下、B〜Fはmemory-B〜F/配下。JS/WASMと各provenanceを用意し、完全native sourceは1つだけ共有する。root provenanceに全6種類のcatalog、各metadataにリンク引数・profile・hashを記録する。ログと.n64reproには実際に選ばれたRuntimeの情報を入れる。

B〜FはPWAインストール時に一括取得せず、選択された時に取得・cacheする。cache.put失敗時も通信で取得できた本体を返す。iframeの指定は#memory=Fのようなfragmentを使い、既存のquery除外ルールとオフライン時のframe HTML cacheを両立する。通常版と開発版のcache namespaceは別。

replay_n64も保存時のprofileを使い、JS/WASMとcore設定の一致を確認する。古い999.0.0のmetadataにprofileがない場合はAとして扱い、hash照合を省略しない。labの凍結0.2.9参照は変更しない。

## 検証結果・配備情報

検証資材はignored `dist/pwa-dev-999.0.1/`。実行完了後の識別情報・テスト・配備結果は後述へ追記する。市販ROMの自動起動やiPhone実機の代替確認は行わない。


## 完了したビルド・ローカル試験

- 全6リンク成功。実WASMから指定のmin/max/stackを検証。Aは999.0.0のJS/WASMと完全一致。
- Node129件・Python配備/メモリ21件成功。初回の配備テストでsource名変数の上書きを検出し、profile用ループ変数へ修正して全21件成功。
- A試験の初回は「現在容量も512MiBのまま」という誤ったテスト条件で失敗。initialMemoryBytes=512MiBは維持し、GROWTH=1の場合はcurrent>=initialに修正。固定メモリの等値・実WASM max確認は維持。
- A / full-A-webkit: 起動・描画・記録・60VI直近10state成功。初期536870912 bytes / この試験の起動後896532480 bytes。
- D / full-D-chromium: 起動・描画・記録・60VI直近10state成功。初期536870912 bytes / この試験の起動後795869184 bytes。
- C / profile-C-webkit: 起動・描画・記録・60VI直近10state成功。初期536870912 bytes / この試験の起動後829423616 bytes。
- E / profile-E-webkit: 起動・描画・記録・60VI直近10state成功。初期805306368 bytes / この試験の起動後906166272 bytes。
- B / B-memory-limit: 起動時OOMを確認。設定値そのまま、診断記録・明確な表示・iframe解放・サーバー実行ロック解放を確認。
- F / F-memory-limit: 起動時OOMを確認。設定値そのまま、診断記録・明確な表示・iframe解放・サーバー実行ロック解放を確認。
- A(WebKit)とD(Chromium)では14ボタン・stick・gamepad、Transfer Pak4個/RTC、EEPROM/SAV同期、cold RESET、背景復帰、GB1/2SLOT切替の既存回帰も成功。
- C(64MiB stack)の同一profileへのstate復元と、999.0.0の旧stateの新Aへの復元で、guest RAMフレーム一致・以後の実行/描画を確認。
- B/FのOOMは試験成功（エラー取扱い確認）と正常エミュレーション成功を分けて記録。指定を変えて起動させたり、別設定へ自動fallbackしたりしない。商用ROM/iPhoneでの挙動は未検証。

## 公開資材の識別情報

- snapshot 20261214T113142Z / 74 assets / version 999.0.1。
- 対応source: https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.1_20261214T113142Z_SOURCE.zip
- Source ZIP SHA-256: `c8986a38f7c0af76d1ce62fe9320c51f696b45392cb601cee7c085e09f1225aa`
- Release manifest SHA-256: `7b84bffdcca4980b7714854ad2360d6c98ed7bd257ffa181eaf05a1aa9e113ca`
- static tar SHA-256: `21779bcfd5782c8d2c553dcb6a7d5e7c43645270d6d121805e8a070b500d9a9f`
- Runtime A WASM SHA-256: `8b6ef9df4030d7252bdbedb9539914f4034fdebc99edaa9151febf1adda5fb9d`
- Runtime B WASM SHA-256: `e1a9c3a3409b1d1f047540c193a4bf41f44f0a87394c574345e4828a1ee0d5f8`
- Runtime C WASM SHA-256: `f0f35d506cad1cb562e4378213c61eeb73613890529ad4cd9c5a1f3e9ff03edb`
- Runtime D WASM SHA-256: `b46e36beeb48848f09bc93faf55cb8c8a7c270eeb36d68ccbe66c2064f8025d7`
- Runtime E WASM SHA-256: `96d14768e86262c354b6cac8fcaea013bd4d79c60c957f3d3bef95758e36be6a`
- Runtime F WASM SHA-256: `839153cde88c758fbdfac9d44748c30f428d228c8456e1a121f0e63d67a3e26a`


## VPS配備・最終確認（完了）

- `/home/yuska/hp/integral-emulator_pwa_dev` に999.0.1をowner権限で配備。ドライラン/全ファイルハッシュ/旧版状態照合を通過。旧開発版backup: `/home/yuska/integral-pwa-dev/backups/20261214T113142Z`。
- 開発版URL: https://kanachan.mydns.jp/integral-emulator_pwa_dev/ 。通常版0.2.4の47ファイルとcurrent.jsonのSHAは配備前後で完全一致。API/Relay/GatewayのPID・ActiveState・NRestartsも不変。
- HTTPSの全74資材・6種類のnative JS/WASM・各profile設定・対応source ZIP全290ファイル・完全native source inventory・GLideN64 stage2全14ファイルの整合性検証に成功。
- 専用WebKitプロファイルで配備前999.0.0を保持し、実際の「最新版に更新」を押して999.0.1へ切替成功。ROM/SAV/settings/screenshotsのテスト用マーカー、ログOFF/stateON設定を保持。
- A〜Fの6選択肢、F選択の再読み込み保持、ログ/stateの独立切替、ステートのみ10件DL・削除、Fのoptional WASMを必要時にcacheできることを確認。公開smokeではROM起動なし・API書込み0件。
- 開発版999.0.1と通常版0.2.4をofflineでも別scopeで表示。既存通常版cache保持、開発旧cache削除、新Aのcache SHAが999.0.0と一致。
- 開発版current.json SHA-256: `5b95673ee66ac89601e4633343daa168524f6c06f73c0b2a0a54c640e38fd48a`。通常版current.jsonは `5e66a9f03ba848cd3ee0c06519fe9528a0575568e8bfa0e0e9e5978264a2e4cf` のまま。
- 証拠: `public-verification.json` / `public-browser-verification.json` / `verified-tests.json` / `memory-verification.json` / `deploy-result.json`。全検証用ブラウザ・ローカル試験サーバーは終了。
