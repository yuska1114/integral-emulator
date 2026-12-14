# 構成EのAsyncify容量比較 / 開発版999.0.2

## 基準と変更範囲

ユーザー指定: Eは8192 bytesのまま維持し、E-AS32=32768 / E-AS128=131072 / E-AS512=524288 bytesを追加。開発版VPSへの配備も明示承認済み。

基準Eは999.0.1、WASM SHA-256=96d14768e86262c354b6cac8fcaea013bd4d79c60c957f3d3bef95758e36be6a、JS SHA-256=fa89aae938e49b6719fe8ea3b3d14616790f0e83018e97b28d292c63119ad824。

`dist/pwa-n64-build/logs/frontend-E.log` の最終LD行で `-s ASYNCIFY_STACK_SIZE=8192` を確認。生成JSにも`StackSize:8192`があり、`allocateData()`は`Asyncify.StackSize`を用いる。記録はignored `dist/pwa-dev-999.0.2-asyncify/baseline-asyncify.json`。

libcoのfiber用Asyncify領域はソース内の別マクロで131072 bytes固定。今回変更しない。通常のCスタック128MiB、Emscriptenの既定Asyncify容量8KiB、libcoのfiber用128KiBを区別する。

ネイティブソース・固定コア4a3925d…・frontend97f2cfa…・Emscripten3.1.74・全パッチ・既存236 object/archiveをそのまま使う。`build_asyncify_variants.py`はemmake make -nでEの最終リンク引数を読み出し、出力先とASYNCIFY_STACK_SIZEの値だけを差し替える。専用em-cacheを使用し、原本のsource/既存成果物hashを事後照合する。コード再コンパイル、最適化変更、Asyncify pass変更、ログ計測追加を行わない。

INITIAL_MEMORY=805306368、STACK_SIZE=134217728、ALLOW_MEMORY_GROWTH=1、ASYNCIFY=1、-O3、640×480、preserveDrawingBuffer=true、HLE/cached_interpreter、CopyColorFromRDRAM=False、シェーダー関連設定をEから変更しない。

## UI・記録・キャンセル作業の保管

N64起動前、ログイン、SETTINGS、ゲームメニューの「N64 診断ログ」にE-AS32/E-AS128/E-AS512を追加。既存A〜Fも維持。選択をlocalStorageに保存し、次回起動/RESETで新しいiframeを作る。ログ/state ON/OFFは独立のまま。

profileとbuild metadataへAsyncify容量を記録。JS/WASMのhash一致を伴う既存replayも維持する。追加ファイルはon-demand cacheとし、通常版のcacheと分離。

キャンセルされたシェーダー強制OFF作業は `dist/cancelled-shader-storage-20261214/` にtracked binary patch・元ファイル・manifest・G成果物を保管した上で、該当変更だけをHEAD faeef80へ戻した。Gのソース/設定/配信資材をAsyncify実験に混ぜない。通常版/VPSへキャンセル版を配備していない。

## 検証・配備記録

資材は `dist/pwa-dev-999.0.2-asyncify/`。結果と識別情報は実行後に追記する。自動試験はCC0合成ROMのみで、商用ROMの停止改善を確認したとは扱わない。


## ビルド・検証結果（完了）

- 13438 native sourceファイル、257個の既存成果物/入力のhash不変を確認。ソース再コンパイルなし。
- 全3構成のWASM SHAは既存Eと完全一致（96d14768…e36be6a）。生成JSを比較すると変更はAsyncify.StackSizeの数値だけ。各command.jsonで最終リンクの指定値を確認。
- WASMが同一のため、先のf9f204de解析で作った対象E用の関数番号マップはWASMフレームにそのまま対応する。JSのhash/columnは各構成のものを使う。
- Node回帰130件、Python配備/メモリ回帰21件が成功。
- E-AS32(WebKit)とE-AS512(Chromium)はCC0合成ROMで実描画進行、全ボタン/stick/gamepad、Transfer Pak4個・RTC、EEPROM/SAV同期、60VI直近10state、cold RESET、背景復帰、GB1/2SLOT切替の既存回帰を通過。
- E-AS128(WebKit)は起動・実描画、実メモリ、ログ/state保存・DL、設定保持を確認。同じAS128でstateを復元し、ゲストRAMのフレーム一致・以後の進行と描画を確認。
- 商用ROMの例外再現/改善・iPhone実機試験は行っていない。native libco fiber用128KiBは変更していない。


## 公開資材の識別情報

- snapshot 20261214T131501Z / version 999.0.2 / 83 assets / 301 source files。
- Source ZIP: https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.2_20261214T131501Z_SOURCE.zip
- Source ZIP SHA-256: `e5ed7ef1613ceba1b6b569695182f19e3cb918c7d937cab92afefdf4999b460f`
- Release manifest SHA-256: `dd0cfda97385554ea15d751d3410858345b4614cb3f9cca0b862687e2480b1c2`
- static tar SHA-256: `637ca2ceaaa7632edc9e94a6b2e601c5b8a7208a908d8b55f8007e0ae1d5648e`
- E-AS32 JS SHA-256: `f890571bc0542bc97ddb50c09353497223c89fc848c232aa019eab2ea78542e9` / Asyncify 32768 bytes。
- E-AS128 JS SHA-256: `2e678a8e65c9a842d28875f5a6c1de1ef8ab112ad2650e2dec28b86a12de6fc1` / Asyncify 131072 bytes。
- E-AS512 JS SHA-256: `56136a969e895ab4833b5e80e63680803a4d3c1c49cfcf2cb4c15ad52f3a384d` / Asyncify 524288 bytes。


## 配備・最終確認（完了）

- 開発版 `/home/yuska/hp/integral-emulator_pwa_dev` に999.0.2を配備。旧開発版backup: `/home/yuska/integral-pwa-dev/backups/20261214T131501Z`。通常版0.2.4の47資材・current.jsonのhashは完全不変。
- HTTPSで83資材・source ZIP全301ファイル・完全native source・GLideN64 stage2の整合性を検証。3種類のJS StackSizeとWASM=Eのhash一致も公開資材で確認。
- 専用WebKitプロファイルで配備前999.0.1を保持し、実際の「最新版に更新」を押して999.0.2へ切替成功。9選択肢とE-AS512の再読み込み保持、ログ/state独立切替、state-only10件DL・削除、追加WASMのon-demand cacheを確認。
- オフラインで開発999.0.2／通常0.2.4を別scopeから表示。通常版cacheと4ストアのマーカー保持を確認。公開smokeでのROM起動なし・API書込み0件。
- API/Relay/GatewayのPID・状態・再起動回数は不変。ソース・DB・サービス設定・再起動は変更対象外。
- 開発版current.json SHA-256: `c7cc18d18f0daf13c88d042f8ccc8d08accceae350980fbf6548075dc6edae70`。通常版は `5e66a9f03ba848cd3ee0c06519fe9528a0575568e8bfa0e0e9e5978264a2e4cf` のまま。
- 証拠は `public-verification.json` / `public-browser-verification.json` / `native/verification.json` / `memory-verification.json` / `deploy-result.json`。検証用ブラウザ・ローカル試験サーバーは終了。
