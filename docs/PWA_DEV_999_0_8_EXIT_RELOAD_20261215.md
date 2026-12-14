# N64 EXIT後のページ再読み込み / 開発版999.0.8

## 要求・対象

終了待機だけではSTART→EXIT→STARTの問題が解決しなかったため、正常なN64終了後にページを再読み込みする。SAV同期・サーバー実行ロックの解放を確認し、ログイン状態を維持してN64起動画面へ戻す。基準は配備済み999.0.7（snapshot20261214T202148Z）。先行の自動復旧・終了待機・N64コントローラー配置/キー設定を維持する。

## 処理順序と判断

1. 既存のN64 EXIT確認・SAV同期を完了する。SAV保留中は従来の破棄確認を尊重し、サーバー保存済みSAVを維持する。
2. 既存のfencing付きPOST /game/stopを呼び、追加のGET /game/statusが明示的にactive=falseであることを確認する。通信エラー・active=true・不正応答の場合はジャーナルを残し、再読み込みを行わない。
3. ジャーナル削除と999.0.6のN64 close()完了を待つ。ログ・ステート・AudioContext終了が済む前に再読み込みしない。
4. runをnullにして、beforeunloadの未終了警告やpagehideのSAV採取が発動しないようにする。
5. sessionStorageへschema/scope/path/result/createdだけの戻り先情報を保存する。ROM/SAV/認証情報は含めない。保存できなければ自動再読み込みを止める。
6. 旧ページは再読み込み待ち状態にしてSTARTを無効化し、START処理の入口でも止める。次のゲームロックを旧ページから作らない。location.reload()を1回呼ぶ。pagehideで旧ページのWeb Lockを解放する。
7. 新しいページでは既存のsessionStorageの認証セッションでログインし、同じアカウント・配信パス・15分以内の戻り先情報を1回だけ消費する。N64選択プリセットを復元し、メインメニューを経由せずN64起動画面を表示する。ROMは自動起動しない。

認証切れ時はログインが必要。同じアカウントでのログイン成功後、有効な戻り先情報があればN64画面へ戻る。別アカウント・別パス・期限切れ・破損した目印は破棄する。目印を消費した後の通常の手動再読み込みは従来どおりメインメニューに戻る。
GB/MOBILE/ROOMのEXITに自動再読み込みを追加しない。WASM/ネイティブソース/メモリ/Asyncify容量/描画設定は変更しない。

## 自動確認範囲

引き続き実機の改善確認はユーザーが行う。ブラウザやROMは起動しない。
構文・version/cache整合性・差分を確認。単体確認7件（新規5件と終了待機2件）で、戻り先の1回限りの消費、同一アカウント/パス/期限、SAV同期と明示破棄の区別、保存失敗、inactive状態の確認、従来の終了待機を確認する。
配布ビルド/VPSステージング/配備後HTTPSの全資材・source ZIPをhash照合する。

## 手動確認

「最新版に更新」で999.0.8を確認し、同じ構成・ROMでSTART→EXIT→STARTを繰り返す。
正常EXIT後にページが1回再読み込みされ、ログイン状態とROM/Transfer Pak選択を維持してN64起動画面に戻ること、ゲームが自動起動しないことを確認する。
サーバー実行中扱い・意図しないメインメニュー復帰が残るかを確認する。ログ/state履歴・自動復旧設定・キー/配置設定が保持されることも確認する。


## 配備結果（完了）

- 開発版999.0.8 / snapshot20261214T203301Zを `/home/yuska/hp/integral-emulator_pwa_dev` へ配備。backup: `/home/yuska/integral-pwa-dev/backups/20261214T203301Z`。
- 公開変更はapp.js/index.html/manifest.json/service-worker.jsと追加のn64-exit-return.jsの5件。N64 Runtime・コントローラー・レイアウト・自動復旧の資材は999.0.7とhash不変。
- HTTPSで86公開資材、source ZIP全311ファイル、完全native source・GLideN64 stage2・9構成のhashを確認。通常版0.2.4の47資材/current.jsonとAPI/Relay/GatewayのPID・状態・再起動回数は不変。
- Source ZIP: https://kanachan.mydns.jp/integral-emulator_pwa_dev/source/INTEGRAL_PWA_999.0.8_20261214T203301Z_SOURCE.zip
- Source SHA-256: `7e567a40d1ddad13123af50d1793619d8a7d028033adb8b28846d09e070b23f9`
- Manifest SHA-256: `eed57851fb52df68b771cd8110e3e6de6778d08ab2699e46b740f7e15f4cfe05`
- Static tar SHA-256: `70ed3d781cde7045879cc6ad30d88ef49cc928f00578595e4b8e293ed7850e0d`
- Dev current.json SHA-256: `5d97e77124671cff07dd22f5536690a5633500e28c6336f1816c7c7b740b41ae`。公開cache: `5f790ab6d2c26a16`。
- 証拠は `dist/pwa-dev-999.0.8-exit-reload-20261215/summary.json` / `exit-unit-tests.log` / `public-verification.json` / `deploy-result.json`。ブラウザ・ROMは起動していない。実機の改善確認はユーザー側で行う。
- 配備時点では先行999.0.5〜999.0.7の作業ツリーを維持したまま999.0.8を追加。その後のユーザー依頼に従い、999.0.5〜999.0.8の変更・検証記録をまとめてcommit/pushの対象とする。検証用dist/・ROM・SAV・実行ログはGit対象外を維持する。
