; NEMU. のインストーラーに足す処理（tauri.conf.json の bundle.windows.nsis.installerHooks から読む）。#176
;
; ショートカットとタスクバーのアイコンは、NEMU. が起動したときに、選んでいるアイコンの .ico
; （中身から決めた名前なので、絵が変わればファイル名も変わる）に向け直す（src/shortcut_icon.rs）。
; ここでは、入れ直した exe が変わったことを、その exe についてだけエクスプローラーに知らせる。
; PC 全体のアイコンのキャッシュは読み直さない。
; いまのアイコンは仮のもので、あとでデザインを直す予定（#135）。

!macro NSIS_HOOK_POSTINSTALL
  ; SHCNE_UPDATEITEM（0x2000）を SHCNF_PATHW（0x0005）で、NEMU. の exe についてだけ送る
  System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x0005, w "$INSTDIR\${MAINBINARYNAME}.exe", p 0)'
  DetailPrint "NEMU. のアイコンが変わったことを Windows に知らせました"
!macroend
