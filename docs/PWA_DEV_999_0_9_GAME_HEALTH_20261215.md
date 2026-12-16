# 開発版999.0.9: 描画供給停止の検知・正常履歴の保護・復旧確認

## 基準と要求

基準は999.0.8 / f09b528。6de02f36のユーザーログで、gfxTasks=10251のままVI/swap/frontendNewFramesが進み続け、自動検知が作動せず、不具合後の10世代を手動復元してgfxTasks=0のままrecovery:stableに至る誤判定を確認した。ユーザーはその3点の修正と開発版VPS反映を明示依頼。999.0.6〜.8の終了待機・N64配置編集・正常EXIT後の再読込みは保持する。

## 実装

- `readCpuHealth()` は既存CPU probe ABIのカウンター数・状態数・サイズ・境界を確認し、TLB例外数/VI/PC等の少数フィールドだけを読む。履歴・命令窓・ゲストメモリを採取しない。`progress()` に追加し、WASMの変更/ビルドは行わない。
- ゲームからのgfxTasks/dlistDispatch/rdpDispatch、GLideN64のDList/RDP処理完了、VIに由来するdraw/swap/frontendNewFramesを区別する。
- 正常動作中に新しいTLB例外を見つけたら、その保存境界で直ちにcheckpoint更新を見送り、SAV同期を保護する。native checkpoint callbackの保存直前と1秒watchdogで同じ観測状態を共有し、fault以後の状態で正常時の10世代を置き換えない。
- 新規ゲーム描画が続けば一時保護を解除する。TLB単独で即再起動せず、例外後にゲーム描画が10秒再開しない場合に復旧する。供給のない静止場面だけでは再起動しない。例外が繰返されても、描画が進まない場合のタイムアウトを無限延長しない。
- 復元完了時のカウンターを基準に、新たな描画供給・処理完了・画面への受渡しを確認して `recovery:graphics-verified` を記録する。起動時の描画だけを復元後の成功根拠にしない。
- API読込み完了は `stateLoaded=true, gameGraphicsVerified=false` とし、表示も「ステート読込み完了・ゲーム描画確認中」へ変更。新規ゲーム描画がないままframe/swapだけ進んでも、30秒の安定時間を加算せず、SAV保留・checkpoint固定を維持する。10秒で再開を確認できなければ古い候補へ進む。
- 描画再開を確認した後、30秒の実行進行確認を経て初めて `recovery:stable(gameGraphicsVerified=true)` とし、通常の保存と同期を再開する。
- 手動再走で試したステートを復旧未確認とした場合、続く自動試行ではそのキーを除外し、1世代前から試す。連続3回・試行合計10回・認証/時計/元SAVロック確認・同一ログ/Worker/seqを維持する。
- 描画監視情報が取得できない場合も成功扱いしない。CPU health欠落時は既存frame/graphics監視と復元後検証を維持する。

## 検証方法

- 実ログからアカウント/ROM/SAV/入力情報を除き、少数の数値カウンターだけを `tests/fixtures/n64-recovery-6de02f36.json` に保存。旧誤判定条件を再現する回帰試験で、正常時21660fを保持し、21780f以後の不健全な保存を拒否し、frame/swapだけ進む復元を成功扱いしないことを確認。
- 単体試験ではTLB後の正常描画による解除、再例外でのタイムアウト延長防止、静止場面、起動時描画の除外、手動で失敗した最新世代の除外、描画監視失敗、未復旧時のSAV保留を追加。
- `tools/test_n64.py --recovery-health` は既存CC0合成ROMを実行し、progress観測値だけを制御して報告と同じ条件を作る。VPSや製品に試験用起動APIを追加しない。元の商用ROMは起動しない。
- WebKit/E-AS512で、例外後の描画供給停止時に履歴を保護し、復元後にgfx=0でもswapだけ進む状態を各試行で検知し、3回でSAV保留のまま停止することを確認。手動でも失敗した最新を再選択せず、古い候補へ移り、新たな実描画が確認された時だけ30秒確認後に解除することを検証。
- Chromium/E-AS512/ログOFFでも同じ経路が成功。ログOFFのまま状態保存1試行・ログ0件、ログONは同じidで1件を維持。

## 既存の配置指摘と検証の区別

総合試験の667×300でDOWN/stickの重なりを検出。HEAD f09b528の静的PWAをignored領域へ展開して同じ試験を行い、変更前999.0.8でも同じ位置で失敗することを確認した。今回の復旧修正による退行ではなく、配置資材5件のhash不変も確認した。製品コードとチェックイン済みの配置検査は変更しない。

後続の機能検証を止めないため、ignoredの隔離ランナーだけで表示サイズを844×390へ差し替えた。起動・ステート・全N64入力・ゲームパッド・Transfer Pak4個/RTC・SAV同期・RESET・EXIT再読込み・新lease回復・GB1/2SLOTの一括検証が成功。元の667×300検査の不合格を合格として扱わない。

## 限界と再開情報

元のCPU/ROM実行異常や商用ROMの状態復元自体の原因を修正したものではない。すでに保存された不健全なステートから正常状態を生成できるとは扱わない。正常候補がない場合はSAVを保護して停止する。描画命令・処理・受渡しを検証するが、実画素やゲーム勝敗の正しさを保証しない。メインスレッドへ戻らない停止のWorker分離は別工程。

作業ブランチはcodex/pwa-n64-diagnostics、資材はignored `dist/pwa-dev-999.0.9-game-health-20261215/`。171 Node試験、Python配布/配備21試験、health-webkit/final-health-chromium-log-offが成功。元ログ・ROM・SAV・実行ログはGitと配布ソースへ含めない。WASM/native/sourceArchive/メモリ/描画設定・操作配置・EXIT機構は変更しない。

## 開発版への反映

2026-12-15（日本時間）、開発版 `https://kanachan.mydns.jp/integral-emulator_pwa_dev/` のみに999.0.9を配備。所有者権限によるdry-run後、既存配備ツールで適用した。sudo・サービス操作は行っていない。

- snapshot: `20261214T212201Z`
- 静的アーカイブSHA-256: `fe5a78a80349cf14213fe014c7008b6fb8262d4b76e6b33e15fd0270f246a5cb`
- manifest SHA-256: `67566d8a70d23aa14f41c1e15c40bed9c2a1e19e579cbe59a00b59f1d347a9c6`
- 公開cache: `bc33a4db12c15071`（公開source URL書換え後）
- 配布assets 86件、ソース314件。runtime/配布資材34件は変更前と同じhash。
- 復元先backup: `/home/yuska/integral-pwa-dev/backups/20261214T212201Z`
- 通常版0.2.4はstateと全47資材のhashが一致。API/RelayのPID132957/132959、Gateway停止状態、再起動回数は配備前後で同一。

隔離WebKitで更新前999.0.8を実際にキャッシュしてから配備を待ち、「最新版に更新」ボタンで999.0.9へ遷移することを確認。ROM/SAV/settings/screenshotsの試験データ、ログとステートの独立設定、9種類のランタイム、復旧ON/OFFを維持。正常版cacheの維持、旧開発版cacheの削除、通常版0.2.4/開発版999.0.9のオフライン表示も確認。ROM起動なし、API書込みなし。iPhone実機での今回の修正確認は未実施。

公開URLの86資材を全件取得してmanifestと照合し、WASMのMIMEも確認した。公開ソースZIPのSHA-256は `4555635f4b443f9ce3b866c1824075c49ce53dd9d963b24fe0ad307f42c7cf25`。ZIP内の全ファイル・各ランタイム・native source archive・stage2の7パッチ・9種のメモリ/Asyncify設定も整合。結果は `public-verification.json` / `public-browser-verification.json` に保存。全体の要約は `summary.json`。

次回は開発版の「アプリを最新版に更新」で999.0.9を確認し、起動前のN64診断メニューで自動復旧をONにする（既定はOFF、進行中ゲームには後付けしない）。正常なステートが蓄積した試行で検証する。失敗時は `recovery:history-protected / detected / graphics-verification-started / graphics-verified / stable / stopped` と同一ログ内のcheckpoint一覧を照合する。復旧上限に達した場合はSAV保護を維持して停止する。
