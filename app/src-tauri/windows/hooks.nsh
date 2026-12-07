; NEMU. のインストーラーに足す処理（tauri.conf.json の bundle.windows.nsis.installerHooks から読む）。#176
;
; どの PC に入れても、ショートカット・スタートメニューに新しいアイコンが出るようにする。
; 前の版を入れた PC に上書きで入れると、Windows のアイコンのキャッシュが残っていて、
; 前のアイコンが出続けることがあるため、入れ終わったら Windows にアイコンを読み直させる。
; （動いている前の NEMU. は、Tauri のインストーラーがファイルを置き換える前に閉じる。CheckIfAppIsRunning）
; いまのアイコンは仮のもので、あとでデザインを直す予定（#135）。直したときも、これで新しいアイコンに替わる。

!macro NEMU_REFRESH_ICONS
  ; SHCNE_ASSOCCHANGED（0x08000000）を SHCNF_FLUSH（0x1000）で送り、エクスプローラーにアイコンを読み直させる
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  ; Windows 10／11 のアイコンのキャッシュを作り直させる。インストーラーは 32 ビットなので、
  ; 64 ビットの Windows では Sysnative から本物の System32 のものを呼ぶ。無い・失敗しても、入れるのは止めない
  ${If} ${FileExists} "$WINDIR\Sysnative\ie4uinit.exe"
    ExecWait '"$WINDIR\Sysnative\ie4uinit.exe" -show'
  ${ElseIf} ${FileExists} "$SYSDIR\ie4uinit.exe"
    ExecWait '"$SYSDIR\ie4uinit.exe" -show'
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro NEMU_REFRESH_ICONS
!macroend

; 消したあとも、残ったアイコンのキャッシュを片づける
!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro NEMU_REFRESH_ICONS
!macroend
