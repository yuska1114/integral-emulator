# RTC管理規約と改修記録

対象: Server 0.4.1-beta / C Client 0.5.0-beta以降（RTC対応版） / PWA申告版 0.5.0-beta。
実装基点: main `188d3c9`。
PWA資材自体の版は独立した版管理を維持する。RTC導入時は0.2.0、バックグラウンド同期の改善版は0.2.3。

## 規約

- RTCレジスタの値はゲームが所有する。UTCをレジスタへ代入して時計を合わせる処理は行わない。
- ログイン後はServer `/time`のUTC、Desktop LOCAL MODEは端末UTCを起点とする。
- UTCアンカーとmonotonic clockの差から現在時刻を得る。エミュレーション速度、描画、音声同期を時計にしない。
- RTC値を更新したUTC秒をSAVの既存タイムスタンプ欄へ一緒に保存する。保存時刻だけ差し替えない。
- 起動時は保存済みアンカーからの経過分を一度だけ反映する。保存・起動を反復しても加算量を変えない。
- メニュー停止・バックグラウンド・電源OFF期間も進行する。カートリッジのHALT期間は進行せず、解除時にも加算しない。
- ラッチ済み値は次のラッチまで維持する。ゲームのレジスタ書き込み前に、それまでの経過分を反映する。
- MBC3/MBC30の日数9bit、512日オーバーフロー、HALTを維持する。
- 既に発生した時計のずれは修復しない。RAM・時計値を初期化して帳尻を合わせない。

## 時刻供給

`runtimes/common/rtc_clock.h`はUTCマイクロ秒とmonotonicマイクロ秒の組を保持する。
macOSは`mach_continuous_time`、Linuxは`CLOCK_BOOTTIME`、Windowsは`GetTickCount64`を使用し、
サスペンド時間を含む。LOCAL MODEも起動後はOSの壁時計変更へ直接追従しない。

`GET /time`は既存の秒・ISO表記に加え、`unix_time_us`と`rtc_policy=utc-monotonic-v1`を返す。
応答はno-store。C ClientとPWAは3回測定して最小RTTの標本を選び、半RTTを往路・復路の
非対称性による不確かさとして保持する。これはNTPによるサーバーOS自体の時刻管理を代替しない。

C Clientから子Runtimeへは`UTC_US:MONOTONIC_US`を渡す。起動準備・プロセス生成中の経過も
同じmonotonic原点から計算する。GB/Mobileの旧`--rtc-offset-*`は廃止し、`--rtc-clock`を使用する。
N64にも同じアンカーを供給する。端末UTCへのオンライン時のフォールバックは行わない。

PWAは`ClockProvider`を共有し、各フレーム・保存・リセットの前にWASMへ時刻を渡す。
ゲーム開始、手動再開、Hostの接続再開時には同期する。維持処理では最大1分に1回同期し、
時刻取得の通信失敗・5xx・古い標本だけなら健全な既存アンカーを継続し、5秒後から維持処理で再試行する。正常同期後は1分間隔へ戻す。同時要求は共有し、初回・開始・再開に必要な同期は既存アンカーへのフォールバックを認めない。時刻取得の各試行は2秒で打ち切る。
`performance.now()`と壁時計の経過差が2秒を超えた場合は、壁時計の値で補正せず再同期を要求する。
スリープをmonotonicが計測しないブラウザーでも、その差をRTCへ直接加算しない。
PWAの初回時刻未供給、旧WASMとの混在、同期失敗は明示的なエラーとする。

通信切断だけでは得られたアンカーを端末UTCへ置換しない。
RTCと別に、既存の認証・Game Session・ROOMの切断期限とSAV確定条件は維持する。
PWAの比較は、標本のUTC + 半RTT + 受信後から採用までの経過時間と、既存アンカーの同時点の時刻で行う。許容誤差（半RTT + 100ms）内では既存時計を巻き戻さず採用する。許容誤差を超える2秒以下の後退標本や10秒を超えるRTTの標本は破棄し、健全なアンカーでの通常プレイを継続して再試行する。採用可能な標本の中で最小RTTを選ぶ。
許容誤差を超え、かつ2秒を超える逆行を検出した場合は、時計を不健全とし、既存値を巻き戻さず保護停止する。端末時計と単調時計の不整合、RTCポリシー・時刻範囲の不正も通常の通信失敗として隠さない。認証・実行権限・通信セッションの失敗を時刻同期のフォールバックで無効化しない。
LOCAL MODEでアプリ終了中の端末時計変更と真の電源OFF経過を完全に識別することはできない。
保存アンカーより過去の起動時刻は不正な時計として拒否し、自動修復しない。

## コアと保存

SameBoyへ外部時計コールバック、明示同期、RTCエラー照会を追加した。
RTCロード、リセット、MBC3ラッチ・書き込み、バッテリー出力は同じ時計を参照する。
`GB_apply_rtc_offset()`と呼び出し元のレジスタ加減算は撤去した。
読み込んだ不正・欠損・未来のRTCはエラーとし、その状態からSAVを出力しない。
ファイル読込失敗時も、その途中状態を終了時保存しない。

SameBoyのRAM+RTCバッテリー形式を維持する。MBC3の標準出力はRAM+48 byteであり、
末尾8 byteはRTC実値を反映済みのUTC秒。新しい独自RTC末尾は追加しない。
内部Clock Providerはマイクロ秒、カートリッジと既存SAVは秒単位である。
UTCの秒境界の差を使うため、起動ごとに経過時間を丸めて秒未満を失う方式ではない。
物理RTCの発振位相を保存する新形式は導入しない。

N64はMupen64PlusのClock Backendを共通Providerへ接続する。
Transfer Pak MBC3ではHALT、日数桁上がり、ラッチ保持、書込前同期、保存前同期を修正した。
既存SAVの不足・不正RTCから端末日時を使って時計を合成する処理を撤去した。
新規SAVはGBコアの初期SAV生成経路で用意し、既存の壊れたSAVを新規扱いしない。
N64 FrontendはCoreの`IntegralRTCPolicy`を検証し、旧Coreを黙って使用しない。

N64カートリッジ側RTCも同じBackendを使う。ただし上流AF-RTCの未実装な書き込み等を
新規実装する変更ではない。従来サポートしていないハードウェア機能を対応済みとは扱わない。

## GB ROOM

Fixed HostがUTCを採取し、フレーム境界で2コア共通の入力として供給する。
コアはフレーム実行中に各自の壁時計を読まない。停止後の再開では経過した実時間を反映する。
同一の入力と同一の境界UTCを与えた実行を決定論的に再現できる。
時刻変更イベントの(frame, UTC)を入力digestへ含めるため、異なる時計入力を同一実行と扱わない。
再現検証ではキー入力だけでなく、この時刻入力も同じにする必要がある。

Runtime Build IDは`integral-gb-runtime-fixed-host-utc-v1`、Link ABIは`ilp-utc-v1`。
Relayのバイナリ形式、ticket、manifest検証、入力ACKは省略・無効化しない。
Battleの非保存、Tradeの両候補・終了確認一致時だけのペア確定を維持する。
相手のROM/SAVを新たに永続化する経路は追加しない。Fast/Turboも引き続き無効。

## 版の検査と切替

バージョン検査機構は任意設定のまま維持する。新規既定値は次のとおり。

```dotenv
INTEGRAL_EMULATOR_CLIENT_VERSION_CHECK_ENABLED=1
INTEGRAL_EMULATOR_ALLOWED_CLIENT_VERSIONS=0.5.*-beta
```

0.4.2以前、未申告、リスト外を既定で拒否する。Server 0.4.1-betaから許可項目は大文字・小文字を区別したglob照合となり、
既定の`0.5.*-beta`は0.5系betaのパッチ版更新を許可する。無効化または許可リストの変更は可能。
既存envで明示された許可リストは自動変更しない。
設定変更で接続を許可しても旧RTC方式を互換実装するわけではない。
新しい認証トークンの発行世代を識別し、検査有効時は切替前トークンにも再ログインを要求する。
DBスキーマは変更しない。版の自己申告自体はクライアントの真正性の証明ではない。

本番切替前に進行中のROOMを終了し、未送信SAVを保護・整理する。
新旧のRuntime・WASMを混在させず、Server/C Client/PWAを準備してから切り替える。
既存envで明示的に検査を無効化している場合、その指定が優先される。
本作業ではVPS配備・リリース公開は行わない。

## 検証手順と引継ぎ

- `make -C runtimes/gb/src rtc-clock-test`：モック時計、保存・起動100回、RESET、HALT、512日、長期OFF、移行、不正タイムスタンプ。
- `node --test PWAClient/tests/*.test.js`：実WASMでの実時間入力、倍速相当のフレーム実行、秒未満の保存反復、停止、2コア共通時計、既存GB/Mobile/ROOMの回帰。
- `make -C c_client ...`：起動引数、準備失敗、初期SAV生成、Fixed Hostのメモリ実行・終了処理。
- `make -C runtimes/n64 rtc-clock-test transfer-pak-save-test transfer-memory-test`：実際のパッチ後RTC、HALT/ラッチ/日数、SAV原本保護、メモリ限定SAV。
- `PYTHONPATH=src python3 -m unittest discover -s tests -q`：Server、版検査、認証、SAV確定、公開資材、第三者ソース・patchの整合性。

ビルドにはSameBoyの静的ライブラリー、テスト用の合成ROM、PWA用Emscripten、N64のソーススタックが必要。
HTTP接続試験はlocalhostでのみ行う。実ROMの名前・データは試験コードやドキュメントへ含めない。

PWA N64は0.2.2で復元し、専用iframeのlibc時刻へServer UTCのClock Providerを接続した。
Native N64とPWA N64は別の配布物として検証し、iPhone実機での確認は引き続き必要。

実機での残確認: macOS/Windows UCRT64/Ubuntu VMのスリープ復帰、iPhone Safari/ホーム画面PWA、
Android、Desktopブラウザー、Desktop/PWAの全Host/Remote構成、長時間の進行と実SAV移行。
自動試験を通過しても、これらを確認済みとはしない。

## 検証結果（2026-12-13）

### PWA 0.2.3

- Node 105件、Python 399件（対象外4件）、失敗なし。
- 遅延した最速標本、後続試行のタイムアウト、古い標本、同時要求の共有、5秒後の再試行、HTMLの503と401、重大な逆行・時計不整合・ポリシー不正を確認。
- Mac Chrome / WebKitでGB 1／2 SLOTとN64を実行しながら、時刻APIへの遅延・503・古い標本の注入後もフレーム進行が続き、自動復旧することを確認。
- WebKitのMOBILE MODEでも同じ試験を実施し、通常EXITでのSAV確定を確認。
- 各モードで5秒の逆行により保護停止し、停止時のSAV送信がなく、正常な時刻との再同期後に同じゲームを再開できることを確認。
- サーバーの認証・実行権限・SAV確定条件は変更しない。iPhone実機・長時間動作は未確認。

### RTC導入時

- Python: Gateway依存を含む396件を実行、失敗なし。公開ソースにないiOS等の資材に関する4件は対象外。
- PWA: GB/Mobile/HostのWASMを再ビルドし、Nodeの90件を通過。
- Native GB: モックRTC、RTCだけの書き込みとdirty通知、保存事前検査、通常・Serial・IR・RTC境界の決定論試験を通過。
- Native N64: Frontend/Core/プラグインのmacOSビルド、パッチ適用後のRTC、Transfer Pakのファイル・メモリ保存試験を通過。
- C Client: macOSビルド、起動・準備・初期SAV、Fixed Hostの実行・終了・IPC、時刻APIの正常/異常応答、API/TLS・保存障害試験を通過。
- SameBoyの固定上流コミットを取得し、全materialized patch適用後のvendored hashと公開サブセットを照合。
- RTC境界の決定論試験は`--clock-inputs`で記録済み(frame, UTC)を両実行に供給する。
  合成入力には同時刻の連続フレームと、一時停止相当のUTCジャンプを含める。

未実施の実機確認は前節のとおり。VPSへの配備、公開リリースはこの変更には含めない。
