// Copies the local server's runtime libraries (its "dependencies", followed recursively, without
// devDependencies) from rift/node_modules into a release folder.
//
// The release reuses the installed tree instead of reinstalling: a fresh install from rift/yarn.lock
// gets sqlite3 4.0.4, which has no driver for current Node.js, while the working install's sqlite3
// (nested under sqlite/) was compiled on this PC for the Node.js version installed here.
//
// Usage: node copy-runtime-modules.js <rift folder> <target node_modules folder>
const fs = require("fs");
const path = require("path");

const [riftDir, targetModules] = process.argv.slice(2);
if (!riftDir || !targetModules) {
    console.error("usage: node copy-runtime-modules.js <rift folder> <target node_modules folder>");
    process.exit(2);
}

const sourceModules = path.join(riftDir, "node_modules");
const readPackage = dir => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));

// Node's lookup: the package's own node_modules, then each parent node_modules up to the root.
function resolve(name, fromDir) {
    let dir = fromDir;
    while (dir.startsWith(sourceModules) || dir === riftDir) {
        const candidate = path.join(dir, "node_modules", name);
        if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
        if (dir === riftDir) break;
        dir = path.dirname(dir);
    }
    const top = path.join(sourceModules, name);
    return fs.existsSync(path.join(top, "package.json")) ? top : null;
}

const needed = new Set();
function visit(name, fromDir) {
    const dir = resolve(name, fromDir);
    if (!dir) throw new Error("Runtime dependency " + name + " is not installed (needed from " + fromDir + ").");
    if (needed.has(dir)) return;
    needed.add(dir);
    const pkg = readPackage(dir);
    for (const dep of Object.keys(pkg.dependencies || {})) visit(dep, dir);
}

for (const dep of Object.keys(readPackage(riftDir).dependencies || {})) visit(dep, riftDir);

// Copy each top-level package once; nested ones come along inside their parent's folder.
const topLevel = [...needed].filter(dir => path.dirname(dir) === sourceModules
    || path.dirname(path.dirname(dir)) === sourceModules && path.basename(path.dirname(dir)).startsWith("@"));
for (const dir of topLevel) {
    const relative = path.relative(sourceModules, dir);
    fs.cpSync(dir, path.join(targetModules, relative), { recursive: true, dereference: true });
}

console.log("    copied " + topLevel.length + " packages");
