// Metro（アプリの JavaScript をまとめる道具）の設定。
// Web（Next.js）と共有する画面に依存しない処理（../src/lib）を、コピーせずにアプリからも読めるようにする（D-037・Issue #135）。
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../src/lib")];

module.exports = config;
