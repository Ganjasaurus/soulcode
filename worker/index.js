const CANONICAL = 'https://soulcode.retrofleshed.com/';
const DOSSIER = 'https://retrofleshed.com/games/soulcode/';
const OG_IMAGE = 'https://retrofleshed.com/og/soulcode.jpg';
const TITLE = 'Soulcode — RetroFleshed';
const DESC = 'Build, play, and export your own 2D and 3D games in a local-first no-code creative game studio with starter worlds, object logic, sprites, and one-click Web or mobile packages.';
const META_DESC = 'Build, play, and export 2D and 3D games in a local-first no-code studio with starter worlds, object logic, sprites, and Web packages.';

const JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  '@id': `${DOSSIER}#work`,
  name: 'Soulcode',
  description: DESC,
  url: CANONICAL,
  mainEntityOfPage: CANONICAL,
  subjectOf: DOSSIER,
  isPartOf: { '@id': 'https://retrofleshed.com/#website' },
  author: {
    '@id': 'https://retrofleshed.com/#marc',
    '@type': 'Person',
    name: 'Marc Macbain',
    url: 'https://retrofleshed.com/about/',
  },
  publisher: {
    '@id': 'https://retrofleshed.com/#org',
    '@type': 'Organization',
    name: 'RetroFleshed',
    url: 'https://retrofleshed.com/',
  },
  isAccessibleForFree: true,
  applicationCategory: 'DesignApplication',
  operatingSystem: 'Web Browser',
  browserRequirements: 'Requires JavaScript, HTML5 Canvas, and WebGL',
  image: OG_IMAGE,
  datePublished: '2026-10-21',
  dateModified: '2026-12-04',
  genre: ['Creative Apps', 'No-Code Studio', '3D'],
}).replaceAll('<', '\\u003c');

const HEAD_SEO = [
  `<meta name="description" content="${META_DESC}" />`,
  '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />',
  `<link rel="canonical" href="${CANONICAL}" />`,
  '<meta property="og:site_name" content="RetroFleshed" />',
  '<meta property="og:type" content="website" />',
  `<meta property="og:title" content="${TITLE}" />`,
  `<meta property="og:description" content="${META_DESC}" />`,
  `<meta property="og:url" content="${CANONICAL}" />`,
  `<meta property="og:image" content="${OG_IMAGE}" />`,
  '<meta property="og:image:width" content="1200" />',
  '<meta property="og:image:height" content="630" />',
  '<meta property="og:image:alt" content="Soulcode on RetroFleshed" />',
  '<meta name="twitter:card" content="summary_large_image" />',
  `<meta name="twitter:title" content="${TITLE}" />`,
  `<meta name="twitter:description" content="${META_DESC}" />`,
  `<meta name="twitter:image" content="${OG_IMAGE}" />`,
  `<script type="application/ld+json">${JSON_LD}</script>`,
  '<style id="rf-hub-style">.rf-hub{position:fixed;left:10px;bottom:10px;z-index:2147483000;padding:4px 9px;background:rgba(11,10,13,.78);color:#8bbe32;border:1px solid rgba(163,76,224,.55);font:700 11px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;text-decoration:none;opacity:.72;transition:opacity .15s,border-color .15s}.rf-hub:hover,.rf-hub:focus-visible{opacity:1;border-color:#8bbe32;outline:2px solid #8bbe32;outline-offset:2px}html.console-kit .rf-hub,:root:fullscreen .rf-hub,.rf-hub-hidden{display:none!important}</style>',
].join('\n');

const BODY_HUB = `<a class="rf-hub" href="${DOSSIER}" title="View Soulcode dossier on RetroFleshed">RetroFleshed</a>\n<noscript><p>Soulcode — ${DESC} Play free at <a href="${DOSSIER}">RetroFleshed</a>.</p></noscript>`;

function rewriteEtag(etag) {
  if (!etag) return null;
  return etag.includes('-seo1') ? etag : etag.replace(/"$/, '-seo1"');
}

function stripSeoEtag(request) {
  const inm = request.headers.get('If-None-Match');
  if (!inm || !inm.includes('-seo1')) return request;
  const headers = new Headers(request.headers);
  headers.set('If-None-Match', inm.replace(/-seo1(?=")/g, ''));
  return new Request(request, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isHtmlMethod = request.method === 'GET' || request.method === 'HEAD';
    const isShellPath = url.pathname === '/' || url.pathname === '/index.html';
    const res = await env.ASSETS.fetch(isShellPath ? stripSeoEtag(request) : request);
    const headers = new Headers(res.headers);
    if (url.hostname.endsWith('.workers.dev')) {
      headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    const ct = headers.get('content-type') || '';
    if (isHtmlMethod && isShellPath && (ct.includes('text/html') || res.status === 304)) {
      const taggedEtag = rewriteEtag(headers.get('ETag'));
      if (taggedEtag) headers.set('ETag', taggedEtag);
      headers.delete('content-length');
      if (res.status === 304 || request.method === 'HEAD') {
        return new Response(null, { status: res.status, statusText: res.statusText, headers });
      }
      let html = await res.text();
      html = html.replace(/<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>\s*/gi, '');
      html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${TITLE}</title>`);
      html = html.replace('</head>', () => `${HEAD_SEO}\n</head>`);
      html = html.replace('</body>', () => `${BODY_HUB}\n</body>`);
      return new Response(html, { status: res.status, statusText: res.statusText, headers });
    }
    if (url.hostname.endsWith('.workers.dev')) {
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }
    return res;
  },
};
