# 仮想デスクトップの実験

外部監査の 差2「使う人と別の場所で操作」を、Windows 11 の仮想デスクトップで試す（こうのすけ 12/8 の選択）。
メモ帳を NEMU. 用の仮想デスクトップに移して、使う人の画面を変えずに UI Automation で読めるか・文字を入れられるか・PrintWindow で撮れるかを確かめる。

```
cd prototypes/virtual-desktop
cargo run --release
```

メモ帳が一瞬開いて消える（保存はしない）。行の頭が OK / NG。仮想デスクトップは非公開の COM（`winvd`、Windows 11 24H2 26100.2605 以上）で動かす。
