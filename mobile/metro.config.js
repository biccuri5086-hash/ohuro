// Metro（アプリの JavaScript をまとめる道具）の設定。
// Web（Next.js）と共有する画面に依存しない処理（../src/lib）を、コピーせずにアプリからも読めるようにする（D-037・Issue #135）。
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../src/lib")];

// 写真チェックのモデル（.tflite）を、Web の試作と同じファイルのままアプリに同梱する（複製しない。Issue #136）。
// ファイルが台帳（lab/assets.json）のものと同じかは、テスト（tests/mobile/photo.test.ts）と書き出しの確認で見る。
config.watchFolders.push(path.resolve(__dirname, "../public/lab/models"));
config.resolver.assetExts.push("tflite");
// mobile/ の外にあるファイルを同梱するとき、React Native の部品を mobile/node_modules から探せるようにする
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
