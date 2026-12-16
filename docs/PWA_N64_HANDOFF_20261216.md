# PWA N64開発版・復旧調査の引継ぎ（2026-12-16）

## 現在のコードと配備

ブランチcodex/pwa-n64-diagnostics。基準f09b528から開発版999.0.9〜999.0.11を追加。開発版は https://kanachan.mydns.jp/integral-emulator_pwa_dev/ の999.0.11、snapshot20261215T140118Z。通常版0.2.4、Server/API/Relay/Gatewayの変更・再起動は行っていない。

- [999.0.9 描画再開確認と履歴保護](PWA_DEV_999_0_9_GAME_HEALTH_20261215.md): TLB例外後の供給停止の検知、保存保護、復元後の新規描画供給/GLide完了/画面受渡し確認、30秒安定確認とSAV保留。VI/swapだけでは成功にしない。主スレッド停止にはiframe方式では対応できない。
- [999.0.10 CボタンとSETTINGS](PWA_DEV_999_0_10_C_BUTTONS_20261215.md): Cを4個の丸形にし、中央を空白へ。GB/N64の設定ボタンを横並びにした。
- [999.0.11 CPU選択](PWA_DEV_999_0_11_PURE_INTERPRETER_20261215.md): Cached/Pureをメモリ9構成と独立して選択。次回START/RESETから適用し、ステート再走は元のCPUを維持する。同じ既存WASM内の実装を起動設定で切り替え、実効core optionを検証する。

配備識別情報と公開ソースZIPのURL/hashは各配備記録にある。WASM・ネイティブソース・GLide stage2パッチ・メモリ/Asyncify/描画設定は今回の3版で変更していない。端末のログ/ステート/ロールバック設定は独立。ロールバックは既定OFF。

## 調査の推移

1. [6de02f36](N64_RECOVERY_LOG_6de02f36_20261215.md): 復元後ゲーム描画0でもVI/swapだけでstableとなった誤判定。999.0.9で対応し、数値だけの匿名fixtureと回帰試験を追加。
2. [56a6eabe](N64_RECOVERY_LOG_56a6eabe_20261215.md): TLB例外なしで描画/音声供給が停止し、検知/履歴保護の条件に入らず。正常な静止/無音場面との確実な区別はできない。ユーザーは推定条件の拡張を保留し、先にPure比較を指定。供給停止判定の拡張を勝手に実装しない。
3. [3cb1452c](N64_RECOVERY_LOG_3cb1452c_20261216.md): Cached/E-AS32。例外前13980fまでの10世代保護と自動復旧が働いたが、復元直後VI6で別のTLB例外。13920fへの再走要求で記録が途絶え、候補2の結末は不明。
4. [13980fの添付state](N64_CHECKPOINT_3cb1452c_13980_20261216.md): payload/ROM同一性を確認し、保存RAMに0x8007142c〜0x80084410未満の77,796bytes連続0を確認。両例外vectorの飛び先0x80076174も含まれる。例外前stateを正常とみなせない。古いデコード済み命令が変化を隠していた可能性はあるが、writerと最初の破損時刻は不明。

ゲストRDRAM内の誤書込みとWASMメモリ外アクセスを混同しない。今回のデータは範囲外writeを直接捕らえたものではない。Pureによって停止が解決したとは確認していない。次の対象は対象RAMの最初の変更とCPU/DMA/描画各経路のwriter。

## 検証・取り扱い

- 最終実装のNode試験175件、Python配布/配備21件成功。WebKit/A/Pure、Chromium/E-AS512/Pureで実描画・10世代state・2回の新規WASM復元・ログ継続・RESETのCached/Pure切替を確認。
- 既定Cached/ログOFF、IRQ合成ROMも成功。13980f調査時はE-AS32/Cached/WebKitのIRQ合成ROMで2回の復元と描画再開を確認。商用ROMの復元成功とは扱わない。
- 999.0.9の既存総合試験は667×300で操作ボタン重なりが旧版でも再現。詳細は999.0.9記録。元検査を緩めず、隔離ランナーの844×390で後続のN64/GB/Transfer Pak/SAV/EXITを確認した。すべての総合試験が無条件に成功したと報告しない。
- 公開更新操作/資材/source ZIPの整合性、通常版不変を確認。iPhone実機のPure比較とメモリ書込み元の計測は未実施。
- 元ログ・ROM・SAV・展開RAM・.n64repro・ブラウザの実行証拠はignored dist/かユーザーのDownloadsのみ。Gitへ含めるのはソース/試験/数値fixture/調査記録。privateな入力はclone先には存在しない。
- 商用ROM操作は手動、合成ROMは自律検証、独立labの既存サーバー/配備/固定参照資材には変更しない方針を維持。実際の再現データを動かす場合は現行指示と適用AGENTS.mdを再確認する。
