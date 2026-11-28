import { defineConfig } from 'vitest/config';

// GitHub Pages のサブパス（/kabu-party/）でも動くよう、相対パスで出力する
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    // Babylon.js と Rapier（wasm 埋め込み）は大きいので、別ファイルにしてキャッシュを効かせる
    chunkSizeWarningLimit: 9000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'babylon', test: /node_modules[\/]@babylonjs/ },
            { name: 'rapier', test: /node_modules[\/]@dimforge/ },
            { name: 'vendor', test: /node_modules/ },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
  },
});
