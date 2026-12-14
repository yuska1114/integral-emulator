# N64自動ロールバック / 開発版999.0.5

## 承認済みの範囲

ユーザーは既定OFF、ON時のステート記録有効化（詳細ログは独立）、復旧後30秒のSAV保留、iframe方式から段階導入する3点を承認。999.0.4 / commit 804501dを基準に実装し、検証後に開発版VPSだけへ反映する。WorkerへのRuntime移動は今回実装しない。通常版0.2.4・c_client・API/Relay/Gateway・DBスキーマ・WASM/nativeソースを変更しない。

## 実装

- `n64-recovery.js` に supervisor / watchdog / 設定を集約。既定60VI・10世代・1秒監視・10秒停止判定・30秒安定確認・連続3回/試行合計10回。ネイティブABIは60VI単位の通知なので、保存間隔は60の倍数で変更可能。任意のVI単位対応は次回native改修が必要。最大世代数と他の閾値は設定値で変更できる。
- N64診断ログ画面の「自動ロールバック」をlocalStorageに保存し、次回起動/RESETから適用。ONではステートを強制有効化するが元の独立した記録設定を書き換えない。OFFへ戻せば元の設定へ戻る。詳細ログを強制ONにしない。
- Runtimeの例外/abort/context lossを既存のエラー通知から受ける。進行監視は軽量な `progress()` でfrontend/video countersだけを読む。CPU履歴/フレームバッファ採取を増やさない。
- 実行中・前面・進行期待ありの10秒停止を検知する。描画命令の流入が続くのにswap/new-frameが止まる場合も対象。描画供給自体がない場合は静止場面と区別できないため記録だけ。描画が正常に完了した期間の供給を未完了扱いに持ち越さない。ポーズ/背景/大きなタイマースケジューリングの間隔を誤判定しない。
- 自動モードではTLB例外を単独の異常根拠にせず、従来のTLB起点の履歴固定をしない。OFF時の従来の診断挙動を保持する。
- 異常時にSAV/記録を止め、checkpoint workerをflush後に軽量catalogueから候補を固定。同じ履歴の直近→1世代前→2世代前を選択。保存済みSAV/Transfer Pak/mempakを使って新iframeへ復元する。旧WASMからの新規SAV読取りを要求しない。
- 再発は安定確認前なら同じ候補集合の続きを使用。復元失敗も回数に数え、連続3回・候補なし・試行合計10回で停止。認証・clock・元SAVロックの検証失敗は古い状態で解決しないため即停止し、別leaseの自動取得はしない。
- 復旧後30秒の実行進行を確認するまでcheckpointを凍結し、SAV取得/通常journal更新/新規PUTを保留。停止中の時間は数えない。独立したheartbeatで元leaseを維持する。途中の失効・通信失敗は停止し、世代tokenで遅い復旧結果を無効化する。
- `checkpoint()` は電池SAVとmempakを同じturnで採取し、async境界の後にも保留/実行世代を再確認。SaveJournalに任意のallowedガードを加え、digest/永続化待ちの間に保留へ移った場合の新規PUTを防ぐ。既定は従来どおり許可でGB/Mobileの挙動を変えない。異常前に開始済みの正常SAV送信のACKはrevision/冪等性を維持するため処理する。
- 保留中のSYNC/RESET/RESUMEを制約し、EXITは未送信SAVをサーバーに反映しないことを確認して元のSAVを保持。手動再走も自動モード中は30秒保留を経る。自動試行の予算を手動再走でリセットしない。
- 同じN64Diagnostics Worker・id・ファイル名・seqを維持して `recovery:armed/detected/attempt/restored/attempt-failed/stable/stopped/graphics-idle` 等を追記。ログOFFなら自動復旧のためだけにログを作らない。
- 旧Runtimeのpauseが例外でもfinallyで音声ソース・親AudioContextのリスナー・WebGLを終了する。復元中の未完了Promiseを回収し、古いインスタンスの応答を除外する。Runtime起動45秒/ステート読込み20秒/worker flush10秒/識別情報fetch15秒のタイムアウトを持つ。

## 検証と限界

自動試験は既存のCC0合成N64/GB ROMのみ。ROM/セーブ/診断実データはignored dist/にのみ置く。製品には注入用の起動APIを追加せず、Playwrightが制御した例外イベント・nativeループ停止・旧pause例外を注入する。市販ROMの不具合が直ったとは扱わない。

iframeはメインスレッドと同じイベントループを使う。RuntimeがJSへ戻らない場合、watchdogや復旧UI自身も動かない。独立log workerは既に保存したログを残せるが、親スレッドを強制再起動できない。ブラウザー全体/OSの強制終了やGPU全体のハングもその場の復旧を保証しない。これらは次段階のRuntime Worker化の対象。

安定稼働はカウンター等による暫定判定で、ゲーム進行や勝敗の正しさを保証しない。保存処理が追いつかなければ従来どおり採取を見送り、ストレージ上限192MiB/試行数10を維持する。手動停止・音声のユーザー操作制約を異常再発ループにしない。

## 再開情報

作業ブランチは `codex/pwa-n64-diagnostics`。資材は `dist/pwa-dev-999.0.5-auto-recovery-20261215/`。ローカル接続試験は `PYTHONPATH=src python3 PWAClient/tools/test_n64.py ... --recovery-probe`。ログOFFは `--log-off`、従来回帰は同flagなし。Node回帰は `node --test PWAClient/tests/*.test.js`。配備/公開確認の結果を実行後に追記する。


## 完了した検証

- Node150件、Python配布・配備検証21件が成功。Nodeにはfake clockによる連続/合計予算、安定確認、背景/ポーズ/長いtimer間隔、正常な静止場面、認証失敗、候補不足、復元失敗、遅い応答の棄却、SAV保留へ切り替わる瞬間のjournal/PUT競合を含む。
- WebKit/E-AS128の最終配布対象コードで、制御したWASM例外イベントからの再生成・ゲストRAMマーカー完全一致・元のprofile/lease維持・同じlog Worker/id・SAV読取り拒否・30秒間の同期保留を確認。停止中の3秒は安定時間へ含まれない。実測安定確認は30136ms。復旧後のfrontendNewFramesは22→1867、GLideN64 drawReturnedは70→5605へ進行した後、試験用native停止により停止した。
- native loopだけを止め、親UIを応答可能にした試験で10秒watchdogから復旧。同じ障害の再発で固定候補を古くし、連続3回で停止。保留中EXITはPUTをせず、lease解放・journal削除・iframe除去まで確認。
- 旧Runtimeのpauseが例外を投げるケースを注入しても、closed診断のaudioListeners=0/sources=0を確認。サンプル復元の完了待機にはNode側の明示的pollを使用する。
- Chromium/E・詳細ログOFFでも復旧/安定確認/再発打切り/設定保持が成功。保存件数log0/run1。ログONはlog1/run1のまま終了まで継続。
- OFFのWebKit/E-AS32で、従来のステート保持・入力/ゲームパッド・N64 EEPROM・Transfer Pak4個/RTC・SAV同期・背景復帰・GB1/2SLOTの全回帰が成功。市販ROMとiPhone実機での確認は行っていない。
- 34個のruntime/配布資材は999.0.4からhash不変。WASM再ビルド/パッチ/最適化/メモリ/描画設定の変更なし。framebuffer常時取得の追加なし。

## 最終配備・公開確認

- 開発版999.0.5を `/home/yuska/hp/integral-emulator_pwa_dev` に配備。backup: `/home/yuska/integral-pwa-dev/backups/20261214T164359Z`。
- 84公開資材、ソースZIP全305ファイル、nativeソースとGLideN64 stage2/全9構成をHTTPSからhash検証。
- 専用WebKitで「最新版に更新」を押して999.0.4→999.0.5へ切替。4ストア保持、ログOFFのまま自動ロールバックをON/OFFできること、ON時ステート強制有効・元の設定保持・再読込み保持、state-only書出し/削除、optional runtime cacheを確認。公開検証ではROM起動なし/API書込み0件。
- offlineで開発999.0.5/通常0.2.4の別scopeを表示し、cache分離を確認。通常版0.2.4の47資材/current.jsonとAPI/Relay/GatewayのPID・状態・再起動回数は不変。
- Source ZIP: https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.5_20261214T164359Z_SOURCE.zip
- Source SHA-256: `b389190837837c52fafadec30ba15825e068e2e8470aeea86b1c81bcf0f1dc17`
- Release manifest SHA-256: `27aef01a79ddc622a78145219f05d54663eb49ddc60b5c2291634a5d0edf0e2c`
- Static tar SHA-256: `e8cff3b768c939b46627a602d849bbdbf18fa61b06f71b0e7bc26ac185e20f0d`
- 開発版current.json SHA-256: `000f3a8d3203af66a784fec11785e99725febc47643285d43d60ac1184963374`。cache: `b3ce3fe698db00da`。
- 先の制御・確認でローカル試験ブラウザ/サーバーは終了。今回commit/pushの依頼はないため、変更は作業ツリーへ保持する。次工程はRuntimeのWorker分離であり、iframe方式でメインスレッド停止を解決済みと扱わない。
