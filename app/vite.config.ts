import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: {
    // Tauri の dev サーバーは固定ポートで待つので、ポートを固定する
    port: 1420,
    strictPort: true,
    // Rust のビルドで書き換わるファイルまで見張ると、エラーが出て重くなる
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    rolldownOptions: { input: ["index.html", "settings.html", "preview.html"] },
  },
});
