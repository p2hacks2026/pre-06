# PR #322（feature/311-smooth-interrupt）の録画

TUF の実機（Windows 11、画面 1920×1080・拡大 125%）で、`npm run app`（tauri dev）を動かして録画した。

- before：PR の分かれ目の main（ea6a827）。いまの main は climb などの変更が入っていて、動きの違いが PR のせいか分からなくなるので、分かれ目にした
- after：PR の先頭（fcd3c33）
- `window.nemu.send` で同じ指示を送った（本物のマウスは使わない）。録画は 60fps の gdigrab
- `*-compare.mp4`：左が before、右が after（60fps、ふつうの速さ）
- `*-compare-halfspeed.gif`：同じものを半分の速さで（60fps の全部のフレーム）
- `frames-*.png`：となりあうフレームを並べたもの。上が before、下が after（grab は before・after で別のファイル）

| ファイル | 送った指示 |
| --- | --- |
| scroll-type | `scroll`（下、6 秒）→ 1.8 秒後に `typeText "NEMU."` |
| crouch-walk | `crouch`（5 秒）→ 1.5 秒後に `walkTo`（左へ 220px） |
| jump | `jump` |
| grab | `sample: grab`（つかんで持ち上げ、ゆらして下ろし、はなす） |
