# PWA Client

iPhone / iPad、Android、PCブラウザー向けのGB / GBC / SGB / N64クライアントです。
ログインして既存版と同じアカウント、8枠のROM登録情報、サーバーのSAVを使います。
GB実行は1スロットと同じ端末内の2スロット通信に対応します。MOBILE MODE（モバイルアダプタGB・1スロット）とN64 MODE（Transfer Pakは最大4ポート）にも対応します。LOCAL MODEは対象外です。
GB ROOMはPWA / Desktop間のHost・Remote接続に対応しています。ブラウザーごとのメディア対応と実機の制限は末尾を参照してください。

## 独立したソース・配信・更新

PWAの所有範囲は`PWAClient/`です。ブラウザー用資材、専用の`tools/`、テスト、public asset一覧、WASMの共有Cソース一覧をここで管理します。ServerのPythonプログラム、設定、インストーラー、ServerのソースZIP・配備manifestはPWAのビルド・配備に使用しません。WASM再生成に必要な共通のC/GBエンジンとSameBoy・libmobileを、`runtime/source-files.json`に明記してソースZIPへ含めます。N64の完全な対応ネイティブソースも`runtime/n64/source.tar.gz`として同じソースZIPへ含め、配布時にWASM・JS・ソースのハッシュを照合します。Git checkoutではN64用ビルド手順により、この生成アーカイブを用意してください。

公開先は`/integral_emulator_pwa/`だけです。旧`/WAKABA/pwa/`は移行時に404とし、転送しません。ServerのAPI/ROOM/Relay/Gatewayのプログラムは変更しません。

保存済みのログイン状態で起動すると、「ログイン処理中…」モーダルを表示します。認証確認・設定とROM一覧の読み込み・未完了SAVの同期が終わるまで画面操作を抑止し、成功・認証切れ・通信失敗のいずれでもモーダルを閉じます。SAV同期で競合などが起きた場合は、既存の復旧処理に従って端末内のSAVを保持し、理由を表示します。

```text
PWAClient/
├── public-assets.json          # 公開する47資材の一覧
├── runtime/source-files.json   # WASM用の共有ソースだけを列挙
└── tools/
    ├── build_runtime.sh / build_host_runtime.sh / build_mobile_runtime.sh
    ├── version.py
    ├── build_release.py        # PWA専用ソースZIP・静的配布物
    ├── release.py / deploy.py  # checksum検証・ユーザー権限での配備
    ├── dev_server.mjs          # 独立した開発用静的配信・固定API proxy
    └── migrate_wakaba.py       # 初回だけの管理者作業
```

## 起動

既存APIとGatewayを別々に用意し、PWA専用の開発サーバーを起動します（Nodeの標準ライブラリーだけを使用）。

```sh
node PWAClient/tools/dev_server.mjs --port 8080 --api http://127.0.0.1:8081 --gateway http://127.0.0.1:25166
```

`http://127.0.0.1:8080/integral_emulator_pwa/`を開きます。PWA資材はこのNodeプロセスが読み、APIは`/WAKABA/`、Gatewayは`/WAKABA/gb-room-relay`で固定の接続先へproxyします。開発用Gatewayもこのpathに設定してください。Server側のPWA配信機能は使いません。資材を編集したら開発サーバーを再起動します。

本番は通常の静的Webサーバーで配信します。HTTPS・同一originの既存API/Gatewayへの経路が必要です。PWAがゲーム・ログイン・SAV同期にAPIを使うことと、ServerがPWAを配信することは別です。API、認証、Media RelayプロトコルやSAV確定のルールは従来どおりです。

## 配布物とsudo不要の更新

PWAだけのソースZIPと静的配布物を作ります。`--previous`はPWAの直前公開状態JSONで、Serverのmanifestではありません。

```sh
python3 PWAClient/tools/build_release.py --previous path/to/current.json --output dist/pwa-next
```

出力は`pwa-release/site/`（公開資材だけ）、`source/`（PWAと共有WASMソースだけ）、独立した`PWA_RELEASE.json`と検証・配備ツール、配布tarとSHA256SUMSです。ソースZIP単独から同じコマンドで再生成できます。インストーラーやServerの再配布は不要です。

wakabaでは初回移行時だけ、root所有の公開フォルダーをyuska所有へ変更し、旧URLを404にするCaddy設定をreloadします。API/Relay/Gatewayは再起動しません。旧Server配下のPWAコピーは非公開backupへ退避します。その後の更新は必ずyuskaで実行します。

```sh
# 検証済みbundleを転送・展開した後。sudoは付けない。
python3 /home/yuska/integral-pwa/releases/next/pwa-release/deploy.py --manifest-sha256 <PWA_RELEASE.jsonのSHA-256> --apply
```

公開先は`/home/yuska/hp/integral_emulator_pwa`、状態とbackupはWeb公開外の`/home/yuska/integral-pwa/current.json`と`backups/`です。既存ファイルのhashと前版を検査し、source ZIPを先に、新workerを最後に公開します。失敗時は公開資材と状態を戻します。`/opt`・`/etc`・DB/SAVにはアクセスせず、service操作も行いません。

旧`deploy/wakaba/activate_pwa.py`等は互換CLIに置き換え、Serverとの一括配備手順は廃止しました。過去の公開ソースZIPは当時の対応ソースとしてhashを変えずに保持します。新しく作るPWAソースZIPへServerプログラムは含めません。

「ホーム画面に追加」またはブラウザーのインストール操作でPWAとして利用できます。`SETTINGS > アプリを最新版に更新`で新版を取得します。端末内のROM・SAV・設定とログイン状態は保持し、ゲーム実行中や同じアプリの別タブがある間の更新は従来どおり制限します。

## PWAバージョン

PWA資材管理のバージョンは`0.2.4`です。ログイン画面の「最新版に更新」またはSETTINGSの「アプリを最新版に更新」から、ログイン前後ともに更新できます。SETTINGSの更新ボタンの右側に、現在実行している版を表示します。Server/C Clientのバージョンとは独立しています。`server.js`が送る`client_version: 0.5.0-beta`は既存Serverとの互換性の申告なので、このPWA版番号には置き換えません。

正本は`PWAClient/package.json`の`version`です。通常の更新では次を実行してパッチ番号を1ずつ上げます。マイナー更新はpackage.jsonで次のマイナー版の`.0`を指定して同期します。更新ボタンを押すたびに版番号を増やす仕様ではありません。

```sh
python3 PWAClient/tools/version.py --bump
python3 PWAClient/tools/version.py --check
```

同期スクリプトはHTMLの表示・meta、Web App Manifest、Service Workerのcacheを揃えます。PWA専用配備builderは前回公開版から次のパッチ、次のマイナー`.0`、次のメジャー`.0.0`以外への更新を拒否し、公開資材と対応ソースにも版番号を記録します。版を上げないローカル調整は`--bump`なしで同期できます。

## 設定・入力・停止表示（0.1.3）

`SETTINGS > GB KEY CONFIG`で専用画面を開き、10個のキー割り当てを編集します。BACK / EscでSETTINGSへ戻ります。

SETTINGSのSGB MODEは初期値ON、IR RELEASE DELAYは0〜256 tick（8 MHz）・初期値32です。アカウント/接続先ごとに端末へ記憶し、次回の通常GB / MOBILE起動とROOM Hostの起動へ反映します。SGB OFFではSGB対象ROMをDMGで実行し、CGB対象ROMの優先順位は維持します。IR値は両GBコアへ適用します。ROOM Remoteの実行条件はHost側に従います。

同期済みの復旧用記録だけで「未完了SAV」を警告しません。実行中は送信失敗・結果不明の候補、実行外では前回残った未送信候補だけを対象にし、同期成功後に消します。MOBILEの通常の未確定候補は警告せず、正常EXITの送信が未完了の場合に表示します。

バックグラウンド移行や通信中断で停止した場合は、ゲームディスプレイ上に▶と「タップして再開」を表示します。タップで音声を有効にし、実行権限・SAVを確認して同じゲームを再開します。再開に失敗した場合は停止を維持して理由を表示します。正常EXITの確定待ちのMOBILEは再開せずEXITを案内します。ROOMは既存RECONNECT経路と25秒の復旧期限を使います。OSによるプロセス終了後の実行状態そのものの復元は追加していません。

文字・数値入力欄とselectは16px以上の文字サイズとし、iOSの入力時自動ズームを抑えます。通常画面の手動ズームは維持します。タッチコントローラーの長押し/選択抑止は十字キーの中央・隙間を含めて適用し、ボタンのラベルは選択可能なテキストノードを持たないCSS描画にしています。キーボード、タッチ、Gamepadと同時押しの機能は維持します。

検証には`npm --prefix PWAClient test`と、リポジトリの`scripts/test_pwa_ui_revision.py`を使用します。iPhone実機のネイティブ虫眼鏡やOSによる強制終了は、デスクトップWebKitのテストだけでは確認できません。

## 前回起動したGB ROM

正常に起動したROMを端末の設定に記憶し、次にGB MODEを開いたときの初期値にします。1SLOT/2SLOTの選択と、2SLOTでは両者の組み合わせも復元します。単に選択しただけのROMや、起動に失敗したROMで前回値を上書きしません。

既存のアカウント・サーバー別の設定として登録枠とROMのhashだけを保存します。ROMの移動はhashで追跡し、削除・置換された場合は現在有効なGB枠へ戻します。通常のSAV同期仕様は変わりません。SETTINGSのCHANGE PASSWORDボタンは削除していますが、サーバーが要求する初回パスワード変更画面は維持しています。

## GBの2SLOT

`PLAY GAME > GB MODE`の`PLAY MODE`で`2 SLOT`を選択します。
SLOT1・SLOT2には別々の登録枠を選びます。各ROM本体は端末内に、SAVは登録枠ごとに保存します。
同じROMのコピーを使う場合も、SAVを分けるためROM REGISTERで2枠に登録してください。

2台のGBは同時に進行し、命令・サイクル単位で交互に動かして通信ケーブルのビットを受け渡します。
F/Tと同じ位置・サイズの`1P` / `2P`ボタンで、表示画面と操作対象を切り替えます。
選択中は緑色、非選択側は灰色で表示します。切り替え時は元の側の入力を解除します。
非表示のGBも進行を続け、音声は1Pを継続再生します。2SLOT中はF/Tの倍速・連打機能は使用しません。
キーボードではF/Tの割り当てが、それぞれ1P/2P選択として動作します。

`SYNC SAV`と`EXIT`では両方のSAVを同期し、`RESET`では両方を再起動します。
端末内の2つのSAVは同じタイミングで取得し、同じ保存処理で記録します。
サーバーへの転送は個別に行うため、途中で切断した場合は両方の記録を保持して再送します。
両方の同期が終わるまで正常終了扱いにしません。別端末とのSAV競合は上書きせず保持します。

## ログイン情報の保存

ログイン画面の「ログイン情報を保存する」は初期状態ではオフです。
オンにしてログインすると、接続先・サーバー区分・IDと認証トークンをこのブラウザーに保存し、
次回起動時もサーバーで有効性を確認してログイン状態を復元します。パスワード自体は保存しません。
オフの場合はタブ内だけでログイン状態を保持します。チェックを外すと次回用の保存情報を削除します。
ログアウトまたは認証期限切れでは保存トークンを削除します。保存した接続先・IDは入力欄に復元します。

## ROMとSAV

- `ROM REGISTER`でGB / GBC ROMを登録します。ROM本体はIndexedDBへ保存し、サーバーへ送信するのはメタデータとSameBoyが生成した初期SAVです。
- デスクトップ版で登録済みの場合は、`PLAY GAME > GB MODE > ROM FILE`で同じSHA-256のROMを端末に保存します。
- ROMの置換・登録削除でサーバーのSAVが削除される場合は、確認画面を表示します。デスクトップ版にも反映されます。N64の登録枠は表示のみです。
- `START`でサーバーのGame Session Lockを取得してから最新SAVを読み込みます。端末内SAVだけで新しくプレイする経路はありません。
- プレイ中は3秒ごとに端末内へSAVを退避してheartbeatを送信し、約10秒ごとと一時停止・終了時にサーバーへ送信します。
- 通信・音声の中断やバックグラウンド移行ではプレイを停止します。`RESUME`ではサーバーのSAVと実行権限を確認します。
- 通常GB / MOBILEの`EXIT`は終了確認を表示します。キャンセル時は終了処理へ進まず、ゲームメニューから再開できます。MobileのRuntime異常時は、候補SAVを反映しない旨を説明する既存の確認を使用します。
- `EXIT`でSAVの送信を確認してから実行ロックを解放します。アプリを閉じる前に使用してください。
- 送信失敗や再読み込みで残ったSAVは、同じサーバー・アカウントへのログイン時と通信復旧時に自動再送します。認証の失効時はログイン画面へ戻し、端末内のSAVは保持します。
- 別端末によるSAVの更新を検出した場合は自動上書きを止め、端末内のSAVを保持します。保留中は新しいゲーム開始やROM置換を止めます。競合を手動で解決する画面はこの版では提供しません。
- 右上のゲームメニューから再開、スクリーンショット、`RESET`、`SYNC SAV`、`EXIT`を操作します。メニューを開くと一時停止し、保存を実行します。`SYNC SAV`はゲームを終了せずサーバーに保存します。
- メニューを開くと音声の再生経路を切り離し、再開時には新しい音声キューと進行の基準時刻で続行します。停止前の未再生音声は破棄し、ゲームの状態と2SLOTの通信状態は保持します。再開後の短い音声バッファ待ちは残り、連続プレイ中の遅延蓄積を防止する処理ではありません。
- `RESET`は現在のSAVを同期・保持し、同じROMを再起動します。SGBはSameBootから起動し直します。
- SAVのインポート・エクスポート、フルスクリーン、未完了SAVの操作ボタンは表示しません。

## タッチ操作と配置

`SETTINGS > BUTTON LAYOUT`で十字キー、A/B、SELECT/START、F/Tを編集できます。十字キーの4方向は1つのオブジェクトとして移動・拡大縮小します。
ディスプレイを含む実寸のゲーム画面上でボタンをドラッグして移動します。
画面右上の「調整」でボタンの選択とスケールのスライダーを開き、縦横比を保って拡大・縮小します。
編集時とゲーム実行時は同じ画面配置を使います。横幅360pxの制限と固定の左右余白はなくし、端末の安全領域まで配置できます。
縦画面の配置領域は実際のディスプレイ下端から始まるため、上端まで移動すると余白を約2pxまで詰められます。
以前の配置設定は読み込み時に移行します。
端末の向き、またはブラウザーの縦横比に合わせ、縦画面・横画面の配置を自動で切り替えて編集します。保存した配置はこのブラウザー・アカウントで次回も使用します。
`RESET`は現在の向きの初期配置を復元し、画面右上の「保存」で確定します。

- F / FASTは1→2→3→4→1倍速を切り替えます。倍速中の音声は進行速度に合わせて間引くため、音程も変わります。
- T / TURBOを押しながら連打したいボタンを指定すると、離した後も約67msごとの押下・解放を続けます。もう一度Tを押すと解除します。
- F/Tは初期状態でディスプレイの下に横並びです。PCではF/Tキーを使用し、キー割り当ても変更できます。
- ゲーム画面とゲームメニューでは、文字選択・長押しメニュー・ピンチ拡大を抑止します。iOSの虫眼鏡を含むOS固有の表示は実機でも確認してください。

SAVの送信要求は送信前に記録します。応答が失われた要求のID・revision・内容を保持し、
再接続時はサーバーのrevisionとSHA-256を照合します。SAVとROMは接続先・サーバー区分・
ユーザーIDで分離し、同じアカウントの複数タブはWeb Locksで排他します。
端末の強制終了では最後の端末保存以降の進行が失われる場合があります。
ブラウザーのサイトデータ消去でROM・未送信SAVも削除されます。

タッチ入力、キーボード、標準マッピングのGamepad APIに対応します。
`SETTINGS`でキー、音量、描画を設定できます。設定とスクリーンショットもアカウントごとに保存します。
ゲーム画面は縦横それぞれで表示領域に収まり、十字キーとA/Bの下にSELECT/STARTを配置します。
ゲーム中のテキスト選択、長押しメニュー、タッチ操作によるページスクロール・拡大を抑止します。

SGB対応フラグを持つGB ROMは、既存Runtimeと同じ機種判定でSGB2として実行します。
CGB対応ROMはCGBを優先します。既存のSameBootで起動し、SGBのパレット命令を処理します。
通常は160×144で表示し、ゲームが専用枠を送信した場合に256×224へ切り替えます。
起動時のプレゼンテーションは既存版と同じく音声・映像を抑制します。

## ランタイムのビルドと検証

同梱の`runtime/gb.js`と`runtime/gb.wasm`は、既存Runtimeと同じ、リポジトリ内の
SameBoy Coreから作成しています。Emscripten 4.0.20を有効にし、ルートで再生成します。

```sh
bash PWAClient/tools/build_runtime.sh
bash PWAClient/tools/build_mobile_runtime.sh
npm --prefix PWAClient test
python3 -m unittest discover -s PWAClient/tools/tests -v
```

ビルドにはEmscriptenとPython 3が必要です。テストにはNode.js 22以降が必要です。
WebAssemblyの再生成で汎用アイコンのPNGも生成します。独自ブリッジは`runtime/gb_bridge.c`、
本体は`runtimes/gb/third_party/SameBoy/Core/`にあります。ゲームROMやメーカーの起動ROMは同梱しません。
SGBの起動データは既存の`runtimes/gb/assets/bootroms/sgb2_boot.bin`からSHA-256を確認して埋め込みます。
画面・音声の検証には独自の合成ROMを使います。

PWA独自部分はGPL-3.0-or-later、SameBoyはMIT、libmobileはLGPL-3.0-or-laterです。原文は`LICENSE.txt`、`SameBoy-LICENSE.txt`、`libmobile-LICENSE.txt`を参照してください。
配備・版管理のPythonツールはAGPL-3.0-or-laterで、tools内に原文を同梱しています。

## MOBILE MODE

`PLAY GAME > MOBILE MODE`からGB / GBCの登録枠とサーバーが公開するSCENARIOを選び、必要なら「ROMファイルを選択」で同じROMを端末へ用意してSTARTします。ROMはサーバーへアップロードしません。対応パッケージがないROMは開始できません。

通常GBとは別のWASMで、Desktopと同じlibmobile、シリアルブリッジ、仮想DNS / HTTP Route Engineを使います。認証済み`/mobile-scenarios`、`/mobile-sessions`、runtime contract v2（capability 2 / 3）とSAV APIを使用します。資材のサイズ、SHA-256、パッケージとリリースの紐付けをJavaScriptとCで検証します。実行資材はメモリ上のみで扱い、Service Worker等へ保存しません。WebSocketやブラウザーからの外部TCP接続は不要です。

Fast / Turboは非表示・無効です。タッチ、キーボード、Gamepadの入力と、メニューの一時停止・再開、SCREENSHOT、RESETはGB MODEと共通です。メニューを閉じると音声キューを作り直します。バックグラウンドへの移行・通信切断では停止し、再開前に元のセッションと権限を確認します。

MOBILE MODEを開くと、最後に起動に成功したROMをプリセットにします。通常GBの前回ROMとは別に、接続先・アカウントごとに記憶します。選択しただけのROMや起動に失敗したROMで前回値を上書きしません。ROMが別枠へ移動した場合はhashで追跡し、削除・置換された場合は現在のGB枠へ戻します。シナリオの選択は従来どおりサーバーの初期値を使用します。

**MOBILE MODEのSAVは正常なEXIT時だけ同期します。** 実行中・メニューを開いたときのサーバー送信は行わず、SYNC SAVボタンを無効にします。元のMobileのgame sessionとfencing tokenを保持してheartbeatし、EXIT時は最終SAVを端末へ記録し、そのスナップショットを送信してから`complete`します。送信や完了の応答が失われても同じ要求とhashで照合・再試行します。完了待ちの最終SAVを再開・RESETで変更しません。

正常なEXIT前のタブ再読み込み・強制終了・アダプター処理異常では、その回の候補SAVをサーバーへ送信しません。次の起動時にcancelを試み、未確定の端末ドラフトを破棄します。サーバーに残る前回確定SAVを使用してください。正常なEXITの送信途中で権限が失効した場合は候補SAVを保持してエラーにし、LOCAL_CLIENTの新しいロックで強制送信しません。期限失効した最終SAVの自動移行・手動救済UIはありません。

アダプター契約・WASM・SAVのテストは`PWAClient/tests/mobile-*.test.js`、ローカルAPIとの接続試験は`scripts/test_pwa_mobile.py`を使用します。実行資材は既存のServer配信パッケージを使用します。

## GB ROOM（Host / Remote）

画面遷移はC Clientと同じ構成です。`CREATE ROOM`は種類選択画面へ進み、`LINK CABLE ROOM`を押すと作成します。`N64 ROOM`はPWAでは未対応のため無効です。`JOIN ROOM`は5桁のROOM CODE入力とSAVE DATA NOTICEの画面へ進み、参加後に共通の待機画面へ移ります。種類選択やコード入力の時点では部屋を作成しません。

待機画面ではROOM CODE、USER1 / USER2、各ユーザーのGB SLOT、SAVE OFF / ON、READY、CHAT LOG / INPUTを表示します。自分のROM / SAV枠だけを選択でき、SAVE設定はUSER1（Host）だけが変更できます。SAVE OFFはBattle（保存しない）、SAVE ONはTrade（正常終了時に両SAVを確定）です。開始前はREADYを再度押すと解除できます。ROM枠を変更すると自分のREADYを解除し、SAVE設定を変更するとサーバーが両者のREADYを解除します。チャットは160文字までで、EnterまたはSENDで送信します。BACK / Escでメインへ戻り、待機中のROOMは退出します。入力中のチャットはEscで編集を終了し、再度Escで退出します。

Desktopが作成したLink Cable ROOMにも同じJOIN画面から参加します。RemoteはGBコアを実行せず、Hostの映像・音声を受信し、入力を送信します。Fast / Turboは非表示・無効です。

`CREATE ROOM`でPWAをHostにできます。両者が選ぶROMをHostの`ROM REGISTER`に登録し、ROMファイルを端末へ用意してください。相手のROMをサーバーからダウンロードする機能ではありません。HostがBattle / Tradeを選び、両者がREADYになると2つのGBコアと既存Link Engineを専用Workerで実行します。H.264 VideoEncoderの実出力を開始前に確認し、非対応の場合はHostの開始を拒否します。

同一originのWebSocket Gatewayを別途用意する必要があります。`index.html`の`integral-room-gateway`は既定で`/gb-room-relay`です。既存APIのBearer認証・preflight・Runtime ABI照合・relay ticketをそのまま使い、チケットの接続先/transportとGateway設定が一致することも確認します。

ROOMのメニュー中は入力を解除しますが、Hostのゲームは進行します。バックグラウンドや画面ロックでは通信と音声を止めます。復帰したら`RECONNECT`を押してください。既存サーバーの復旧期限は25秒で、再接続しても延長しません。Remoteはリロード後に現在のROOMへ復帰できます。Hostは2つの実行状態を同じページ内に保持する必要があり、リロード・強制終了後は復元せず新しいROOMを作ります。

終了はHostのメニューの`FINISH ROOM`で行います。BattleではSAVを更新しません。TradeではHostとRemoteの終了結果が揃い、サーバーが両方のSAVの確定を報告したときだけ完了表示します。応答を確認できない場合はページを開いたまま`FINISH ROOM`で同じ結果の確認を再試行します。`EXIT ROOM`は未完了Tradeのキャンセルです。Remoteで相手のROM/SAVを受け取りません。Hostが取得した相手SAV・終了候補もメモリー内だけで扱い、通常GB MODEのSAV保存や未送信journalには入れません。

H.264のVideoDecoderに非対応のブラウザーではRemoteの開始を拒否します。HostもVideoEncoderの実出力を確認し、非対応なら開始を拒否します。APIの存在だけで端末対応を保証しません。iPhone/iPadのSafari・ホーム画面PWA、Android実機でのメモリー、発熱、画面ロック、長時間動作は端末ごとに確認が必要です。

### Gatewayの起動

GatewayはServerとは別のプロセスとして起動します。任意依存`websockets>=15,<16`が必要です。

```sh
python3 -m pip install '.[room-gateway]'
# ローカル検証用。API/Relay側も127.0.0.1:25165のplain設定に揃える。
PYTHONPATH=src python3 -m integral_emulator.gb_room_gateway \
  --listen 127.0.0.1 --port 25166 \
  --relay-host 127.0.0.1 --relay-port 25165 --relay-transport plain \
  --origin http://127.0.0.1:8080 --path /WAKABA/gb-room-relay
```

ブラウザーからの接続先は固定のGatewayで、利用者がTCP転送先を指定する機能はありません。Originを完全一致で許可し、GBのhost/remote handshakeと各方向のフレームを検証します。ticketの発行・一回性・期限・manifest/role/scopeの検証は既存API/Relayが担当します。

本番では同一originのHTTPS/WSSを使用します。非loopbackでGatewayを直接listenする場合は`--cert-file`と`--key-file`が必須です。loopbackのGatewayをリバースプロキシで公開する場合も外側はWSSにしてください。上流RelayがTLSなら`--relay-transport tls`と実際の証明書名に一致する`--relay-host`を指定します。必要に応じて`--ca-file`でCAを指定し、証明書検証は無効化しません。plain上流はloopback限定です。

既定値は同時接続64、IP単位8、idle timeout 20秒、write timeout 5秒です。`--max-connections`、`--max-per-ip`、`--idle-timeout`、`--write-timeout`で変更できます。WebSocketメッセージは最大64 KiB、受信queue上限4で、送受信のbackpressureと接続期限を維持します。

### 接続試験

合成ROMだけで、独立PWA配信・既存API・Media Relay・Gatewayと実クライアントを接続します。

```sh
PYTHONPATH=src python3 scripts/test_gb_room_pwa.py --help
PYTHONPATH=src python3 scripts/test_gb_room_pwa_host.py --help
PYTHONPATH=src python3 scripts/test_pwa_mobile.py --help
```

各コマンドにはPlaywrightと`--output`が必要です。`--output`は新しい非公開フォルダーを指定してください。生成したテストアカウント・設定・APIデータはWebへ公開しません。Trade試験では両SAVのrevision/hashとFINISHEDを確認し、キャンセル・切断・不一致の場合はSAVが確定されないことを確認します。

GB/Mobile/ROOMのRTCはServer UTCを基準に管理します。RTC規約と実機確認項目は[RTC管理規約](../docs/RTC_MANAGEMENT.md)を参照してください。申告Client版は0.5.0-betaです。

0.2.3の通常プレイ中の時刻同期は、最後に正常取得したServer UTCと単調時計で進行を続けながら実行します。3回の測定は採用時点までの経過時間を反映して比較するため、通信待ち中のゲーム進行を逆行と誤認しません。時刻取得の通信失敗・5xx・古い標本は、信頼できる既存の時計を保持して5秒後から再試行します。正常同期後は従来どおり1分間隔です。

通信誤差を超える2秒以下の後退標本は破棄し、2秒を超える逆行、端末時計と単調時計の不整合、不正なRTCポリシー等では保護停止します。初回・ゲーム開始・手動再開は正常な同期を必須とします。認証、実行権限、ROOM/MOBILE通信、SAVのrevision/hash/fencingの確認条件は継続し、それらの失敗時の停止は今回変更しません。

0.2.3はNode 105件とPython 399件（対象外4件）が通過しました。MacのChrome / WebKitでGB 1／2 SLOTとN64、WebKitでMOBILE MODEを実行しながら`/time`だけに遅延・503・古い標本を注入し、フレーム進行の継続と自動復旧を確認しています。5秒の逆行では保護停止・SAV送信なし、その後の正常な同期では同じゲームを再開できることも確認しました。iPhone実機・長時間動作は未確認です。

0.2.4ではGB MODE / MOBILE MODEのRESUME時にAudioWorkletNodeだけでなくAudioContext・GainNodeも作り直し、EXIT時には音声基盤を閉じて次のROMへ持ち越しません。再作成では実行中のGBコアと同じサンプルレートを指定し、1／2 SLOTのゲーム状態・選択画面・リンク状態を保持します。タップ内で音声を有効化してからモジュール読み込みや認証・SAV確認を待ち、音声準備に失敗した場合も再試行できます。MOBILE起動時には、そのタップで準備した音声基盤を保持して契約とGBコアを初期化します。

0.2.4はNode 106件とPython 399件（対象外4件）が通過しました。MacのChrome / WebKitでGB 1／2 SLOTの音声基盤をそれぞれ3回交換し、コア・RAM・起動回数・リンク状態・サンプルレートの保持、音声初期化失敗からの再試行、EXIT後の別ROM起動を確認しています。WebKitでMOBILE MODEの起動・再開・SAV同期・正常終了も確認しました。iPhone実機の遅延改善と長時間の音声品質は未確認です。

旧資材を公開先から除く移行では、builderへ`--remove-asset 相対パス`を対象ごとに明示します。削除予定の資材もchecksum検証・バックアップ・切り戻しの対象です。

## N64 MODE（0.1.6）

`PLAY GAME > N64 MODE`で登録済みのN64 ROMを選びます。端末にファイルがない場合は「ROMファイルを選択」で登録時と同じSHA-256の`.z64 / .n64 / .v64`を用意します。新規登録もROM REGISTERから可能です（最大64 MiB）。ROM本体はIndexedDBに保存し、サーバーへアップロードしません。

TRANSFER PAKを開くと1P〜4Pそれぞれへ登録済みGB / GBCのROM・SAVを接続できます。同じ登録枠の重複は許可しません。同じROMを複数ポートへ使う場合は、SAVを分離するため別々の枠へ登録してください。N64カートリッジとすべての接続GBの実行ロックを、既存APIの`N64_RUNTIME_CLIENT`でまとめて取得します。前回正常に起動した組み合わせも記憶します。

エミュレーションは端末のブラウザーで実行します。Mupen64Plus-Next + GLideN64 + HLE、cached interpreter、WebGL2、640×480、描画バッファ保持あり、CopyColorFromRDRAM=Falseです。ParaLLElは使用しません。WASMはN64を開始したときだけ専用iframeへ読み込み、RESETではSAVを維持して新しいWASMで起動し直し、EXITではiframeと音声を破棄します。音声はSTART/RESUMEのタップで先に有効化します。

タッチでは十字、スティック、A/B、C4方向、L/R/Z、STARTを使えます。キーボードはJ=A、K=B、Enter=START、Space=Z、Q=L、E=R、矢印=十字、WASD=スティック、U/I/O/L=C左/上/右/下です。ゲーム画面内へフォーカスした場合も同じ割り当てで、Escでゲームメニューを開けます。標準Gamepad APIは接続順に1〜4Pへ割り当て、左スティック・十字・A/B・L/R・左トリガー/Z・START・右スティック/Cに対応します。N64タッチ配置は縦横それぞれの固定配置で、GBの配置編集・キー設定は独立しています。

ゲームメニューからSCREENSHOT、RESET、SYNC SAV、EXITを操作します。カートリッジSAVとGB SAVは既存のrevision/hash/fencing検証・復旧ジャーナルを通してサーバーと同期します。libretroの結合`.srm`をそのまま送らず、Desktopと同じカートリッジ`.sav`と個別のGBバッテリーへ戻します。MBC3の48 byte RTC末尾を取り扱い、halt/carryと9 bitの日数を保持します。コントローラーパックはアカウント・N64登録SAVごとに端末へ保存します。別端末とのコントローラーパック共有は行いません。

N64のビルドはGB用SDKと独立しています。既存SDKを切り替えず、固定Emscripten 3.1.74を専用作業領域へ用意します。利用可能な同版SDKがあれば`N64_EMSDK=/absolute/path/to/emsdk`で指定できます。

```sh
bash PWAClient/tools/build_n64_runtime.sh
python3 PWAClient/tools/n64/test_rtc.py
npm --prefix PWAClient test
PYTHONPATH=src python3 PWAClient/tools/test_n64.py --output dist/n64-acceptance \
  --browser webkit --playwright /absolute/path/to/playwright/index.mjs \
  --browsers /absolute/path/to/playwright/browsers
```

統合試験はINTEGRALのチェックアウト内で実行します。変更していないローカルAPI、新規の一時アカウント、独自のN64/GB合成ROMだけを使用し、ROM登録、実PIF入力・描画、EEPROM/4ポートTransfer Pak/RTC、SAV同期、RESET、EXIT、再読み込み復旧を検証します。既存ROMでの60秒起動試験は`--real-rom /absolute/local/game.z64`を追加します。ROMのダウンロードは行いません。検証結果・ROM/SAVはGit管理対象外の出力先に残します。

iPhone/Safari・ホーム画面PWA、長時間の音声品質、既存のゲームSAVを用いたTransfer Pakの各ゲーム操作は、実機での追加確認が必要です。互換性はMupenのHLE実装に従い、今回N64 ROOMや新たなRSP-LLE方式は追加していません。


0.2.2で旧0.1.6のN64機能を復元しました。GB/Mobile/ROOMのRTCとログイン画面の更新ボタンは0.2系の実装を維持します。N64の時刻もServer UTCのClock Providerから供給し、Transfer Pakの不足・不正なRTCを自動初期化しません。

0.2.2のローカル検証では、MacのChrome / WebKitで合成ROMによる起動・描画・全タッチボタン・スティック・キーボード・Gamepad・4ポートTransfer Pak・SAV同期・RESET・EXIT・再読み込み復旧・GBへの切り替えを確認しました。両ブラウザーでログイン画面の更新処理も確認しています。Node 96件、Python 399件（対象外4件）、配布WASMと同じソースのMBC3 HALT・ラッチ・日数桁上がりのC試験も通過しています。iPhone実機や長時間の音声品質は未確認です。


## 0.2.5: N64診断ログ

N64を起動すると、5秒間隔の状態、入力、音声状態/予約量、WebGL状態、WASM標準出力/標準エラー、例外の元stackを端末内に記録します。WASMは0.2.4と同一で、ROM/SAV本体や認証情報をログへ含めず、サーバーへ自動送信しません。詳細なnative CPU/RSP/RDP/VIカウンターは製品用WASMに未実装のため取得せず、JSONのcapabilitiesで区別します。frameはfrontend計数です。

- ゲーム画面の「記録」: pause/resumeせずフリーズ時点を記録・保存。メニューを開く操作による一時停止とは分けて記録します。
- N64のGAME MENU: 「診断ログを保存」「診断ログをダウンロード」「保存した診断ログ」。SAV同期とは独立しています。
- SETTINGSまたはログイン画面の「N64 診断ログ」: 再読み込み/再起動後も、端末に保存した試行を選んでJSON取得・削除できます。
- 記録ON/OFFはログ画面で変更でき、次回N64起動から反映します。RESETは別試行として元の試行IDへ関連付けます。

保存先は専用IndexedDB integral-n64-diagnostics-v1。既存のROM/SAV用DBは変更しません。通常はWorkerが1秒ごとにcommitし、2秒ごとのWorker heartbeatにメインスレッドの最終応答を記録。クラッシュ/強制終了前にcommit済みのログは残りますが、未保存の末尾やOSによるストレージ消去まで保証するものではありません。終了が確認できない試行は「終了未確認」と表示します。

各試行は最大2MiB/5,000イベントの循環保存、古い試行は原則10件まで。省略数はJSONへ残します。操作中にログ保存が失敗してもゲームやSAV同期を診断機能から停止させません。SafariでDLが始まらない場合、表示された「JSONをダウンロード」リンクを押してください。元の例外stack、実Runtimeのhash/commit/設定、停止/背景移行の理由を保存します。画像の定期取得・WASM内メモリーガード・描画設定変更は行いません。

## 0.2.6: N64描画経路の計測

N64用WASMを固定ソース・Emscripten 3.1.74で再ビルドし、描画経路の16カウンターを追加しました。記録ONの起動だけ有効になり、従来の5秒間隔と「記録」操作でJSONへ保存します。更新後はSettingsの版数0.2.6を確認してからN64を起動してください。ゲームの操作と、異常後の記録・保存・ダウンロード手順は0.2.5と同じです。

`snapshot.detail.video.counters`に累計、`videoProgress.interval`に前回採取からの差分と毎秒値、`videoProgress.inFlight`に開始と復帰の差を記録します。

| カウンター | 意味 |
| --- | --- |
| `gfxTasks` / `audioTasks` | MupenのRSP実行入口で確認したタスク種別1 / 2の呼出数 |
| `dlistDispatch` / `rdpDispatch` | HLEからDListを渡した回数 / HLEまたはCPUからRDPリストを渡した回数 |
| `glideDlistEntered` / `glideDlistReturned` | GLideN64のDList処理への進入 / 復帰 |
| `glideRdpEntered` / `glideRdpReturned` | GLideN64の直接RDPリスト処理への進入 / 復帰 |
| `viEntered` / `viReturned` | GLideN64のVI画面更新処理への進入 / 復帰 |
| `drawEntered` / `drawReturned` | GLideN64の三角形・矩形・線の描画処理への進入 / 復帰 |
| `swapEntered` / `swapReturned` | GLideN64のバッファ交換処理への進入 / 復帰 |
| `frontendNewFrames` / `frontendDuplicateFrames` | libretroから新しい画面を渡した回数 / 複製を要求した回数 |

単位はタスク・リスト・呼出であり、RSPの個々の命令数ではありません。復帰は早期returnも含み、正しい絵を描いたことを保証しません。画面更新もソフトウェア上の引き渡しまでの計測で、GPU完了・Safariの合成・液晶表示・画素変化の保証ではありません。`pixelPresentationVerified`はfalseです。CPU/RSP/RDP/VIのレジスターやゲームRAMを読む機能は追加していません。

例：frontendのフレーム数とVIが増え、gfxTasksから先が全て止まるならタスク供給側、gfxTasksだけ増えてdispatchが止まるならRSP/HLEへの受け渡し、DList処理が続いてもdraw/swapが止まるなら描画処理以降を調べます。ただし静止画面や正常な早期returnでも似た数値になり、単独で不具合とは判定しません。pause/resumeのイベントも合わせて読みます。

カウンターはホスト側の84バイトの固定領域で、更新時にログ出力・時刻取得・メモリ確保・JS呼出・readPixels・GPU同期を行いません。32bitの周回は差分計算で扱います。640×480、preserveDrawingBuffer、CPU/RSP設定、SAV/RTC/Transfer Pakの仕様は維持しています。ただし計測によるWASM配置や実行タイミングの変化はあり得るため、再現しなくなっただけで修正済みとは判断しません。

## 0.2.7: CPU・描画完了通知の計測

N64診断snapshotへ`cpu`を追加しました。CPU PC、CP0 Status/Cause/EPC/BadVAddr/Count/Compare、SP/RA/GPの上下32bit、MI割込み/マスク、SP/DPの状態と保留イベントを読み取ります。読み取り時にCPUを進めたり、Countを更新したり、割込みを解除したりしません。CPUの一時停止・再開の仕様も維持します。

`cpu.counters`は描画タスク開始/復帰、SP/DP完了イベントの予約/発行、MIへのraise/signal、ゲームによるclear、CPUの一般割込み/その他例外、TLB例外、イベント予約失敗を別計数します。直接RDP経路のようにsignalだけで通知する場合もあり、予約数と通知数が常に1対1とは限りません。

`cpu.history.graphics`に描画/DP関連64件、`irq`にその他の選択した通知64件、`samples`に60 emulated VIごとのPC採取32件を別々に保持します。音声のSP通知や定期VIだけで描画履歴を上書きしません。一般例外はEPC/EXL更新後・例外ベクターへの移動前、TLB例外はBadVAddr更新直後に記録します。CPU割込み受付は全ての一般割込みを数え、個々のMIビットは採取時点の状態であり、そのビット単独が割込み原因だった証明ではありません。

通常の5秒snapshotでは前回以降の残存履歴だけを出力します。「記録」では変化のない描画履歴も含め、各リングの残存履歴を再収録します。全イベントの完全なトレースではなく、特定イベントは種類ごとに1VIあたり最大4件へ間引きます（累計カウンターは別に加算）。リング上書き数は`overwrittenSinceLast`、間引き・選択条件は`historyPolicy`に記載します。DMEMのtaskTypeは現在値で、通知と過去の個別タスクを一意に結び付けるIDではありません。

記録OFFの起動ではCPU計測も無効です。固定約11KiBのホスト領域を使い、ゲームRAM、ROM/SAV本体、画素の連続取得、全命令トレースは追加していません。既存の2MiB循環保存上限は維持するため、計測量に応じ古いイベントは省略されます。再現しなくなった場合も計測によるタイミング変化を考慮し、不具合修正済みとは判断しません。

割込み経路も動作させるオリジナル検証ROMによるローカル試験:

```sh
PYTHONPATH=src python3 PWAClient/tools/test_n64.py --output dist/n64-cpu-test \
  --browser webkit --irq-probe --playwright /absolute/path/to/playwright/index.mjs \
  --browsers /absolute/path/to/playwright/browsers
```

実際の不具合再現は利用者が手動操作し、従来どおりメニューを開く前に「記録」、その後に診断ログをDLしてください。

## 0.2.8: 最初のTLB例外を固定保存

最初のTLB例外を通常のIRQリングから分離し、WASMの専用840バイト領域へ一度だけ保存します。`cpu.firstTlbFault`には例外処理による書換え前の状態、EPC調整後・例外ベクターへ移動した状態、アクセス種別（read/write/instruction-fetch）、対象アドレス、全32 GPRの上下32bit、入口PC/調整後EPCの各前後4命令を記録します。入口PCは実装上、問題の命令の次を指す場合があるため、`incoming.pc`と`vectorEntry.epc`を区別してください。

近傍命令はKSEG0/KSEG1の直接RDRAM範囲だけを境界確認して読みます。対象が未マップ領域、MMIO、ROM等なら`available:false`とし、計測のためのTLB変換やMMIOアクセスは行いません。ゲームRAMの書換え、全メモリダンプ、命令の連続トレースは追加していません。

最初の5秒採取または「記録」時に`first-tlb-fault`イベントを保存し、`session.metadata.firstTlbFault`にも固定します。通常の循環イベントが削除されても、その試行のメタデータから取得できます。再発した例外は累計へ加算しますが、最初の詳細は置き換えません。RESETは新WASM/新試行になるため、その試行の最初から再度記録します。既存DBのスキーマ変更やROM/SAVの移行はありません。

取得は従来どおり、異常時にメニューを開く前に「記録」、その後に診断ログをDLします。WASM内の未採取情報は、ブラウザがJSへ戻らず終了した場合までは保存を保証しません。

2回のTLB例外（0番地のloadとstore）を起こし、例外後も動くオリジナル検証ROMの試験:

```sh
PYTHONPATH=src python3 PWAClient/tools/test_n64.py --output dist/n64-first-fault-test \
  --browser webkit --tlb-probe --playwright /absolute/path/to/playwright/index.mjs \
  --browsers /absolute/path/to/playwright/browsers
```

## 0.2.9: 停止前のステートを60fごとに保存・再生

「N64 診断ログ」で「60fごとにステート記録（直近10回）」をONにし、N64を新しく起動してください。既定はOFFで、変更は次回起動からです。0.2.9ではログも同時にONになります。開発版999.0.0以降では両設定は独立しています。実行したコアの60 VIごとにステートを保存し、直近10回を端末内に保持します（NTSCで約10秒）。古いJSONログからステートを復元することはできません。

異常を見たら、ゲーム画面の「記録」を押してください。ゲームを一時停止せず、ステート履歴を固定して上書きを止めます。最初のTLB例外でも自動で履歴を固定しますが、TLB例外が全て不具合とは限りません。固定後もゲームと通常のログ記録は続きます。再度ステート記録するにはRESETまたは起動し直してください。JSへ戻らない停止でもWorkerが既に保存した分は残りますが、未送信の状態やOSによる保存領域の消去は保証しません。

メニュー → 保存した診断ログで、試行とステートのフレームを選び「再現データをダウンロード」を押します。1つの`.n64repro`に選択したステート、N64/Transfer PakのSAV・コントローラーパック、入力履歴、時刻、設定、実行ファイルのSHA-256、診断JSONをまとめます。ROMファイルやログイン情報は含めませんが、ゲームRAM・ゲーム中のデータ・SAV内容を含みます。自動アップロードせず、Git/配信ソースにも含めません。別の時点が必要なら、残した10件から選び直して書き出せます。

端末内では専用のIndexedDBへgzip圧縮して保存します。圧縮・書込みは専用Workerで1件ずつ行い、処理が追いつかなければ次の採取を見送り、`checkpoint-skipped`をログに残します。保存中の経過フレーム・所要時間、圧縮後のサイズも記録します。各試行10件、試行数10件、全体192MiBを上限に古いデータを削除し、容量不足時はステート記録だけを止めます。保存が一度に大量のメモリーを使うため、iPhone実機での保存時間・発熱・再現性への影響は次の試行で確認してください。

### ローカルで同じRuntimeへ復元

このリリースのソースを使って、リポジトリのルートから実行します。

```sh
python3 PWAClient/tools/replay_n64.py
```

`http://127.0.0.1:8091/`を開き、`.n64repro`と元と同じN64 ROMを選択します。Transfer Pakを使った試行では、同じGB ROMもまとめて選択してください。「復元（停止状態）」→「再開」で、保持中の入力と保存後の入力変更をコアのフレーム境界に反映します。手動操作、一時停止、検証ログDLも可能です。ROMのSHA-256、JS/WASMのSHA-256、コア設定が異なる場合は再生を拒否します。入力履歴が欠落した場合や強制終了で末尾を確認できない場合は、「保存後の入力も再生」を外して、ステートだけを復元して手動操作できます。

サーバーはloopback限定・読み取り専用で、認証、既存APIへの接続、SAV同期を行いません。ROMはブラウザーのファイル選択から読み込み、サーバーへ送信しません。元の`.state`を取り出す機能もあります。独立した`investigation/mupen64plus-next-webgl`の別debug/releaseビルドへの読込み互換性、Transfer Pakの初期化の差分は未確認です。最初の再現試験はこの同一Runtimeのページで行ってください。

ステートはゲストのCPU/RAM等を復元しますが、WASMのネイティブヒープ全体、アロケーター、GLideN64の全キャッシュ、WebGL/GPU/ブラウザーの内部状態、元の通信や休止時間までは復元しません。入力のフレーム位置とRTCの保存時刻を引き継いでも、同じ異常の再発を保証するものではありません。再現しなかった場合も、これらの状態や計測によるタイミング変化を原因候補から除外しないでください。

### 合成ROMによる自動検証

```sh
npm --prefix PWAClient test
PYTHONPATH=src python3 PWAClient/tools/test_n64.py --output dist/n64-checkpoint-test \
  --browser webkit --checkpoint-probe --playwright /absolute/path/to/playwright/index.mjs \
  --browsers /absolute/path/to/playwright/browsers
node PWAClient/tests/n64-replay-browser.mjs \
  /absolute/path/to/playwright/index.mjs /absolute/path/to/playwright/browsers \
  dist/n64-checkpoint-test dist/n64-checkpoint-replay webkit
```

`--tlb-probe --checkpoint-probe`では、最初の例外の前のステートを保持し、その後の上書きが止まることを検証します。自動試験で市販ROMは起動しません。


## 開発版999.0.0: GLideN64 stage2

開発版の配信先は `https://kanachan.mydns.jp/integral-emulator_pwa_dev/` です。通常版 `/integral_emulator_pwa/`（0.2.4）とは別に更新します。

固定コア `4a3925d2861f17719586dffb178c1dd5339d3a68` に、調査環境stage2と同じ7件（4d297aa、4abd459、7462429、47473c2、0f61a13、068a5ff、e410f16）を適用しています。7f2a9c7は含めません。パッチ原本、適用順、e410f16のRDRAMSize境界調整は `tools/n64/gliden64-backports/` に収録。ReadPixelsフォールバック、640×480、描画バッファ保持、ビルドフラグ、ステート形式は従来どおりです。実際の適用ファイルSHA-256は `runtime/n64/provenance.json` の `gliden64_backports` に記録します。

「N64 診断ログ」（ログイン画面・SETTINGS・ゲームメニュー）で、ログと60fごとのステート保存を**別々にON/OFF**にできます。変更は次回N64起動またはRESETから反映し、端末に記憶します。ログの既定ON／ステートの既定OFFを維持します。両方OFFなら記録Workerとnative計測を起動しません。ステートのみONでは60 VI採取・例外前固定のためnativeカウンターを動かしますが、診断JSONイベントの定期収集は行いません。入力履歴・ROM識別hash・設定は再現データに必要なステート付帯情報として保存します。

ステートだけをONにした試行は一覧に「ステートのみ」と表示します。JSONログDLは無効ですが、再現データDLと終了後の削除が可能です。停止を見つけたら「記録」で履歴を固定してください。ON/OFF変更で既存の記録は削除しません。自動採取は圧縮・書込み中には見送るため、端末の負荷によって60f間隔に欠落が生じる場合があります。

999.0.0の再現データは、**999.0.0に対応するこのPWAソース**の `tools/replay_n64.py` で復元してください。調査環境の固定0.2.9参照ランタイムとはWASMが異なるため、互換性チェックにより拒否されます。古いステートと新しいRuntimeを混ぜて比較しないでください。

開発用パッケージの作成は次のとおりです（通常版への誤配備を拒否します）。

```sh
python3 PWAClient/tools/version.py
python3 PWAClient/tools/build_release.py --development \
  --public-path /integral-emulator_pwa_dev/ --previous /path/to/dev-current.json \
  --output dist/pwa-dev-release
```

合成ROM試験の `--recording-only` は設定の独立性・次回起動・永続化・記録停止を確認します。`--log-off` と `--checkpoint-probe` の有無で4通りを試せます。従来のオプション無し／checkpoint試験も維持しています。

## 開発版999.0.1: WASMメモリ設定A〜F

N64モードの起動前画面にある「N64 診断ログ」から、WASMメモリ設定を選択します。ログイン画面・SETTINGS・ゲームメニューの同じ画面でも変更できます。

| 設定 | INITIAL_MEMORY | STACK_SIZE | ALLOW_MEMORY_GROWTH |
| --- | ---: | ---: | ---: |
| A（既定・999.0.0相当） | 512 MiB | 128 MiB | 1 |
| B | 512 MiB | 128 MiB | 0 |
| C | 512 MiB | 64 MiB | 1 |
| D | 512 MiB | 32 MiB | 1 |
| E | 768 MiB | 128 MiB | 1 |
| F | 768 MiB | 128 MiB | 0 |

INITIAL_MEMORYはWASM線形メモリ全体の初期容量で、STACK_SIZEをその中に含みます。JavaScript、ROMの一時コピー、WebGLや圧縮Workerなどのメモリは別です。GROWTH=1の最大容量は従来の2 GiBで、端末がそこまで割り当てられることを保証するものではありません。GROWTH=0では線形メモリの最大容量も初期容量と同じです。

選択は端末に記憶し、**次回N64起動またはRESET**で新しいWASMインスタンスへ反映します。実行中に選んだだけでは切り替わりません。ログ・ステート保存のON/OFFは引き続き独立しています。実際に使ったprofile、初期容量、現在の線形メモリ容量、ビルド設定とJS/WASMのhashを診断ログ・再現データに保存します。

Aは999.0.0のJS/WASMとSHA-256が一致します。基準版が埋め込んでいたコア表示文字列のsuffixも `memory-baseline.json` で固定しています（この表示suffixはコアの固定コミットIDではありません）。実際のコアは全設定とも4a3925d…のstage2です。B〜Fは同じソース・非メモリ設定のまま、指定の3項目だけを変えてリンクしています。

`tools/build_n64_runtime.sh` は6種類を一度に生成し、`tools/n64/verify_memory.py` でWASMのmemory min/maxとstack pointerの差を検証します。上流MakefileのINITIAL_HEAPという変数名は `-s INITIAL_MEMORY` に渡すための別名で、Emscriptenの別オプションINITIAL_HEAPを指定しているわけではありません。フロントエンドのALLOW_MEMORY_GROWTHをmake引数として渡せるようにしただけで、エミュレーション・描画・ステートの仕様は999.0.0と同じです。

B〜FのRuntimeは選択時に取得・cacheします。初回の設定切替には通信が必要です。全6種類をPWAインストール時に一括取得することはありません。通常版0.2.4の配信・キャッシュは変更しません。再現データの復元ページも記録されたprofileを選び、JS/WASMのhashが一致しない場合は従来どおり拒否します。

今回の合成ROM試験では、A/C/D/Eは起動・描画・ステート保存に成功し、B/Fは起動時OOMになりました。B/Fの指定値は変更せず、メモリ不足の表示・診断記録・実行ロック解放を確認しています。実ROM・iPhoneでの挙動は手動比較してください。

## 開発版999.0.2: 構成EのAsyncify容量比較

N64起動前画面 →「N64 診断ログ」→「N64 比較ランタイム」で選びます。端末に選択を記憶し、次回起動またはRESETで適用します。

| 構成 | ASYNCIFY_STACK_SIZE |
| --- | ---: |
| E（既存） | 8192 bytes / 8 KiB |
| E-AS32 | 32768 bytes / 32 KiB |
| E-AS128 | 131072 bytes / 128 KiB |
| E-AS512 | 524288 bytes / 512 KiB |

現行Eの最終リンク記録は `-s ASYNCIFY_STACK_SIZE=8192` で、生成JSの`Asyncify.StackSize`も8192です。比較版は、同じEの既存オブジェクト・ライブラリ・ソース・ツールチェーンを再利用し、最終リンクのこの1項目だけを変更しています。INITIAL_MEMORY=768MiB、通常のSTACK_SIZE=128MiB、ALLOW_MEMORY_GROWTH=1、最適化、HLE、描画設定はEのままです。

この値はEmscriptenの`Asyncify.StackSize`です。libcoは`emscripten_fiber.c`で別に131072 bytesの領域を確保しています。今回、libcoのfiber用容量は変更していません。通常のCスタック128MiBとも区別してください。容量の変更だけで停止原因が分かったり、修正できたりしたという扱いにはしません。

ログ・ステートのON/OFFは維持します。採用した構成と容量は診断JSONの`runtime.memoryProfile.asyncifyStackSize`および`runtime.build.ASYNCIFY_STACK_SIZE`に入ります。既存Eではbuildの値が8192です。再現データは保存時と同じJS/WASMのhashを持つ構成へ復元します。

追加ランタイムは必要時にダウンロード・cacheし、通常版0.2.4の配信とcacheは変更しません。キャンセルされたシェーダーキャッシュ強制OFF版は今回の配信に含めません。

比較用だけを再リンクする場合:

```sh
# Eを生成した既存のdist/pwa-n64-buildと同じSDKを使う。
source /absolute/path/to/emsdk/emsdk_env.sh
python3 PWAClient/tools/n64/build_asyncify_variants.py --work dist/asyncify-comparison-new
python3 PWAClient/tools/n64/install_asyncify_profiles.py
python3 PWAClient/tools/n64/verify_memory.py
python3 PWAClient/tools/version.py
```

初期状態からの`tools/build_n64_runtime.sh`にも、A〜Fを作った後に同じ比較版を生成する工程を含みます。


### 開発版999.0.3：直近ステートから再走

N64起動前に「N64 診断ログ」で「60fごとにステート記録」をONにして起動します。
ゲームメニューの「直近ステートから再走」で、現在の試行の最後に保存できたステートへ戻れます。
ROM・Transfer Pak ROMと実行中の比較ランタイムを維持し、新しいWASMインスタンスにステート・付随SAV・mempakを復元します。
押したままの入力は解除します。別試行・別ROMのステートは選びません。

診断ログがONの場合、ログID・Worker・ファイル名・連番を維持したまま、再走要求／完了／失敗を同じJSONに追記します。
ステート履歴も同じ試行の直近10回を保持し、再走番号と実フレームを区別します。
再現データの入力列は再走をまたいで混合せず、古い分岐の入力末尾を保証できない場合は不完全と記録します。
再走直後から60f保存を再開します（記録ON/OFFの変更は従来どおり次回起動・RESETから）。

未保存の場合は案内を表示し、WASMを置き換えません。再走に伴う再ログイン・新しいゲームセッションの作成は行わず、既存の認証・SAVロック・通常の同期規則を維持します。
ステートへ巻き戻した後のSAVは通常の自動同期／SYNC SAV／EXITで反映されます。診断ログは既存の保存件数・容量上限を維持します。
ページ全体が応答しない場合や再読み込み後の試行への復帰は対象外です。描画が停止してメニューを操作できる場合に使用してください。

開発版999.0.4では、復元完了までSAV取得を禁止し、復元失敗時に不完全なWASMのSAVが同期されないようにしています。失敗時にも同じログを継続し、同じ保存済みステートから再試行できます。


### 開発版999.0.5：自動ロールバック（iframe方式）

N64起動前の「N64 診断ログ」に「自動ロールバック」を追加しました。既定OFFで端末に記憶し、次回起動・RESETから適用します。ON時は通常のステート記録設定がOFFでも記録を有効化します。詳細ログのON/OFFは独立です。

正常動作中に60VIごと・直近10世代を保存します。WASM例外・abort・WebGL context loss、実行中の10秒間のフレーム停止、描画命令供給が続くのに画面更新が10秒止まる場合に復旧を試みます。単に同じ画面が続く場合や供給のない静止場面は自動ロールバックの根拠にしません。TLB例外は正常なゲーム動作でも発生するため、自動モードでは単独の復旧・保存停止条件にしません。OFF時の従来の診断用TLB履歴固定は維持します。

異常時はSAV取得・ジャーナル更新・同期を保留し、履歴を固定します。新しいiframe/WASMに直近のステートと付随するN64/Transfer Pak SAV・mempakを復元します。同じ障害が安定確認前に再発すれば、固定した候補から1世代ずつ古い状態へ戻ります。連続3回、同じ起動試行で合計10回まで。候補不足・認証/ロック確認失敗では停止します。自動で別セッションを取得したり、認証を省略したりしません。

復旧後は実行中の進行を30秒確認するまで、ステート記録とSAVの取得・同期を止めます。停止・バックグラウンド中の時間は数えません。SAVロックのheartbeatは独立して継続します。安定確認後に通常の記録・同期を再開します。保留中のEXITは確認を表示し、復旧後SAVを送らずに終了できます。段階的ロールバックによりゲームの進行・SAVが巻き戻る仕様です。

画面上に復旧状態・対象フレーム・試行回数・安定確認の残り時間を表示します。詳細ログON時は同じログID・ファイル・連番に `recovery:*` を追記します。旧Runtimeの音声とWebGLを終了し、古い世代の遅い応答を除外します。

設定は `n64-recovery.js` の `RECOVERY_DEFAULTS` / `recoveryConfig` に集約しています。保存世代数・監視時間・安定確認時間・復旧上限を変更可能です。現行ネイティブABIの保存通知は60VI単位のため、保存間隔は60の倍数を指定します。任意のVI単位へ変更する場合は将来ネイティブ側の対応が必要です。圧縮・保存が追い付かない場合は従来どおり採取を見送ります。

監視は1秒ごとに軽量な進行カウンターを読み取り、CPU履歴やフレームバッファを常時採取しません。Runtime読込みは45秒、状態復元は既存の20秒でタイムアウトします。保存workerのflushは10秒、runtime識別情報の取得は15秒で打切ります。

この段階はiframe方式です。N64がメインスレッドへ戻らない場合は監督処理も動かず、自動復旧できません。ブラウザー/OSの強制終了・GPU全体の停止もその場での復旧を保証しません。Worker分離は次工程です。正常稼働の判定はカウンター等による暫定判定であり、ゲームの勝敗・進行内容の正しさまでは判定しません。

合成ROMでの試験は `tools/test_n64.py --recovery-probe`。ログOFFは `--log-off` を併用します。試験用の例外通知とRuntime停止を注入して検証し、製品には試験起動APIを追加しません。

SAV保留への切替がジャーナルのハッシュ計算・書込み待機中に起きた場合も、新たなSAV送信を開始しないよう送信直前に再確認します。異常前に送信開始済みの正常SAVへの応答は、revision・冪等性の整合性を維持するため処理します。


### 開発版999.0.6：N64の終了待機

N64のEXITではSAV同期・サーバー実行ロックの解放後、ログWorker、ステートWorker、AudioContextの終了を待ってからN64起動画面に戻ります。
終了中はSTARTを無効にし、START処理の入口でも終了完了を待ちます。音声の準備も終了中は開始しません。
旧RuntimeのWASM/ROM/Transfer Pak/音声への参照とfactory/proxyを外し、iframeを破棄します。RESET・ステート再走でも旧Runtimeの後処理を待ちます。
終了に失敗した場合は次の起動を止め、再読み込みを案内します。自動でページを再読み込みする機能は追加しません。
WASMビルド、メモリ構成、解像度、自動復旧・SAV保留の仕様は999.0.5を維持します。ブラウザによるメモリ回収の時刻は保証できません。
今回の自動確認は構文・終了待機の単体確認・配布整合性のみ。ROMを起動する動作検証・実機の再起動試験はユーザーが行います。


### 開発版999.0.7：N64コントローラー設定

SETTINGSの「N64 BUTTON LAYOUT」で、実画面と同じ範囲を使って位置とサイズを編集できます。
DPAD・黄色のC BUTTONSは各1オブジェクト、アナログスティック・A・B・L・Z・START・Rは個別オブジェクトです。
ドラッグで移動し、「調整」で対象とスケールを選びます。縦画面・横画面を別々に保存し、GBの配置と分離して記憶します。
Cボタンの十字形とDPADには、GBと同じ中央をつないだデザインを使います。方向間を指で滑らせたときは前の方向を解放します。

「N64 KEY CONFIG」では全ボタンとアナログ上下左右の18項目を変更できます。変更ボタンを選んでキーを押すと保存します。
Escapeで割当を取り消し、RESETでN64の初期割当へ戻します。N64内の重複割当を拒否し、GB KEY CONFIGとは別に保存します。
外部ゲームパッドの割当は従来どおりです。設定はアカウント単位で端末内に保存します。


### 開発版999.0.8：N64 EXIT後のページ再読み込み

N64のEXITではSAV同期（同期保留時は確認済みの破棄）・実行ロック解放後、GET /game/statusでactive=falseを確認します。
ジャーナル削除と999.0.6の終了待機が完了したら、ページを1回再読み込みします。再読み込み待ちの旧ページからSTARTは受け付けません。
既存のsessionStorageのログイン情報で認証し、N64起動画面へ戻ります。前回のROM/Transfer Pak選択と設定を維持し、ROMの自動起動や新しいゲームセッションの作成は行いません。
戻り先は同じアカウント・配信パスに限る15分有効の1回限りの目印で、ROM/SAV/認証情報を含みません。認証切れの場合はログインが必要です。
SAV同期・終了状態確認・終了待機に失敗した場合は自動再読み込みを行いません。GB/MOBILE/ROOMのEXITには追加しません。
WASMやメモリ・描画設定は999.0.7から変更していません。今回もROMを起動する実機検証はユーザーが行います。


### 開発版999.0.9：ゲーム描画に基づく復旧確認と正常履歴の保護

VI・swap・frontend frameの更新と、ゲームから供給された描画タスク/GLideN64での処理完了を分けます。前者だけが進んでも復旧成功とはしません。ステートを読み込んだ直後は「読込み完了・描画再開確認中」と表示します。

復元後に新しいゲーム描画の供給・処理完了・画面への受渡しを確認し、その後の30秒の安定確認を通過するまでSAV同期とステート記録を保留します。10秒の実行時間内に再開を確認できなければ復旧未確認として古い候補へ進みます。手動で試して失敗した最新ステートは、続く自動復旧で再度選ばず、その次の世代を使います。回数上限・認証・SAVロックは従来どおり維持します。

正常動作中にTLB例外数の増加を観測した場合は、直ちにステート更新とSAV同期を一時保護します。ゲーム描画が続くことを確認できれば解除し、例外後に描画供給が10秒再開しない場合に自動復旧します。TLB例外単独で即座に再起動せず、CPU例外のない静止場面も自動復旧の根拠にしません。保存の直前にも軽量なCPU/描画カウンターを確認し、疑わしい状態で正常時の10世代を上書きしないようにします。命令履歴やフレームバッファの常時採取は増やしません。

これは描画命令の再開確認であり、画面内容やゲームの勝敗の正しさを保証するものではありません。正常な保存がすでに失われている場合は、SAVを保留したまま停止します。過去に保存された不健全なステートを正常な状態へ変換する機能ではありません。

`tools/test_n64.py --recovery-health` は合成ROMと監視値の制御により、実報告と同じ「ゲーム描画0・VI/swapだけ進行」の条件、保存履歴保護、未確認時のSAV保留、古い候補への切替、実描画再開後の解除を検証します。詳細ログOFFは `--log-off` を併用します。既存の `--recovery-probe`、通常動作試験は維持します。

### 開発版999.0.11: Pure Interpreterの比較

起動前画面またはゲームメニューの「N64 診断ログ」で、**N64 CPU → Pure Interpreter（比較用）** を選択します。既定は従来のCached Interpreter。選択は端末に記憶し、次回STARTまたはRESETから適用します。ゲーム実行中の選択変更は進行中のCPUを切り替えません。「直近ステートから再走」と自動復旧は、その試行の起動時CPUを維持します。

A〜F / E-AS32・128・512のメモリ設定と独立して選べます。同梱コアの `mupen64plus-cpucore = pure_interpreter` を起動前に設定し、実際のcore optionが一致することを確認します。双方のCPU実装は既存WASMに含まれており、ネイティブソース・WASM・メモリ/Asyncify・GLideN64・音声・ステート形式は変更しません。Pure Interpreterの速度はCached Interpreterより低下する場合があります。

診断JSONの `session.metadata.runtime.cpuBackend` と `settings.cpu`、`runtime:load`、`runtime:ready.effectiveOptions.mupen64plus-cpucore`、snapshotの `cpuBackend` で選択を確認できます。checkpointには実効core optionsを含め、CPUが一致しない状態のimportを拒否します。Runtime識別情報のCPU欄は今回の起動設定を表し、WASMのSHA-256は同じメモリ構成のCached/Pureで共通です。

自作合成ROMによる選択・実描画・10世代ステート・同じCPUでの再走・ログ継続・RESETでのCPU切替試験:

```sh
PYTHONPATH=src python3 PWAClient/tools/test_n64.py \
  --output dist/n64-pure-test --playwright /path/to/playwright/index.mjs \
  --browsers /path/to/playwright-browsers --browser webkit \
  --memory-profile A --cpu-backend pure_interpreter --recording-only --checkpoint-probe
```

供給停止の推定条件を広げる変更は今回行いません。Pureへの切替で商用ROMの停止が解消するかは実機比較で確認が必要です。


### 開発版999.0.10：Cボタンの丸型デザイン

Cボタンを上下左右の黄色い丸4個に変更し、中央と四隅を空白にします。配置・サイズ編集では引き続き4個で1オブジェクトです。
SETTINGSのGB BUTTON LAYOUT / N64 BUTTON LAYOUTを同じ行に配置し、その下にGB KEY CONFIG / N64 KEY CONFIGを並べます。狭い画面でも各ペアを横並びに表示します。
保存したレイアウトやキー割当、入力方式は維持します。
