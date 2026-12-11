# N64 Runtime

N64 Runtimeは、Mupen64Plusを基盤としてNINTENDO 64のエミュレーションを担当する、INTEGRAL EMULATORのRuntimeです。通常はINTEGRAL EMULATOR Clientから、LOCALまたはN64 ROOMセッションとして起動します。

## ディレクトリ構成

- `src/`: front-end、GUI、platform層、通信処理
- `third_party/`: vendored形式で収録した第三者ソースとupstream baseline
- `patches/`: upstreamソースへ適用するプロジェクト差分
- `tools/`: build・検証スクリプト
- `doc/`: protocol・設計文書
- `roms/`: standalone検証用の非追跡ROMディレクトリ
- `build/`: 生成物。公開ソースには含めない

## ビルド

```sh
cd runtimes/n64
make frontend
```

`make frontend`は、Mupen64Plus core、各plugin、N64 Runtime front-endをソースからビルドし、`build/integral_n64_runtime_frontend`を生成します。Mupen64Plus一式を別途ビルドする必要はありません。

ログイン後のゲームプレイでは、INTEGRAL EMULATOR Clientが登録済みROMとセッション専用の作業パスをRuntimeへ渡します。LOCAL MODEでは`roms/`内のN64 ROMと、必要ならTransfer Pak用GB ROM／SAVのパスを直接渡します。Runtime自身はIntegral Serverへの認証や、サーバー上のSAVを確定する権限を持ちません。

N64 ROOMのTransfer Pak GB SAV・RTCは匿名パイプで受け取り、メモリ上だけで処理します。PLAY GAME > N64 MODEでは、ログイン後はサーバー同期用の一時ファイル、LOCAL MODEではROMに対応するローカルSAVを使用します。

キーボード操作にはSDLの物理キー位置を使用し、OSで選択中の入力方式や入力ソースは変更しません。

Integral Frontendは、入力・映像プラグインの初期化前に`IntegralRuntime.DisableImplicitShortcuts=True`を毎回設定します。
同梱SDL入力プラグインでは4ポートすべてのPak切替、GBカートリッジ抜き差し、右Ctrl／右Shiftによるスティック減衰、マウス補助キーを無効にします。
同梱GLideN64は独自ホットキーのOS監視を行いません。保存済みの補助割当や描画設定は削除せず、通常ボタンへ割り当てた同じキーと、Integralの明示的なUTIL／EMULATOR KEYSは維持します。
LOCAL MODE、ログイン後のN64 MODE、N64 ROOM Hostで共通です。Remoteの18ビット入力は変更せず、変換後のN64補助ビットだけを除きます。
他のFrontendではこの方針を指定しなければ従来互換です。任意指定の外部プラグインまで対応する保証はありません。

リセットはSTOPと同じ遅延実行の確認ダイアログを使用します。NOが既定で、YESでのみ従来のソフトリセットを実行します。Integral Frontendは起動時に`CoreEvents.Integral Confirm Reset`を設定し、C Clientはアクティブな`.conf`の`reset.confirm`を`INTEGRAL_EMULATOR_CONFIRM_RESET`環境変数で子プロセスへ渡します。`0`で確認を省略し、未指定は確認有効です。

`make implicit-shortcuts-test`は実ロードした入力プラグイン、SDLのキー状態・コア通知・仮想ゲームパッド、4ポート、再初期化、AUTO設定、Remoteのアナログ入力を検査します。
マウス経路は本番プラグインの`GetKeys()`を決定的なSDL入力源で実行し、映像経路は本番の設定読込・ホットキー関数本体をOS監視のテスト用代替実装で実行します。
OSのウィンドウシステムや実ROMでの操作確認をこれらのテストだけで代替したものではありません。ReleaseのGLideN64は`DEBUG_DUMP=OFF`でビルドします。

## macOS

Apple Silicon Macでは、Xcode Command Line ToolsとHomebrewの依存パッケージが必要です。

```sh
xcode-select --install
brew install cmake sdl2-compat sdl3 libpng freetype pkg-config
```

Command Line Toolsがすでに導入されている場合、`xcode-select --install`は不要です。その後は通常の`make frontend`でビルドできます。

macOS向けのINTEGRAL EMULATOR製品版に関する未署名・未公証の注意事項は、プロジェクトルートの`README.md`を参照してください。

## 検証

ロムを使用しない基本テストは次のコマンドで実行します。このコマンドにはN64 Runtimeのビルドも含まれるため、事前に`make frontend`を実行する必要はありません。

```sh
make test
```

remote media IPCを個別に検証する場合は、次を実行します。

```sh
make remote-media-ipc-test
```

実ROMを用いるstandalone検証は、通常のINTEGRAL EMULATOR Client経由の製品利用とは別の経路です。必要に応じて`runtimes/n64/roms/`を作成し、利用者自身が所有するROMだけを配置してください。ROM、SAV、スクリーンショット、ログはversion管理および公開ソースへ含めません。

第三者ソースに付属するREADME、LICENSE、著作権表示は、原文のまま`third_party/`以下に保持します。
