const { withAndroidManifest, withMainApplication, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

module.exports = function withTermux(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    manifest['uses-permission'] ??= [];
    if (!manifest['uses-permission'].some((p) => p.$['android:name'] === 'com.termux.permission.RUN_COMMAND')) {
      manifest['uses-permission'].push({ $: { 'android:name': 'com.termux.permission.RUN_COMMAND' } });
    }
    manifest.queries ??= [];
    if (!manifest.queries.length) manifest.queries.push({});
    manifest.queries[0].package ??= [];
    if (!manifest.queries[0].package.some((p) => p.$['android:name'] === 'com.termux')) {
      manifest.queries[0].package.push({ $: { 'android:name': 'com.termux' } });
    }
    return mod;
  });
  config = withMainApplication(config, (mod) => {
    if (mod.modResults.language !== 'kt') throw new Error('Termux integration requires a Kotlin MainApplication');
    if (!mod.modResults.contents.includes('add(TermuxPackage())')) {
      const marker = 'PackageList(this).packages.apply {';
      if (!mod.modResults.contents.includes(marker)) throw new Error('Could not register TermuxPackage in MainApplication');
      mod.modResults.contents = mod.modResults.contents.replace(marker, `${marker}\n              add(TermuxPackage())`);
    }
    return mod;
  });
  return withDangerousMod(config, ['android', async (mod) => {
    const packageName = mod.android?.package;
    if (packageName !== 'com.lify.app') throw new Error('Update the Termux module package to match android.package');
    const destination = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java', ...packageName.split('.'));
    fs.mkdirSync(destination, { recursive: true });
    for (const file of ['TermuxPackage.kt', 'TermuxModule.kt']) fs.copyFileSync(path.join(__dirname, 'termux', file), path.join(destination, file));
    return mod;
  }]);
};
