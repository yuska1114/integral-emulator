# 第三者コードについて

Integral Emulatorの公開ソースには、第三者由来のコードが含まれています。

SameBoyにはIntegral側の変更として、`Core/gb.c`・`gb.h`・`timing.c`に設定可能な
IR受信OFF遅延を追加しています。0指定で上流動作となり、上流のrevision更新ではありません。
また、`Core/sgb.c`・`sgb.h`に、ゲーム側SGBボーダーの有効化をRuntimeから判定するための
補助APIを追加しています。
ローカルGBの進行制御で使う `GB_run_frame()` は、フレーム全体のエミュレーション時間を返すよう修正しています。

## 収録コンポーネント

`mupen64plus-core-reset-confirmation.patch`（GPL-2.0-or-later）は、既存のSTOP確認ダイアログを利用して、Integralの設定に応じたリセット確認を追加します。パッチの適用順・SHA-256は`THIRD_PARTY_LOCK.json`へ記録し、元ソースの著作権・ライセンス表示と変更通知を維持しています。

| コンポーネント | 収録場所 | revision・整合性記録 | ライセンス原文 |
| --- | --- | --- | --- |
| SameBoy | `runtimes/gb/third_party/SameBoy/` | `THIRD_PARTY_LOCK.json` | `runtimes/gb/third_party/SameBoy/LICENSE` |
| libmobile | `runtimes/gb/third_party/libmobile/` | `runtimes/gb/third_party/libmobile/INTEGRAL_REVISION.txt`、`scripts/verify_libmobile_dependency.py` | `runtimes/gb/third_party/libmobile/COPYING`、`runtimes/gb/third_party/libmobile/COPYING.LESSER` |
| mupen64plus-core | `runtimes/n64/third_party/mupen64plus-core/` | `THIRD_PARTY_LOCK.json` | `LICENSES` |
| mupen64plus-ui-console | `runtimes/n64/third_party/mupen64plus-ui-console/` | `THIRD_PARTY_LOCK.json` | `LICENSES` |
| mupen64plus-input-sdl | `runtimes/n64/third_party/mupen64plus-input-sdl/` | `THIRD_PARTY_LOCK.json` | `COPYING`、`LICENSES` |
| mupen64plus-audio-sdl | `runtimes/n64/third_party/mupen64plus-audio-sdl/` | `THIRD_PARTY_LOCK.json` | `LICENSES` |
| mupen64plus-rsp-hle | `runtimes/n64/third_party/mupen64plus-rsp-hle/` | `THIRD_PARTY_LOCK.json` | `LICENSES` |
| GLideN64 | `runtimes/n64/third_party/GLideN64/` | `THIRD_PARTY_LOCK.json` | `LICENSE` |
| Mozilla CA Certificate Store | `c_client/ssl/cacert.pem` | `c_client/ssl/README.md` | `c_client/ssl/MPL-2.0.txt` |

`THIRD_PARTY_LOCK.json`は、対象コンポーネントのupstream baseline、収録範囲、hash、patchを記録します。libmobileは同ディレクトリの`INTEGRAL_REVISION.txt`でrevisionを記録し、専用スクリプトでsource treeを検証します。

N64の`mupen64plus-core-current-rdram.patch`はIntegral独自の創作物ではなく、Rosalie Wanders氏によるMupen64Plus coreの[「Fix RDRAM initialization」](https://github.com/mupen64plus/mupen64plus-core/commit/b954248ad7944acdfc8d0f5edb4e752b76891394)と[「Implement register mirroring」](https://github.com/mupen64plus/mupen64plus-core/commit/a70a6cca5a29b1711dcd3dc0ee15a9ffad8f45d0)から、旧baselineに必要な変更を選んで移植したものです。対象の上流ソースファイルはGPL version 2またはそれ以降を許諾しています。パッチの対象・hashは`THIRD_PARTY_LOCK.json`を参照してください。

第三者コードには、それぞれの上流プロジェクトのライセンスと著作権表示が適用されます。各third-partyディレクトリに収録されたライセンス、README、ファイルヘッダー等の原文を参照してください。本書の説明と原文が異なる場合は、原文が優先します。

## C Clientバイナリ配布物

N64の`mupen64plus-input-sdl-implicit-shortcuts.patch`と、GLideN64の収録ソースへ適用済みの`gliden64-implicit-shortcuts.patch`は、Integral専用の起動時方針で補助入力・独自ホットキーを無効化する変更です（2026-12-05、yuska）。パッチはGPL-2.0-or-laterで提供し、変更したファイルへ通知を追加しています。上流の著作権・ライセンス原文は維持し、適用順とhashを`THIRD_PARTY_LOCK.json`に記録します。

C Client配布物では、第一者コードの条件をトップレベルの`LICENSE`と
`LICENSE_SCOPE.md`に、GNUライセンス原文を`LICENSES/`直下に収録します。
SameBoy、libmobile、N64 core・4 pluginの上流ライセンス原文は
`LICENSES/third-party/`、同梱DLL・dylib・共有ライブラリの原文は
`LICENSES/runtime-dependencies/`に収録します。個々の実ファイル名、
コンポーネント名、ライセンス、原文の対応は`RUNTIME_DEPENDENCIES.md`に記載します。

## GB ROOM WebSocket Gateway（任意依存）

GB ROOM用GatewayはPython `websockets` 15.xを任意依存として使用します（BSD-3-Clause、https://github.com/python-websockets/websockets）。リポジトリにライブラリー本体は同梱していません。Gateway用venvに別途導入する場合は、その配布物のLICENSEを参照してください。通常のIntegral Server起動にはこの追加依存を要求しません。
