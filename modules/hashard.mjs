#!/usr/bin/env node
// hashard.mjs — shard .webp files by SHA-256 content into 256 hash-prefix folders
// Usage: node hashard.mjs [dir] [--dry-run] [--all]

import { readdir, stat, mkdir, rename, rmdir } from 'node:fs/promises';
import { extname, join, basename, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage:
  node hashard.mjs [dir] [options]

Options:
  --dry, --dry-run  Preview changes without moving or renaming files
  --all             Scan existing 2-hex shard folders as well
  --help, -h        Show this help message

Default behavior:
  Scans directories under [dir], but skips 2-hex shard folders such as 00/ and ff/.`);
  process.exit(0);
}

const dryRun = args.includes('--dry') || args.includes('--dry-run');
const scanAll = args.includes('--all');
const dir = resolve(args.find(arg => !arg.startsWith('--')) ?? '.');

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function walk(directory, files = [], directories = []) {
  directories.push(directory);

  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = join(directory, entry.name);

    if (
      entry.isDirectory() &&
      !scanAll &&
      directory === dir &&
      /^[0-9a-f]{2}$/i.test(entry.name)
    ) {
      continue;
    }

    if (entry.isDirectory()) {
      await walk(fullPath, files, directories);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.webp')) {
      files.push(fullPath);
    }
  }

  return { files, directories };
}

function displayPath(path) {
  return relative(dir, path) || basename(path);
}

async function sha256File(path) {
  const hash = createHash('sha256');

  await new Promise((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', resolve);
    stream.on('error', reject);
  });

  return hash.digest('hex');
}

function stripHashPrefix(name) {
  const match = name.match(/^([0-9a-f]{8})\s+(.+)$/i);
  return match ? match[2] : name;
}

function appendSuffix(name, suffix) {
  const extension = extname(name);
  const stem = basename(name, extension);
  return `${stem} (${suffix})${extension}`;
}

async function findAvailableDestination(destinationDirectory, name, reservedDestinations) {
  const desired = join(destinationDirectory, name);
  if (!(await pathExists(desired)) && !reservedDestinations.has(desired)) return desired;

  for (let suffix = 2; ; suffix++) {
    const candidate = join(destinationDirectory, appendSuffix(name, suffix));
    if (!(await pathExists(candidate)) && !reservedDestinations.has(candidate)) return candidate;
  }
}

const rootStat = await stat(dir).catch(() => null);
if (!rootStat?.isDirectory()) {
  console.error(`Not a directory: ${dir}`);
  process.exit(1);
}

const { files, directories } = await walk(dir);
console.log(`Found ${files.length} WebP file(s) under ${dir}`);
if (!scanAll) console.log('Skipping direct 2-hex shard folders (use --all to scan them)');
if (dryRun) console.log('DRY RUN - no files or folders will be changed\n');

let moved = 0;
let skipped = 0;
let renamed = 0;
const movedSources = new Set();
const reservedDestinations = new Set();

for (const source of files) {
  const currentName = basename(source);
  const originalName = stripHashPrefix(currentName);
  const digest = await sha256File(source);
  const folderPrefix = digest.slice(0, 2);
  const filenamePrefix = digest.slice(2, 10);
  const prefixedName = `${filenamePrefix} ${originalName}`;
  const destinationDirectory = join(dir, folderPrefix);
  const expectedDestination = join(destinationDirectory, prefixedName);

  if (source === expectedDestination) {
    console.log(`SKIP  ${displayPath(source)} (already in ${folderPrefix}/)`);
    console.log(`       ${resolve(expectedDestination)}\n`);
    skipped++;
    continue;
  }

  if (dryRun) {
    const destination = await findAvailableDestination(destinationDirectory, prefixedName, reservedDestinations);
    reservedDestinations.add(destination);
    movedSources.add(source);
    const action = destination === expectedDestination ? 'MOVE' : 'RENAME';
    console.log(`${action} ${displayPath(source)} -> ${displayPath(destination)}`);
  } else {
    await mkdir(destinationDirectory, { recursive: true });
    const destination = await findAvailableDestination(destinationDirectory, prefixedName, reservedDestinations);
    reservedDestinations.add(destination);

    if (destination === expectedDestination) {
      console.log(`MOVE  ${displayPath(source)} -> ${displayPath(destination)}`);
    } else {
      console.log(`RENAME ${displayPath(source)} -> ${displayPath(destination)} (collision)`);
      renamed++;
    }

    await rename(source, destination);
    movedSources.add(source);
    moved++;
  }
}

let removedDirectories = 0;

const directoriesToCheck = [...directories]
  .filter(directory => directory !== dir)
  .sort((a, b) => b.length - a.length);

async function wouldBeEmpty(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => null);
  if (!entries) return false;

  for (const entry of entries) {
    const fullPath = join(directory, entry.name);

    if (entry.isDirectory()) {
      if (!(await wouldBeEmpty(fullPath))) return false;
    } else if (!movedSources.has(fullPath)) {
      return false;
    }
  }

  return true;
}

for (const directory of directoriesToCheck) {
  if (directory === dir || !(await pathExists(directory))) continue;

  if (dryRun) {
    if (await wouldBeEmpty(directory)) {
      console.log(`REMOVE ${displayPath(directory)} (empty)`);
      removedDirectories++;
    }
  } else {
    try {
      await rmdir(directory);
      console.log(`REMOVE ${displayPath(directory)} (empty)`);
      removedDirectories++;
    } catch (error) {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') throw error;
    }
  }
}

console.log(`\nMoved: ${moved}, Renamed: ${renamed}, Skipped: ${skipped}, Empty folders removed: ${removedDirectories}${dryRun ? ' (dry run)' : ''}`);   