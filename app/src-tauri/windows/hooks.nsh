; NEMU. のインストーラーに足す処理（tauri.conf.json の bundle.windows.nsis.installerHooks から読む）。#176

; 入れ終わったら、アイコンが変わったことを Windows に知らせる。
; 前の版を入れた PC に上書きで入れると、Windows のアイコンのキャッシュが残っていて、
; デスクトップのショートカットやスタートメニューに前のアイコンが出続けることがあるため。
; いまのアイコンは仮のもので、あとでデザインを直す予定（#135）。直したときも、これで新しいアイコンに替わる。
!macro NSIS_HOOK_POSTINSTALL
  ; SHCNE_ASSOCCHANGED（0x08000000）を SHCNF_FLUSH（0x1000）で送り、アイコンのキャッシュを読み直させる
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  ; Windows 10／11 のアイコンのキャッシュも作り直させる（無くても入れるのは止めない）
  Exec '"$SYSDIR\ie4uinit.exe" -show'
!macroend
