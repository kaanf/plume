// Build the Safari Web Extension and the macOS app that carries it.
//
//   npm run package                          ad hoc signature ("Sign to Run Locally"),
//                                            needs no Apple Developer account
//   PLUME_TEAM_ID=ABCDE12345 npm run package  signs with that team's development certificate
//
// Output: safari/build/plume.app and plume.zip.

import { execFileSync } from 'child_process';
import { cpSync, readFileSync, rmSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

if (process.platform !== 'darwin') {
  console.error('Packaging needs macOS with Xcode.');
  process.exit(1);
}

run('node', ['build.mjs']);

const { version } = JSON.parse(readFileSync(resolve(root, 'dist/manifest.json'), 'utf8'));
const team = process.env.PLUME_TEAM_ID;
const signing = team
  ? [`DEVELOPMENT_TEAM=${team}`]
  : ['CODE_SIGN_STYLE=Manual', 'CODE_SIGN_IDENTITY=-', 'DEVELOPMENT_TEAM='];

run('xcodebuild', [
  '-project', 'safari/plume/plume.xcodeproj',
  '-scheme', 'plume',
  '-configuration', 'Release',
  '-derivedDataPath', 'safari/build/DerivedData',
  '-quiet',
  `MARKETING_VERSION=${version}`,
  ...signing,
  'build',
]);

const app = resolve(root, 'safari/build/plume.app');
rmSync(app, { recursive: true, force: true });
const products = resolve(root, 'safari/build/DerivedData/Build/Products/Release');
cpSync(resolve(products, 'plume.app'), app, {
  recursive: true,
  verbatimSymlinks: true,
});
// Safari lists every copy of the app it finds as its own extension, so the
// build product must not stay next to the copy.
rmSync(resolve(products, 'plume.app'), { recursive: true, force: true });
rmSync(resolve(products, 'plume Extension.appex'), { recursive: true, force: true });

rmSync(resolve(root, 'plume.zip'), { force: true });
run('ditto', ['-c', '-k', '--keepParent', app, resolve(root, 'plume.zip')]);
console.log(`safari/build/plume.app and plume.zip created (${team ? 'team ' + team : 'ad hoc signature'})`);
