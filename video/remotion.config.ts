// 動画の書き出しの設定（Remotion）。app/src の体・動き・見た目をそのまま読みこむ。
import path from "node:path";
import { Config } from "@remotion/cli/config";

const app = path.resolve(process.cwd(), "../app");

Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(92);
// 3D（WebGL）を描く。GPU のない PC・クラウドでも描けるように、ソフトウェアの描画（swangle）にする
Config.setChromiumOpenGlRenderer("swangle");
// タブを並べて描くと、swangle でコマが丸ごと欠けることがあった（12/11 クラウドで確認）。1 枚ずつ描いても 8 秒で約 1 分
Config.setConcurrency(1);
Config.overrideWebpackConfig((config) => ({
  ...config,
  resolve: {
    ...config.resolve,
    // three・three-vrm・フォントは video/ に入れず、アプリと同じもの（app/node_modules）を 1 つだけ使う
    modules: [...(config.resolve?.modules ?? ["node_modules"]), path.join(app, "node_modules")],
  },
  module: {
    ...config.module,
    rules: [
      ...(config.module?.rules ?? []),
      // VRM のモデルはファイルの URL として読みこむ
      { test: /\.vrm$/, type: "asset/resource" },
    ],
  },
}));
