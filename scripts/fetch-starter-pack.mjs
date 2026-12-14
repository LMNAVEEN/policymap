// Downloads Microsoft's public B2C custom policy starter pack into vendor/starter-pack.
// Pinned to one commit, with no line-ending conversion, so every machine (Windows included)
// gets exactly the bytes Microsoft published and the tests see the same files everywhere.
import { existsSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';

const target = 'vendor/starter-pack';
const repo = 'https://github.com/Azure-Samples/active-directory-b2c-custom-policy-starterpack.git';
const commit = 'fc39b7dbf7648dcfbcd5d511b49da6583671128c'; // 2024-07-08, also recorded in src/demo/starter-pack/SOURCE.md

if (existsSync(target)) {
  console.log(`${target} already exists`);
} else {
  mkdirSync(target, { recursive: true });
  const git = (args) => execSync(`git -c core.autocrlf=false -c core.eol=lf ${args}`, { cwd: target, stdio: 'inherit' });
  git('init -q');
  git('config core.autocrlf false');
  git(`remote add origin ${repo}`);
  git(`fetch -q --depth 1 origin ${commit}`);
  git('checkout -q FETCH_HEAD');
}
