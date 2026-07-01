// Metro configuration for the monorepo.
// The mobile app lives at apps/mobile and consumes packages/shared, which sits
// outside the app root — so Metro must watch the monorepo root and resolve
// modules from both the app's and the root's node_modules.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch the whole monorepo so changes in packages/shared are picked up.
config.watchFolders = [monorepoRoot];

// Resolve modules from the app first, then fall back to the monorepo root.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

module.exports = config;
