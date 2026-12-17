// Serves the game for a desktop browser: npm run game:serve → http://localhost:8090
// (preview.html is the character contact sheet used while sculpting).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../../tools/serve.mjs";

const port = Number(process.env.PORT || 8090);
startServer(port, join(dirname(fileURLToPath(import.meta.url)), "..", "web")).then(() => console.log(`The Unlit Fallows at http://localhost:${port}`));
