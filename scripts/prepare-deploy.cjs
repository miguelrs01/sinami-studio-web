const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function copyFile(sourceRelativePath, destinationRelativePath) {
  const sourcePath = path.join(rootDir, sourceRelativePath);
  const destinationPath = path.join(distDir, destinationRelativePath);
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  fs.copyFileSync(sourcePath, destinationPath);
}

copyFile('CNAME', 'CNAME');
copyFile('index-party.html', path.join('apps', 'yo-nunca', 'play-party', 'index.html'));

// Admin pages remain local. Fail closed if Vite copies one into the public build.
function assertNoLocalAdmins(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const item = path.join(dir, entry.name);
    if (entry.isDirectory()) assertNoLocalAdmins(item);
    else if (/^admin(?:[-_.]|$)/i.test(entry.name)) {
      throw new Error(`Local-only admin asset would be published: ${path.relative(distDir, item)}`);
    }
  }
}
assertNoLocalAdmins(distDir);
