//@ts-check

'use strict';

const path = require('path');
const fs = require('fs-extra');
const webpack = require('webpack');

//@ts-check
/** @typedef {import('webpack').Configuration} WebpackConfig **/

/** @type WebpackConfig */
const extensionConfig = {
  target: 'node', // VS Code extensions run in a Node.js-context 📖 -> https://webpack.js.org/configuration/node/
  mode: 'none', // this leaves the source code as close as possible to the original (when packaging we set this to 'production')

  entry: './src/extension.ts', // the entry point of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
  output: {
    // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
    path: path.resolve(__dirname, 'dist'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
    clean: true,
  },
  externals: {
    vscode: 'commonjs vscode', // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
    // modules added here also need to be added in the .vscodeignore file
  },
  plugins: [
    {
      apply(compiler) {
        compiler.hooks.thisCompilation.tap('EmojiAssets', (compilation) => {
          compilation.hooks.processAssets.tap(
            { name: 'EmojiAssets', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
            () => {
              const directory = path.dirname(require.resolve('@twemoji/svg/package.json'));
              for (const file of fs.readdirSync(directory)) {
                if (!/^[a-f0-9-]+\.svg$/.test(file)) continue;
                compilation.emitAsset(`emoji/${file}`, new webpack.sources.RawSource(fs.readFileSync(path.join(directory, file))));
              }
            },
          );
        });
      },
    },
  ],
  resolve: {
    // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
    extensions: ['.ts', '.js'],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader',
          },
        ],
      },
    ],
  },
  devtool: 'nosources-source-map',
  infrastructureLogging: {
    level: 'log', // enables logging required for problem matchers
  },
  optimization: {
    // Explicitly enable minification
    minimize: true,
  },
};
module.exports = [extensionConfig];
