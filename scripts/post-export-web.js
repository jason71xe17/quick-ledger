const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');

// 1. Copy Ionicons font out of node_modules so Vercel never ignores it
const fontSrcDir = path.join(
  distDir,
  'assets',
  'node_modules',
  '@expo',
  'vector-icons',
  'build',
  'vendor',
  'react-native-vector-icons',
  'Fonts'
);
const fontDestDir = path.join(distDir, 'fonts');
fs.mkdirSync(fontDestDir, { recursive: true });
if (fs.existsSync(fontSrcDir)) {
  const ioniconFile = fs
    .readdirSync(fontSrcDir)
    .find((f) => f.startsWith('Ionicons.') && f.endsWith('.ttf'));
  if (ioniconFile) {
    fs.copyFileSync(
      path.join(fontSrcDir, ioniconFile),
      path.join(fontDestDir, 'Ionicons.ttf')
    );
  }
}

// 2. Find current web JS bundle hash
const jsDir = path.join(distDir, '_expo', 'static', 'js', 'web');
let bundleRel = '';
let bundleHash = 'v1';
if (fs.existsSync(jsDir)) {
  const jsFile = fs
    .readdirSync(jsDir)
    .find((f) => f.startsWith('index-') && f.endsWith('.js'));
  if (jsFile) {
    bundleRel = `/_expo/static/js/web/${jsFile}`;
    const m = jsFile.match(/^index-([a-f0-9]+)\.js$/i);
    if (m) bundleHash = m[1].slice(0, 8);
  }
}

// 3. Write manifest.json
const manifest = {
  name: '秒記 QuickLedger',
  short_name: '秒記',
  description: '個人快速記帳、訂閱、貸款、配息與定期定額管理',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'portrait',
  theme_color: '#0F172A',
  background_color: '#0F172A',
  lang: 'zh-Hant',
  icons: [
    {
      src: '/favicon.ico',
      sizes: '48x48 64x64 192x192',
      type: 'image/x-icon',
      purpose: 'any',
    },
  ],
};
fs.writeFileSync(
  path.join(distDir, 'manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);

// 4. Write sw.js with current bundle hash for automatic cache refresh
const precacheUrls = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.ico',
  '/fonts/Ionicons.ttf',
  ...(bundleRel ? [bundleRel] : []),
];
const swContent = `const CACHE_NAME = 'quick-ledger-${bundleHash}';
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/_vercel/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      });
    })
  );
});
`;
fs.writeFileSync(path.join(distDir, 'sw.js'), swContent, 'utf8');

// 5. Write vercel.json with Ionicons font rewrite + SPA rewrite + cache headers
const vercelConfig = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  rewrites: [
    {
      source: '/assets/(.*)Ionicons(.*)\\.ttf',
      destination: '/fonts/Ionicons.ttf',
    },
    {
      source:
        '/((?!_expo/|_vercel/|fonts/|favicon\\.ico|manifest\\.json|sw\\.js|metadata\\.json).*)',
      destination: '/index.html',
    },
  ],
  headers: [
    {
      source: '/sw.js',
      headers: [
        { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
      ],
    },
    {
      source: '/_expo/static/(.*)',
      headers: [
        { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
      ],
    },
  ],
};
fs.writeFileSync(
  path.join(distDir, 'vercel.json'),
  JSON.stringify(vercelConfig, null, 2) + '\n',
  'utf8'
);

// 6. Preserve Vercel project link inside dist/.vercel/project.json
const vercelMetaDir = path.join(distDir, '.vercel');
fs.mkdirSync(vercelMetaDir, { recursive: true });
fs.writeFileSync(
  path.join(vercelMetaDir, 'project.json'),
  JSON.stringify({
    projectId: 'prj_p1QRYlnu6qvURiyVmW4qGDn1Mx5g',
    orgId: 'team_JKgEtwZLsIZkULQMU8LXGVsz',
  }) + '\n',
  'utf8'
);

// 7. Patch dist/index.html with lang="zh-Hant", PWA meta, manifest, Ionicons @font-face & SW
const indexPath = path.join(distDir, 'index.html');
if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');
  html = html.replace('<html lang="en">', '<html lang="zh-Hant">');

  if (!html.includes('rel="manifest"')) {
    html = html.replace(
      '<link rel="icon" href="/favicon.ico"/></head>',
      `  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="秒記">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <link rel="manifest" href="/manifest.json" />
  <style>
    @font-face {
      font-family: 'ionicons';
      src: url('/fonts/Ionicons.ttf') format('truetype');
      font-display: swap;
    }
    @font-face {
      font-family: 'Ionicons';
      src: url('/fonts/Ionicons.ttf') format('truetype');
      font-display: swap;
    }
  </style>
<link rel="icon" href="/favicon.ico"/></head>`
    );
  }

  if (!html.includes('serviceWorker.register')) {
    html = html.replace(
      '</body>',
      `  <script>
    if ('serviceWorker' in navigator) {
      var hadController = !!navigator.serviceWorker.controller;
      var refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (hadController && !refreshing) {
          refreshing = true;
          window.location.reload();
        }
      });
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('/sw.js').then(function (reg) {
          document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') {
              reg.update().catch(function () {});
            }
          });
        }).catch(function () {});
      });
    }
  </script>
</body>`
    );
  }

  if (!html.includes('/_vercel/insights/script.js')) {
    html = html.replace(
      '</body>',
      `  <script defer src="/_vercel/insights/script.js"></script>
</body>`
    );
  }

  fs.writeFileSync(indexPath, html, 'utf8');
}

console.log(`post-export-web complete (cache: quick-ledger-${bundleHash})`);
