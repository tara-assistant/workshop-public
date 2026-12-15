// Temporary compatibility entry point for the existing Pages build setting.
// Remove this folder after Pages is switched to portfolio/build-pages.mjs.
import { buildPages } from '../../portfolio/build-pages.mjs';
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) {
  throw new Error('Usage: node tools/app-hub/build-pages.mjs [--out <new-public-output>].');
}
await buildPages(args[1] || 'dist');
