{{flutter_js}}
{{flutter_build_config}}

// Append the release cache-buster from index.html to the Dart entrypoint.
// Cloudflare caches the shared main.dart.js URL for four hours; a per-build
// URL keeps every deployment on its freshly built bundle.
(function () {
  var assetQuery = window.__bazarBeeAssetQuery || '';
  if (!assetQuery || !_flutter.buildConfig || !Array.isArray(_flutter.buildConfig.builds)) {
    return;
  }
  _flutter.buildConfig.builds.forEach(function (build) {
    if (build && build.mainJsPath === 'main.dart.js') {
      build.mainJsPath = 'main.dart.js' + assetQuery;
    }
  });
})();

// Staging must always load the release that was just deployed. Offline app-shell caching previously
// kept an older home layout alive after a release, so this bootstrap deliberately registers no
// service worker. Static product imagery and engine binaries still use Firebase's bounded cache.
_flutter.loader.load();
