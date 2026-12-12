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

; Copilot キーの置き換え（src/hear/copilot_key.rs）：アンインストールするとき、NEMU. が書きかえる前の Windows の設定に戻す。
; 変える前の値は HKCU\Software\NEMU\CopilotKey にある（Had… が "1" なら値があった、"0" ならなかった）。
; 入れ直しでもここを通るが、置き換えがオンなら、NEMU. が次に起動したときにもう一度書きかえる
!macro NEMU_RESTORE_COPILOT_VALUE NAME
  ReadRegStr $1 HKCU "Software\NEMU\CopilotKey" "Had${NAME}"
  StrCmp $1 "1" 0 +4
    ReadRegStr $2 HKCU "Software\NEMU\CopilotKey" "${NAME}"
    WriteRegStr HKCU "Software\Microsoft\Windows\Shell\BrandedKey" "${NAME}" $2
    Goto +2
  DeleteRegValue HKCU "Software\Microsoft\Windows\Shell\BrandedKey" "${NAME}"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ReadRegStr $0 HKCU "Software\NEMU\CopilotKey" "Active"
  StrCmp $0 "1" 0 nemu_copilot_done
    !insertmacro NEMU_RESTORE_COPILOT_VALUE "BrandedKeyChoiceType"
    !insertmacro NEMU_RESTORE_COPILOT_VALUE "AppAumid"
    DeleteRegKey HKCU "Software\NEMU\CopilotKey"
    DetailPrint "Copilot キーの Windows の設定を、NEMU. を入れる前に戻しました"
  nemu_copilot_done:
!macroend
