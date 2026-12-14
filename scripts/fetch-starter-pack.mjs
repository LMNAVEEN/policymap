// Downloads Microsoft's public B2C custom policy starter pack into vendor/starter-pack.
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';

const target = 'vendor/starter-pack';
if (existsSync(target)) {
  console.log(`${target} already exists`);
} else {
  execSync(
    `git clone --depth 1 https://github.com/Azure-Samples/active-directory-b2c-custom-policy-starterpack.git ${target}`,
    { stdio: 'inherit' },
  );
}
