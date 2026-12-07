// Publishes the app's code to the cloud (EAS Update, channel "preview"): the iPhone opens it in Expo Go and the
// Android APK downloads it, without a laptop running `npx expo start`.
//
// The update always talks to the server on Vercel, whatever is in this computer's .env.local (which may point to a
// local server): the address is taken from eas.json, the same one the APK is built with. A variable already set in
// the environment wins over the .env files Expo reads.
//
// Usage (from mobile/): npm run cloud:update -- --message "What changed"
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const easConfig = JSON.parse(readFileSync(new URL("../eas.json", import.meta.url), "utf8"));
const apiUrl = easConfig.build.preview.env.EXPO_PUBLIC_API_URL;

// The command runs through the shell (npx is npx.cmd on Windows), which splits arguments on spaces, so each one is
// quoted: the message "What changed" must reach eas-cli as one argument.
const quote = (arg) => `"${arg.replace(/"/g, '\\"')}"`;

console.log(`Publishing the update with EXPO_PUBLIC_API_URL=${apiUrl}`);
const args = ["eas-cli", "update", "--channel", "preview", "--environment", "preview", ...process.argv.slice(2)].map(quote);
const result = spawnSync("npx", args, {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, EXPO_PUBLIC_API_URL: apiUrl },
});
process.exit(result.status ?? 1);
