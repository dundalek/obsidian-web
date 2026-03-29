const path = require("path");
const CopyPlugin = require("copy-webpack-plugin");
const srcDir = path.join(__dirname, "..", "src");
const { DefinePlugin } = require("webpack");

const { v4: uuidv4 } = require("uuid");

const targetBrowser = process.env.TARGET_BROWSER || "chrome";

module.exports = {
  entry: {
    popup: path.join(srcDir, "popup.tsx"),
    options: path.join(srcDir, "options.tsx"),
    handlebars: path.join(srcDir, "handlebars.ts"),
    background: path.join(srcDir, "service_worker.ts"),
  },
  output: {
    path: path.join(__dirname, "../dist/js"),
    filename: "[name].js",
  },
  optimization: {
    splitChunks: {
      name: "vendor",
      chunks(chunk) {
        return chunk.name !== "background";
      },
    },
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: "ts-loader",
        exclude: /node_modules/,
      },
      {
        test: /\.css$/i,
        use: ["css-loader"],
      },
    ],
  },
  resolve: {
    extensions: [".ts", ".tsx", ".js"],
    alias: {
      handlebars: "handlebars/dist/handlebars.min.js",
    },
  },
  plugins: [
    new CopyPlugin({
      patterns: [
        {
          from: ".",
          to: "../",
          context: "public",
          globOptions: {
            ignore: ["**/manifest.json"],
          },
        },
        {
          from: "public/manifest.json",
          to: "../manifest.json",
          transform(content) {
            const manifest = JSON.parse(content.toString());

            if (targetBrowser === "firefox") {
              manifest.background = {
                scripts: ["js/background.js"],
              };

              // Firefox doesn't support manifest.sandbox
              // CSP relaxation for eval in sandboxed pages is handled via iframe sandbox="allow-scripts" attribute instead
              delete manifest.sandbox;

              manifest.web_accessible_resources[0].resources.push(
                "js/vendor.js",
                "js/handlebars.js"
              );

              manifest.browser_specific_settings = {
                gecko: {
                  id: "obsidian-web@coddingtonbear.net",
                  strict_min_version: "109.0",
                },
              };
            }

            return JSON.stringify(manifest, null, 2);
          },
        },
        { from: "src/styles.css", to: "../styles.css" },
      ],
      options: {},
    }),
    new DefinePlugin({
      BUILD_ID: JSON.stringify(uuidv4()),
      TARGET_BROWSER: JSON.stringify(targetBrowser),
    }),
  ],
};
