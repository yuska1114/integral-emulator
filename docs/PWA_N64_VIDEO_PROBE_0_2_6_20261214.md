# PWA 0.2.6: N64描画経路の計測 / 2026-12-14

## 依頼・基準

利用者がPWA 0.2.5でポケスタ金銀の異常な勝利扱い、その約15分後の音声を伴う描画停止を報告。同一セッション0867c791のログは欠落0。後半00:45:47.875〜50.071 JSTにもfrontendカウンター62354→62486、音声予約約53→34ms、WebGL lossなし、例外なし。メニューpauseは51.638以降。従来ログではfrontend実行と実際の描画を区別できないため、利用者は段階別の描画計測、版数繰上げ、VPS反映を依頼した。

作業場所はintegral-emulator-pwa-n64-logs / codex/pwa-n64-diagnostics。既存0.2.5の未commit変更を保持して拡張する。元integral-emulator、integral-emulator-rtc、独立investigationのソースや検証用ランタイムは変更しない。SDKのみ既存investigation/tools/emsdkを読み取り利用し、専用dist/pwa-n64-buildでソース展開・コンパイル・EM_CACHEを分離した。利用者のROMの自動操作・不具合再現は行わない。

## 設計・実装

PWAClient/tools/n64/video-probe.hとvideo_probe_patch.pyを追加。固定84bytesのホスト領域にABI=1、word数21、enabled、sequence、lastStage、16カウンターを保持。enabledは記録ONの起動だけ有効。通常の冷起動/resetごとに新WASMとなり別試行に分かれる。C/C++のinline加算だけで、guest RDRAM、SAV、CPU/RSP状態、同期・割込み・描画設定を変更しない。C++ scopeで進入/復帰を区別し早期returnも数える。異常trapは復帰しないが、その場合JS側sample自体が不能な場合もある。

- do_SP_Taskでタスク種別1/2。
- RSP_INFOのDList/RDP callbackラッパーとCPU側直接RDP送出でdispatch。
- GLideN64 RSP_ProcessDList / RDP_ProcessRDPList / VI_UpdateScreenの進入/復帰。
- ContextImplのdrawTriangles / drawRects / drawLine、DisplayWindow::swapBuffersの進入/復帰。
- libretroのGLideN64新画面video_cbと複製video_cbを別計数。

JSのn64-video-probe.jsはABI/pointer/layoutを境界検証して固定領域だけ読む。5秒snapshotにvideo（累計）とvideoProgress（差分・毎秒値・未復帰数）を追加。32bit周回をmoduloで扱う。pauseをまたぐintervalはpauseイベントと合わせて読む。記録marker文言を「利用者による異常の記録。自動検知ではありません」に訂正。従来の「フリーズ確認」は自動検知でない定型文だった。

画面更新の計数はソフトウェア側のバッファ交換/フロントエンド引渡し。GPUやブラウザ合成の完了、画素の変化は保証せずpixelPresentationVerified=false。readPixelsやGPU同期を追加しない。命令の単位はリスト/タスク/呼出であり個別RSP opcodeではない。正常な静止画/早期return/描画抑止でも差が出る。CPU/RSP/RDP/VIのレジスター・CP0/MI・guest RAMの問題を断定する機能ではない。

## ビルドと再開手順

```
N64_EMSDK=/Users/yuska/Projects4/INTEGRAL_EMURATOR_DEV/investigation/mupen64plus-next-webgl/tools/emsdk bash PWAClient/tools/build_n64_runtime.sh
python3 PWAClient/tools/version.py
npm --prefix PWAClient test
python3 -m unittest discover -s PWAClient/tools/tests -v
```

バージョンは0.2.6。core 4a3925d2861f17719586dffb178c1dd5339d3a68、frontend 97f2cfa65d01d57406e4ce9459242c8ada7c7e3b、Emscripten 3.1.74。通常の-O3、cached_interpreter、HLE、WebGL2、640×480、preserveDrawingBuffer=true、CopyColorFromRDRAM=false、STACK_SIZE=134217728、INITIAL_HEAP=536870912を維持。memory guard/allocator wrapping/CPU instruction probeは追加しない。nativeの完全な対応ソースをsource.tar.gzに再収録し、provenanceにカウンターABIと実ハッシュを記録。追加headerもソースinventoryに明示追加する。

初回のローカルビルドは新しいEM_CACHEにzlibがなくネットワーク制限で停止したため、正式な権限承認つきで固定依存を取得して再実行した。ビルド設定の回避/緩和はしていない。最初の配布tool試験は新しいassetを追加した後のshell hash同期前だったため失敗し、version.pyで同期後に再試験した。失敗と成功の証拠は別ファイル。

## 検証・配備の証跡

dist/n64-video-0.2.6にunit-tests.log、release-tests-final.log、logs-webkit / logs-chromium、native-webkit / native-chromiumを保存。Node114件、配布tool14件、native RTC C試験、native patchの冪等性を確認。

ログ専用試験は実Worker/IndexedDB/再読込/JSON DL、元stack、記録がゲーム状態を変えないこと、上限と削除、実Emulator/iframe配線をstubで検査。N64 WASM要求0、実ROMなし。

実WASM試験はオリジナルCC0検証用ROM（直接RDP）をローカルAPI/ブラウザで動作させ、RDP dispatch、GLide RDP、draw、VI、swap、frontendNewFramesの増加とIndexedDB記録を確認。全14ボタン・stick・keyboard・Gamepad、4ポートTransfer Pak、RTC、SAV同期、cold reset、EXIT、reload復旧、GB1/2 SLOTへの切替も検査。記録OFFのresetで全16カウンター0/disabled、ゲーム実行継続も確認する。検証ROMは直接RDPなのでHLE DList経路の実ゲーム負荷/正数計測は未確認（設置箇所と呼出経路はソース・ビルドで確認）。iPhone実機の再現・長時間性能、症状が再現しないときの観測影響は次の手動試行で確認する。

配備前はVPS current.jsonが0.2.5 / snapshot20261213T152851Z / cache44d27a3e975383fdであることを確認。PWA専用のbuild_release.py/deploy.pyを使い、対応ソースZIP・ハッシュ検証、dry-run、PWA所有者権限で適用、公開HTTPSで全資材とソース整合性・cache・ログDLを確認する。API/Relay/Gateway/DBは変更・再起動しない。公開完了情報は以下へ追記する。


## 公開完了

0.2.6 / snapshot 20261213T155835Z（JST2026-12-14）、cache integral-pwa-shell-1d1d45d3f4fc029b。manifest SHA-256 f75c73625adc4859fc88c43b84f91641f6a5a9bd8b6539ac493f87b4aafa9e76。stage /home/yuska/integral-pwa/releases/n64-video-0.2.6-20261213T155835Z、backup /home/yuska/integral-pwa/backups/20261213T155835Z。対応ソースは https://kanachan.mydns.jp/integral_emulator_pwa/source/INTEGRAL_PWA_0.2.6_20261213T155835Z_SOURCE.zip 、SHA-256 7c0127a28d297469b4cf5fa9bf7ccab1af351121d15c45a8b80e87c9fc82b5a0。

WASM aa25660a85e1b9f79c53eb6cae75ea8bfe3bc5a0d7231b2e1f11f38dbed00c6f、JS 113cfe758c50b4d47c5f02deb279b61f87493e995cb26c605ee4cb9ae063e8e4、native source f482d38c1ea8c0c92f6a808fc5a5276e5e1dd55a6cde0e8d1245a45aa4338bbb。0.2.5との完全nativeソースinventory比較はカウンター設置先と追加header、battery headerのコメントのみの計11項目（native-source-changes.json）。WASMサイズ増は1,495bytes。

WebKit / Chrome両方で実WASMの検証用ROM受入試験成功、例外0。検証用ROMは起動直後にrdpDispatch=12、glideRdpEntered/Returned=12、drawEntered/Returned=38、swapEntered/Returned=13、frontendNewFrames=12を確認。IndexedDB snapshotにも反映された。記録OFFで再起動した場合はenabled=falseで全カウンター0、操作・SAVも成功。ログ専用の実Worker/IndexedDB/DL試験も両ブラウザで成功。

公開HTTPSで全53資材・WASM MIME・対応ソースZIP CRC・公開ソースchecksum・ソース内native provenanceハッシュを確認。配布ZIPの242ファイルとnativeソース13,436ファイルも全ハッシュ照合。API PID112746 / Relay112747 / Gateway112748、各NRestarts0で配備前後一致。稼働Server/DBは変更していない。公開WebKitの版数/cache/ログ保存・再読込・DLの結果はpublic-browser-verification.json。利用者の実ROM・アカウント・SAVは使わずAPI書込み0。

再開時はこのworktreeとdist/n64-video-0.2.6の証跡を読む。利用者はEXIT→Settings→アプリを最新版に更新→0.2.6確認後、N64を起動。異常が出たらメニューを開く前に「記録」を押し、その後GAME MENUで診断ログをDLする。iPhoneでの症状再現とHLE DListの正数計測は利用者の手動試行を待つ。今回コミット/プッシュ/PRは依頼されておらず未実施。


## 手動試行98a8b56b: 音声を伴う描画停止

PWA0.2.6 / 本公開WASM aa25660a... / ポケスタ金銀ROM e0ce95bb... / Transfer Pakなし。試行開始2026-12-14 01:40:08 JST、異常marker01:44:14.717、メニューpause01:44:15.463。欠落・循環省略0。利用者が描画停止を報告したログを読み取り分析し、自動ゲーム実行・コード変更・再配備は行っていない。

01:43:58.729のgfxTasks6393から01:44:03.734の6497まで増加後、01:44:14.718まで6497のまま。したがって新規graphicsタスク供給の途絶はこの5.005秒の区間で始まった。01:44:03.734〜14.718の10.984秒にgfxTasks/DList dispatch/GLide DList進入/復帰の増分は全て0。4カウンターは6497で一致。直接RDPも0。音声タスクは529増、VI・swap・frontend新画面callbackは各659増（約60/s）。drawは1318増、ちょうど2/VI。51回全snapshotで全scope未復帰数0、WebGL lossなし、例外・sample errorなし、WASM memory size固定。最後の入力は01:43:52.739のC右releaseで、デジタル押し残しなし。

停止時点はGLideN64のDList処理内でcallが戻らなくなる形ではなく、その手前で新規graphicsタスクが供給されなくなる形。GLideのVI経路には既存framebufferをrenderBufferしてswapする経路があり、DListなしにdraw/swap/video callbackが増えることがある。今回の数値は画面提示だけ継続する状態と整合するが、画素hashを採っていないため同一画像の反復そのものは未証明。音声用RSP処理も続いている。

pause/resume後の最終sample01:44:18.749にgfxTasks6498へ1件だけ増加。メニューpauseを挟むため最終intervalの低いperSecond値をfreeze中の性能として解釈しない。継続的な復旧は確認できない。元の障害の原因がMupen/guestゲーム/RAM破損/以前のGLide書込み等のどれかは未確定。GLideが過去に誤った完了状態やRAMを作った可能性まで除外しない。

次の計測候補はcached interpreterのPC、CP0 Status/Cause/EPC、MI_INTR/MI_MASK、SP/DP状態と完了割込みの発行/消費、graphics task供給待ちの状態。ROMを変更せず、停止前後を比較する。今回のタスク計測はHLE DListで正数が確認できたため、検証用ROMでは未確認だった設置経路も実試行で稼働確認済み。機械可読な差分はdist/n64-video-0.2.6/analysis-98a8b56b.json。
