# INTEGRAL EMULATOR C Client

C Clientは、ログイン、ROM登録、GB／N64の実行、ROOM参加、GB Mobile Mode、
GB／N64 Runtimeの起動を行うデスクトップクライアントです。

現行バージョンは`0.4.1-beta`です。ログイン時の機械判定値と画面表記にも`0.4.1-beta`を使用します。
`ASK SERVER ADMIN FOR SUPPORTED VERSION`が表示された場合は、管理者へ対応版を確認してください。

ログインして使用する場合、ROM本体は各利用者のPCに置き、SAVはIntegral Serverを正本として管理します。

## 画面と保存先の用語

- `LOCAL MODE`：ログインしない入口。サーバーと通信せず、`roms/`のROMと同じフォルダーのセーブデータで遊びます。
- `PLAY GAME`：ログイン後とLOCAL MODEで共通の機種選択画面。`GB MODE`／`N64 MODE`を選びます。`MOBILE MODE`はログイン後のみ使用できます。
- ログイン後の`GB MODE`／`N64 MODE`：ゲームはこのPCで動きますが、サーバーのGame SessionとSAV同期を使います。
- `ROOM`：サーバーを介して相手と接続するモードです。

ソースやAPIに残る`local`／`LOCAL_CLIENT`は、従来の「ROOMではなくこのPCで実行する」
という識別子です。`LOCAL MODE`（ログイン不要）を意味するとは限りません。

RESETの既定キーはOです。保存済みの割当ては維持され、`SETTINGS`内の各キー設定画面にある`RESET DEFAULTS`で既定値へ戻せます。

N64 MODEの1～4Pは`SETTINGS > N64 KEYS CONFIG`で設定できます。画面上部の
`N64 CONTROLLER 1P`～`4P`を左右キーで切り替えてから`N64 KEYS`を編集します。
2～4Pの未設定値はAUTOとして扱い、設定値はログイン後ならアカウント別`.conf`、
LOCAL MODEなら`config/integral_client_local.conf`の`keys.n64_p2`～`keys.n64_p4`へ
保存します。N64 MODEの4ポートはGB SLOTの有無にかかわらず有効です。
N64で使用するゲームパッドはゲーム開始前に接続してください。起動後の初接続は対象外です。

GB MODE（1／2 SLOT）・MOBILE MODE・N64 MODEのリセット操作は、ESCと同じ確認画面を表示します。初期選択はNOで、YESを選択して確定した場合だけリセットします。選択・確定・取消は各モードのESC確認と同じ操作です。
確認を省略する場合は、使用するアカウントの`config/integral_client_<server_id>_<username>.conf`、またはLOCAL MODEの`config/integral_client_local.conf`に`reset.confirm=0`を設定してください。`reset.confirm=1`または未指定では確認が有効です。変更は次のゲーム起動時に反映されます。キー設定などを保存してもこの値は保持されます。

GB MODE・MOBILE MODE・N64 MODEの開始画面では、モードごとに前回起動したROMを初期選択します。GB MODEはSLOT1・SLOT2の組み合わせを記憶し、1SLOTで起動した後のSLOT2は未選択になります。ログイン後はアカウント別のROM・SAV識別子、LOCAL MODEは`roms/`からの相対パスを設定へ記憶し、クライアントの再起動後も復元します。
ROMの選択変更・クリアだけでは起動履歴を更新しません。Runtimeのプロセス起動処理が受理された時点で保存します。GB／MOBILEの履歴がない場合やROMが利用できない場合は未選択となります。N64は利用可能な先頭のROM、LOCAL MODEのN64は未選択へ戻ります。旧版のGBの選択値は、実際の起動履歴が不明なため引き継ぎません。

`0.4.1-beta`以降、同梱N64 RuntimeはIntegralが明示した通常入力と操作キーだけを使用します。
入力プラグインの`,`／`.`によるPak・GBカートリッジ切替、右Ctrl／右Shiftによるスティック減衰、マウス補助キー、GLideN64独自のホットキーは無効です。
これらのキーを通常ボタンへ割り当てた場合は、その通常操作が動きます。既存のUTIL／EMULATOR KEYSと描画設定、ROM・SAV指定は維持します。
LOCAL MODE、ログイン後のN64 MODE、N64 ROOM Hostに共通して適用し、通信中のアナログ左右入力やSAV確定方式は変更しません。Frontendと同梱プラグインを一式で更新してください。
ログイン後のROM REGISTERではROM1～ROM8の対象行を選び、Enterでサーバーへ登録します。
F2はROMパス編集、F4は`roms/`内の一覧表示です。パス編集ではEnterで確定、Escで取消します。
EXPORTは登録枠番号付きのSAV名で出力し、同名ROMの別枠も別ファイルになります。

OPTIONSの設定値は画面へ入るときに読み込み、表示中の描画は保持した状態だけを参照します。
値を変更すると設定ファイルへ保存し、再入時に最新値を読み直します。

## 音量（0.5.1-beta）

`SETTINGS > OPTIONS > VOLUME`を左右キーで0～100%の範囲で5%刻みに変更します。
既定は100%、0%はミュートです。アカウント別の既存`.conf`、LOCAL MODEでは
`config/integral_client_local.conf`の`audio.volume`へ保存します。未指定・不正値は100%として扱い、
ほかの設定を保存したときも音量を保持します。変更は次のゲーム起動から反映します。

GB MODE（1／2 SLOT）、MOBILE MODE、N64 MODE、GB/N64 ROOMのHost・Remoteに共通です。
ROOMでは各端末の再生音量を独立して調整し、配信PCMは保持します。ミュートでも無音サンプルを
同じ数だけ再生キューへ投入し、コアの進行・音声同期・通信量を維持します。

実装上の出力経路は次のとおりです。

| 経路 | 音量を適用する位置 |
| --- | --- |
| GB 1/2 SLOT・MOBILE | 共通AudioPlayerのローカル再生用コピー、SDL投入前 |
| GB ROOM Host | 相手側PCMの配信後、自分側PCMのSDL投入前 |
| GB/N64 ROOM Remote | ADPCM復号後、自端末のSDL投入前 |
| N64 MODE・N64 ROOM Host | 同梱SDLプラグインの配信用PCM取得後、音声コールバック出力 |

起動時の値はローカルの`INTEGRAL_EMULATOR_AUDIO_VOLUME`で子Runtimeへ渡します。
N64用共通ヘッダーはビルド時にSDLプラグインの作業ツリーへコピーし、
`mupen64plus-audio-sdl-local-volume.patch`を既存の配信・同期パッチの後、変更通知パッチの前に適用します。

検証コマンド:

```sh
make -C c_client audio-output-test client-config-controller-test
(cd c_client && SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy ./build/client_room_test --focus-return)
python3 scripts/test_n64_audio_volume.py
```

2026-12-18の検証では、macOSのC Client・GB・MOBILE Runtimeと変更後のN64 SDLプラグインを
ビルドしました。音声出力試験で0／25／50／100%のPCM、入力データの非破壊、ミュート時の
サンプル数・再生開始、起動時設定の保持、ROOM配信ADPCMの不変性を確認しています。
Windows実機のUCRT64とWindows上のUbuntu 22.04 VMware VMでも、設定保存と
変更後のN64音声コールバックをコンパイル・実行し、配信PCMが不変であることと
ミュート時にもバッファ消費・同期設定が維持されることを確認しました。
Python全399テスト（環境条件による4件スキップ）と`make -C c_client smoke`も成功しました。
これらは自動試験による確認であり、各ゲームの聴感確認や実機間ROOM対戦での音量比較は未実施です。

Client表示版・機械判定値は`0.5.1-beta`です。既存Serverで版照合を有効にしている場合は、
管理者が許可リストへ`0.5.1-beta`を追加する必要があります。通信形式とServerプログラムの変更はありません。

## LOCAL MODEの設定

ログイン画面の`LOCAL MODE`からメインメニューの`SETTINGS`へ進めます。
GB／N64／UTILのキー設定と`OPTIONS`は、ログイン用設定とは別の
`config/integral_client_local.conf`へ保存し、次回LOCAL MODEに入るときに読み込みます。
設定ファイルの基準パスを変更した場合は、そのファイル名の拡張子の前に`_local`を付けた
ファイルを使用します。LOCAL MODEのGB／N64起動にもこの設定が適用されます。
`PLAY GAME > GB MODE`／`N64 MODE`では`roms/`内のROMを選び、サーバーへのROM登録は不要です。
GB ROMのSAVは同じ場所の同名`.sav`（例：`roms/game.gbc` → `roms/game.sav`）です。
N64 MODEのTransfer PakもGB ROMの隣の`.sav`を使い、N64本体のセーブ
（`.eep`／`.sra`／`.fla`など）はROMと同じフォルダーに置きます。
`SCREENSHOTS`もログイン後と同じように使用できます。

## GBのIR受信調整（実験的設定）

`SETTINGS > OPTIONS > IR RELEASE DELAY`で変更できます。ログイン後はアカウント別設定
`config/integral_client_<server>_<user>.conf`、LOCAL MODEでは専用設定ファイルの
`gb.ir_off_delay_ticks`へ保存します。
既定32、範囲0〜256、0は従来のSameBoy動作です。単位は8MHz tick（32は約3.8μ秒）。
SERVER2とLink Cable ROOMのHostに適用し、Hostの両コアを同じ値で動かします。
Remote側の値は使用しません。次回ゲーム起動時に読み込みます。
1画面のGB MODE・MOBILE MODE・N64 MODEには適用しません。大きくすると短いOFF区間を
見失う可能性があり、実機の応答時間を保証する設定ではありません。

## SGB表示

`SETTINGS > OPTIONS > SGB`で`ENABLE`／`DISABLE`を切り替えます。既定は`ENABLE`です。
SGBを有効にしてGB MODEを1スロットで起動し、対象ROMがSGB2として動作する場合は、
256×224のSGB表示を使用します。SameBootの起動画面は表示せず、ゲーム側がSGBボーダーを
転送するまでは中央のGB画面だけを表示し、転送後はゲーム側ボーダーも表示します。
SERVER2、Mobile Mode、Link Cable ROOMでは従来どおり160×144表示です。

## スクリーンショット閲覧

メインメニューの`SCREENSHOTS`で保存画像を閲覧できます。更新日時の新しい画像から
表示し、矢印キーで前後の画像へ切り替え、Enter／Escでメニューへ戻ります。
Delete／Backspaceで削除確認を開きます（初期選択はNO）。削除した画像は元に戻せません。

対象は共通の`screenshot/`内のBMP／PNGです。既存のN64セッション内
`screenshots/`の画像も閲覧できます。新規撮影はセッション終了後も残ります。

UTIL KEYSの適用範囲は次のとおりです。

キーボードのほか、汎用の`PAD@...`／`JOY@...`によるボタン・軸・Hatを割り当てられます。
Screenshot／Escape／Resetは押下時に1回、FASTは倍率切替、TURBOは従来の連射対象指定です。
`SETTINGS > UTIL KEYS CONFIG`の`CLIENT ALIAS`では、Client操作のRIGHT／LEFT／UP／DOWN／
ENTER／ESCAPEにキーボードまたはゲームパッド入力を追加で割り当てられます。

| モード | SCREENSHOT / ESCAPE | RESET | FAST / TURBO |
|---|---|---|---|
| GB MODE（1スロット） | 有効 | 有効 | 有効 |
| GB MODE（2スロット） | 有効 | 両スロット同時 | 無効 |
| MOBILE MODE | 有効 | 有効 | 無効 |
| LINK CABLE ROOM | 有効 | 無効 | 無効 |
| N64 MODE | 有効 | 有効 | 無効 |
| N64 ROOM | 有効 | 無効 | 無効 |

撮影ファイル名にはモード・local／host／remote・日時を含めます。
撮影結果はゲーム画面へ短く表示します（N64 MODE／ROOM Hostはタイトルへ約2秒）。ESCAPEとウィンドウの閉じる操作は
終了確認を表示し、キャンセルできます。ROOMの保存方針は変更しません。
N64 ROOM Hostは親画面にフォーカスがある場合も撮影できます。ゲームパッドの撮影入力は親が受け、Runtimeへ要求します。Remoteは受信表示フレームを保存します。
画像は縦横比を維持して画面内に収めます。新しく保存した画像は閲覧画面を開き直すと反映されます。

## 対応環境

サポートするクライアント環境は次のとおりです。

- Ubuntu 24.04 LTS
- Windows 11

Windows 11ではネイティブ版C Clientを使用できます。Integral Serverを同じWindows
PCで動かす場合は、WSL2上のUbuntu 24.04 LTSを使用します。

macOS版は開発・検証用にビルドできますが、公式サポート対象ではありません。

## Ubuntu 24.04 LTSでのビルド

必要なパッケージを導入します。

```bash
sudo apt update
sudo apt install -y build-essential cmake pkg-config nasm \
  libsdl2-dev libsdl2-ttf-dev libssl-dev \
  libfreetype6-dev libgl1-mesa-dev libglu1-mesa-dev libpng-dev zlib1g-dev \
  libsamplerate0-dev libspeexdsp-dev libvulkan-dev libopenh264-dev fonts-noto-cjk
```

ソースツリーのルートで、GB RuntimeとC Clientをビルドします。
SameBoyは依存関係として自動的にビルドされます。

```bash
make -C runtimes/gb/src -j"$(nproc)" server mobile-runtime
make -C c_client -j"$(nproc)"
```

N64 Modeを利用する場合は、N64 Runtimeもビルドします。
`frontend`は必要なsource stackのビルドを含みます。

```bash
make -C runtimes/n64 frontend
```

## ソース版の設定と起動

ソース版C Clientの既定Runtimeパスは、`c_client/`をカレントディレクトリとして
解決されます。次のように設定して起動します。

```bash
cd c_client
mkdir -p config
cp integral_client.conf.example config/integral_client.conf
```

`config/integral_client.conf`の`login.server`を接続先に変更してから起動します。

```bash
./build/integral_client
```

公開サーバーへ接続する場合は、パス接頭辞を含むHTTPS URLを指定してください。
同じPCまたは信頼できるLANで、サーバー側が`plain`を明示的に選択している場合は、
例えば`http://127.0.0.1:8080`や`http://192.168.1.20:8080`を使用できます。
HTTP接続ではログイン情報、token、ROMメタデータ、SAVが暗号化されません。

## Windows 11ネイティブ版の作成

MSYS2のUCRT64シェルを開き、必要なパッケージを導入します。

```bash
pacman -S --needed \
  base-devel git patch zip python \
  mingw-w64-ucrt-x86_64-toolchain \
  mingw-w64-ucrt-x86_64-cmake \
  mingw-w64-ucrt-x86_64-SDL2 \
  mingw-w64-ucrt-x86_64-SDL2_ttf \
  mingw-w64-ucrt-x86_64-openssl \
  mingw-w64-ucrt-x86_64-libpng \
  mingw-w64-ucrt-x86_64-freetype \
  mingw-w64-ucrt-x86_64-glew
```

ソースツリーのルートで次のスクリプトを実行します。

```bash
bash scripts/build_c_client_release_windows_msys2.sh
```

C Client、GB Runtime、N64 Runtime、必要なDLLを含む配布用ZIPが
`dist/windows/`に作成されます。

## macOSでの開発用ビルド

SDL2、SDL2_ttf、OpenSSLなどの依存関係を用意したうえで、Ubuntuと同じMakefileを
使用できます。

開発用macOSパッケージは次のスクリプトで作成します。

```bash
bash scripts/build_c_client_release_macos.sh
```

C Client、GB Runtime、N64 Runtime、依存ライブラリ、共通README、
Gatekeeperのquarantine属性だけを解除する`unlock_macos.sh`を含む配布用ZIPが
`dist/releases/`に作成されます。現在のHomebrew依存ライブラリから作成する成果物は
macOS 26.0以降／Apple Silicon向けです。

macOS配布版はMozilla由来のCA証明書バンドルを同梱し、API、GB Media Relay、
N64 Media RelayのTLS証明書検証に使用します。CA証明書の利用にHomebrewは必要ありません。

## 接続設定

手動設定のひな形は`c_client/integral_client.conf.example`です。
利用者が事前に設定する主な項目は次のとおりです。

- `login.server`: パス接頭辞を含むAPIベースURL
- `login.server_id`: `primary`または`secondary`
- `login.remember`: ログイン情報を記憶する場合は`1`
- `window.width`／`window.height`: Clientのウィンドウサイズ

`login.remember`によるパスワード保存には、Windows Credential Managerまたは
macOS Keychainを使用します。Linuxでは、パスワードを平文で
`$XDG_CONFIG_HOME/integral-emulator/credentials/`へ保存します。`XDG_CONFIG_HOME`が
未設定の場合は`~/.config/integral-emulator/credentials/`を使用します。
Linuxの保存先ディレクトリは`0700`、接続先・ユーザー別の保存ファイルは`0600`です。
記憶を無効にすると、対応する保存ファイルを削除します。

パスワードとBearer tokenはClient設定ファイルへ保存しません。

## Runtime・フォント・TLSの設定

配布パッケージではRuntimeの場所が自動設定されるため、通常は環境変数を指定する
必要はありません。

開発時などに既定値を変更する場合は、次の環境変数を使用できます。

- `INTEGRAL_EMULATOR_CHAT_FONT`
- `INTEGRAL_EMULATOR_GB_RUNTIME_DUAL_SERVER`
- `INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_RUNTIME`
- `INTEGRAL_EMULATOR_GB_RUNTIME_FIXED_HOST_CA_FILE`
- `INTEGRAL_EMULATOR_GB_RUNTIME_MOBILE_RUNTIME`
- `INTEGRAL_EMULATOR_N64_RUNTIME_HOME`
- `INTEGRAL_EMULATOR_N64_RUNTIME_MEDIA_RELAY_CA_FILE`

## 操作とコントローラー

ゲーム画面は生成時に1回だけ前面化と入力フォーカス取得を要求します。
別アプリへ切り替えた後の自動再取得は行いません。OS側のフォーカス制限により
前面化されない場合は、ゲームウィンドウを選択してください。

通常のClient画面はキーボードで操作でき、`SETTINGS > UTIL KEYS CONFIG > CLIENT ALIAS`で
設定したキーボードまたはゲームパッド入力もClient操作に使用できます。

ゲーム実行中と`SETTINGS`内のキー設定画面では、SDLが認識するコントローラーを使用できます。
GBは`GB KEYS CONFIG`、N64は`N64 KEYS CONFIG`、共通操作とClient Aliasは
`UTIL KEYS CONFIG`で設定し、Client設定ファイルへ保存します。
Link Cable ROOMでは、Host／Remoteとも各Clientの`SLOT 1 KEYS`を使用します。
Mobile Modeでは`SLOT 1 KEYS`と共通操作の割当を使用しますが、倍速操作は無効です。
OSで選択中のキーボード入力方式は変更しません。

Clientはウィンドウの端をドラッグして自由に大きさを変更でき、終了時のサイズを次回起動時に
復元します。Clientから起動するGB MODE、MOBILE MODE、Link Cable ROOMのHost／Remote
画面は、起動時のClientと同じウィンドウサイズになり、その後は独立して変更できます。
GB映像は整数倍率・最近傍補間で中央表示し、余った領域は黒い余白になります。

ROOMはサーバーが発行するルームコードで作成・参加します。番号一覧から直接参加する
旧方式はありません。
`CREATE ROOM`では`LINK CABLE ROOM`、`N64 ROOM`、`BACK`から選択します。

## ROMとSAV

ROM登録では、ROM本体をサーバーへ送信せず、hash、ROMヘッダータイトルなどの
メタデータだけを送信します。ROMファイルは利用者のPCに残ります。

新しいGB／GBC ROMを登録すると、C ClientがSameBoyでROMに対応した初期SAVを生成し、
サーバーが形式を検証して保存します。バッテリーセーブを持たないROMでは0 byte SAVを使用します。
N64 ROMではサーバーが128 KiBの`0xFF`初期SAVを作成します。
サーバー管理者が初期SAV取込みを許可している場合に限り、利用者はROM登録画面で
SAVを選択し、確認後に送信できます。

サーバー上のSAVをローカルへ保存する場合は、ROM登録画面の`EXPORT`を選択します。
出力先はClientの作業ディレクトリにある`export/<日時>/`です。

## Game Sessionと一時SAV

ログイン後のPLAY GAMEでは、Game Session Lockを取得したClientだけがRuntimeを起動できます。
LOCAL MODEではこのサーバーロックを使用しません。

ログイン後のGB MODE／N64 MODE／MOBILE MODEでは、サーバーから取得したSAVをセッション用ディレクトリへ
一時的に書き出します。Runtime終了後、変更されたSAVをサーバーへ反映してから
一時ファイルを削除します。

SERVER2では、同じROMをSLOT1とSLOT2に指定できます。登録枠ごとに異なるSAVを使用し、
同じSAVを両方へ指定することはできません。
GB MODEの2スロット実行は同一プロセス内でLink Cableを接続し、両スロットの入力をSDLで処理します。
LAN待受は開始しません。ネットワーク待受は明示的なLAN REMOTE利用時のみです。

通信障害などでSAVを反映できなかった場合は、利用者自身の候補SAVを
`runtime/save-outbox/`へ保護して、次回の再送に使用します。

## GB ROOM

Link Cable ROOM／N64 ROOMの作成側（User1）は、相手が使用するGB ROMも自分のPCに
用意し、ROM REGISTERのROM1～ROM8へ登録してください。相手のROMは転送されません。

User1のPCが固定Hostとなり、2つのGB Runtime slotとローカルLink Cableを実行します。
相手のSAVスナップショットは匿名パイプを通してRuntimeへ渡し、通常のSAVファイル、
EXPORT、回復用outboxには保存しません。

BattleではSAVを更新しません。Tradeでは、両者の終了結果が一致した場合だけ、
両者のSAVを一組としてサーバーへ反映します。
Link Cable ROOMを正常終了できるのはHostだけです。HostがEscまたはウィンドウの
閉じるボタンから確認して終了すると、Battleは保存せず終了し、TradeはRemoteとの
終了確認が一致した場合だけ両者のSAVを反映します。Remoteが同じ操作を行った場合は
Tradeの終了確認に両者のSAVが更新されない旨を表示し、ROOMからの明示離脱となります。
再接続やSAV反映は行いません。一時的なRemote切断だけは、
最大25秒間Hostを停止して再接続を待ちます。

RTC搭載ROMのSAVにRTC情報がない場合や形式が対応外の場合は、通信開始前に拒否します。
User1側で両者のSAVを確認し、確認が終わるまで通信接続は開始しません。その場合は
ログイン後のPLAY GAME > GB MODEで一度ゲームを起動し、正常に終了してから再度お試しください。
対応するRTC情報がある場合は、保存したUTC基準時刻からの実時間を反映します。
通信中もFixed Hostが両コアに共通のUTCを供給し、エミュレーション速度では進めません。

## Mobile Mode

Mobile Modeでは、サーバーが配信したパッケージをGB Runtimeへ渡します。
SAVの取得、更新、回復方法はログイン後のGB MODEと同じで、サーバー上のSAVが正本です。
RTCの実時間管理もログイン後のGB MODEと同じです。終了確認から正常終了すると、RTCを含むSAVを
書き出します。Clientは正常終了、battery flush、SAVのサイズとhashを確認してから
サーバーへ反映し、その後にMobileセッションを完了します。

ゲーム固有の配信内容はサーバー側の追加パッケージで管理し、C Clientには組み込みません。

## N64 ROOM

User1のPCがN64 Runtimeを実行します。User2のClientは映像と音声を受信し、
コントローラー入力をUser1へ送信します。
User2の映像はウィンドウに収まる最大サイズで、アスペクト比を保って表示します。

Transfer Pak用の両者のGB SAV・RTCは、User1のメモリ上だけで扱い、匿名パイプでRuntimeへ渡します。
GB SAVの一時ファイルは作りません。ROMの配置とN64本体SAVの一時保存は従来どおりです。
N64 ROOMの実行結果は、どちらの利用者のサーバーSAVにも反映しません。

## ログ

POSIX環境では、通常ログとRuntimeの子プロセス出力を所有者だけが読み書きできる
`0600`で作成します。既存ログの権限が広い場合も起動時に補正します。

WindowsではOSのACL保護を使用します。パスワード、Bearer token、ROM本体、
SAV本体はログへ記録しません。

## 検証

C Clientの共通検証は次のコマンドで実行します。

```bash
make -C c_client smoke
make -C c_client room-poll-worker-test
make -C c_client media-codec-test
make -C runtimes/gb/src key-config-controller-test
make -C runtimes/gb/src display-scale-test menu-config-display-scale-test
```

`smoke`には、Client設定、現行API、ROOM matching、Mobile契約、ROM解決、
ログ権限、一時ファイル処理、主要画面の検証が含まれます。

Windowsでは、次のOS固有検証も実行します。

上記の`menu-config-display-scale-test`は、Windows UCRT64でも標準ターゲットを使用します。
修正前のソースで必要だった試験専用の`-Umain`／`-DSDL_MAIN_HANDLED`の手動追加は不要です。
F4 ROM一覧はWindowsのUnicodeファイル名をUTF-8へ変換し、日本語名のGB／GBC／N64 ROMも
選択・読込みできます。`make -C c_client rom-editor-test`でこの経路を検証します。
Link Cable HostのROMハッシュ照合もUTF-8パスを使用します。
`make -C c_client gb-runtime-fixed-host-rom-resolver-test`で、日本語・空白を含むパスの
実ファイル読込み、ハッシュ照合、metadata照合まで確認します。

```bash
make -C c_client media-foundation-probe
make -C c_client media-h264-test
make -C c_client n64-runtime-stop-process-test
```

Linuxでは、Link Cable ROOMとN64 ROOMで使用するH.264処理を次のコマンドで
確認します。

```bash
make -C c_client media-h264-test
```

## Linux／Windows配布アーカイブの作成

Linux x86-64の入力成果物は次のスクリプトにより作成します。

```bash
bash scripts/build_c_client_release_linux.sh \
  dist/linux/INTEGRAL_EMULATOR_C_CLIENT_LINUX_BUILD
```

公開ソースでは`assets/public/`の全面黒プレースホルダーを既定アイコンとして
使用します。

検証済みのLinuxビルドディレクトリとWindowsビルドディレクトリから、
配布用のtar.gzとZIPを同時に作成できます。

```bash
bash scripts/package_c_client_linux_windows_release.sh \
  dist/linux/INTEGRAL_EMULATOR_C_CLIENT_LINUX_YYYYMMDD \
  dist/windows/INTEGRAL_EMULATOR_C_CLIENT_WINDOWS_YYYYMMDD
```

出力先は既定で`dist/releases/`です。両パッケージの`README.txt`は
`c_client/RELEASE_README.txt`だけを原本とし、作成時に同一性を検証します。
各プラットフォームに同形式の
`RELEASE_MANIFEST.json`と`SHA256SUMS`、各アーカイブの隣に`.sha256`を生成します。

公開ソースZIPは次のように検証できます。

```bash
python3 scripts/public_source_integrity.py --archive /path/to/public-source.zip
python3 scripts/public_source_integrity.py --directory /path/to/extracted-source
```

この検証はファイル内容の一致を確認するものであり、配布元の真正性を保証するものではありません。

macOS成果物名も
`INTEGRAL_EMULATOR_C_CLIENT_<version>_MACOS_ARM64_<YYYYMMDD>.zip`とし、
Linux／Windowsと同じ命名規則を使用します。

macOSでは、次のH.264検証を実行できます。

```bash
make -C c_client media-h264-test
```

N64 Runtime自体のビルドと検証については
[../runtimes/n64/README.md](../runtimes/n64/README.md)を参照してください。

## GB ROOMとPWA Client

PWA Remoteを、既存のDesktop Fixed Hostと接続する追加実装があります。Desktopの接続経路とRuntimeは従来どおりです。PWA側は別プロセスのWebSocket Gatewayを使用し、DesktopにWebSocket対応を要求しません。起動と接続条件は[PWA運用手順](../PWAClient/README.md#gb-roomhost--remote)を参照してください。

PWA Hostから既存Desktop Remoteへの接続も追加しました。Hostは既存Fixed Host Runtime/Link EngineをWASMで実行し、H.264/ADPCM・入力ACK・終了結果を既存wire形式で送信します。Tradeの候補SAV・Remote receiptは従来の親Client用APIで確定します。DesktopのバイナリーやTCP/TLS接続経路の追加変更は不要です。ブラウザー側のH.264対応と実機の制限は[PWA運用手順](../PWAClient/README.md)を参照してください。

RTCの共通規約、異常SAVの保護、LOCAL MODEの扱いは[RTC管理規約](RTC_MANAGEMENT.md)を参照してください。
