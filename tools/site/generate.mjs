// Run with node tools/site/generate.mjs. Render serves the generated files directly.
import { mkdir, writeFile } from 'node:fs/promises';
import { locales } from './content.mjs';

const output = new URL('../../website/', import.meta.url);
const origin = 'https://astralauncher.com';
const github = 'https://github.com/Purplecat1k/Astra-Launcher';
const installer = github + '/releases/latest/download/AstraLauncher-Setup.exe';
const version = '1.2.8';
const routes = ['', 'Features', 'Start', 'FAQ'];
const languages = Object.keys(locales);
const route = (lang, page) => (lang === 'en' ? '/' : '/' + lang + '/') + routes[page];
const symbols = {
  down: 'M6 9l6 6 6-6', next: 'M9 5l7 7-7 7', prev: 'M15 5l-7 7 7 7',
  arrow: 'M4 12h16m-7-7 7 7-7 7', external: 'M5 19 19 5M6 5h13v13',
  check: 'M4 12l5 5L20 6', menu: 'M3 6h18M3 12h18M3 18h18',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c-5.6 4-5.6 16 0 20 5.6-4 5.6-16 0-20Z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  box: 'M2.5 6.5 12 1.5l9.5 5V17L12 22.5 2.5 17zM2.5 6.5 12 12l9.5-5.5M12 12v10.5M7 4l9.5 5.5',
  shirt: 'M8 3 2 6l1 6 4-1v10h10V11l4 1 1-6-6-3a4 4 0 0 1-8 0Z',
  chip: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3',
  plus: 'M5 12h14m-7-7v14',
  pause: 'M8 5v14M16 5v14', play: 'M7 4v16l12-8Z',
  windows: 'M1 3.8 10.3 2.5v9H1zm10.6-1.5L23 .7v10.8H11.6zM1 12.7h9.3v9L1 20.4zm10.6 0H23v10.7l-11.4-1.6z',
  github: 'M12 .6a11.8 11.8 0 0 0-3.73 23c.59.11.81-.26.81-.57v-2.2c-3.3.72-4-1.4-4-1.4-.54-1.37-1.32-1.74-1.32-1.74-1.07-.73.08-.72.08-.72 1.19.08 1.82 1.22 1.82 1.22 1.06 1.81 2.77 1.29 3.45.98.1-.76.41-1.28.75-1.58-2.63-.3-5.4-1.31-5.4-5.84 0-1.29.47-2.35 1.22-3.18-.12-.3-.53-1.5.12-3.14 0 0 .99-.32 3.25 1.21a11.5 11.5 0 0 1 5.9 0c2.26-1.53 3.25-1.21 3.25-1.21.65 1.64.24 2.84.12 3.14.76.83 1.22 1.89 1.22 3.18 0 4.54-2.77 5.54-5.41 5.84.43.36.81 1.08.81 2.18v3.26c0 .31.22.68.82.57A11.8 11.8 0 0 0 12 .6Z'
};
function icon(name) {
  const paint = ['github','windows','play'].includes(name) ? 'fill="currentColor"' :
    'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg class="icon ${name}" aria-hidden="true" viewBox="0 0 24 24" ${paint}><path d="${symbols[name]}"/></svg>`;
}

function header(t, lang, page) {
  const nav = t.nav.map((label,i) => `<a href="${route(lang,i)}"${i === page ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<header class="top">
    <div class="wrap bar">
      <a class="logo" href="${route(lang,0)}"><img width="44" height="44" src="/assets/astra.png" alt="">Astra Launcher</a>
      <nav class="wide" aria-label="${t.main}">${nav}</nav>
      <div class="tools">
        <details class="lang">
          <summary aria-label="${t.language} · ${t.name}">${icon('globe')}${lang.toUpperCase()}${icon('down')}</summary>
          <div class="dropdown">${languages.map(code => `<a lang="${code}" hreflang="${code}" href="${route(code,page)}"${code === lang ? ' aria-current="true"' : ''}>${locales[code].name}${code === lang ? icon('check') : ''}</a>`).join('')}</div>
        </details>
        <a class="repo" href="${github}" target="_blank" rel="noopener noreferrer" aria-label="GitHub">${icon('github')}<span>GitHub</span>${icon('external')}</a>
        <details class="compact">
          <summary aria-label="${t.menu}">${icon('menu')}</summary>
          <nav class="dropdown" aria-label="${t.main}">${nav}<a href="${github}" target="_blank" rel="noopener noreferrer">GitHub ${icon('external')}</a></nav>
        </details>
      </div>
    </div>
  </header>`;
}

const download = t => `<a class="btn primary" href="${installer}">${icon('windows')}${t.download}</a>`;
const link = (text, href) => `<a class="btn secondary" href="${href}"${href.startsWith(github) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${text} ${icon('arrow')}</a>`;
function home(t, lang) {
  return `<main class="hero wrap">
    <section class="copy">
      <a class="release" href="${github}/releases/latest" target="_blank" rel="noopener noreferrer"><i></i>v${version}<b></b>${t.version} ${icon('next')}</a>
      <h1><span class="brand-accent">Astra Launcher</span> ${t.homeHeading}</h1>
      <p>${t.intro}</p>
      <div class="actions">${download(t)}${link(t.more,route(lang,1))}</div>
    </section>
    <div class="showcase">
      <div class="model">
        <img class="still" width="900" height="800" src="/assets/grove.webp" alt="${t.islandAlt}">
        <canvas id="island" role="img" aria-label="${t.island}"></canvas>
      </div>
      <div class="controls" hidden>
        <button data-action="prev" aria-label="${t.prev}">${icon('prev')}</button>
        <span aria-live="polite" aria-atomic="true" class="world">${t.worlds.map((name,index)=>`<span${index?' hidden':''}>${name}</span>`).join('')}</span>
        <button data-action="next" aria-label="${t.next}">${icon('next')}</button>
        <button data-action="motion" data-pause="${t.pause}" data-play="${t.play}" aria-label="${t.pause}">${icon('pause')}${icon('play')}</button>
      </div>
    </div>
  </main>`;
}
function inner(t,lang,page) {
  const title = [null,t.features,t.guide,t.help][page];
  let body, button;
  if (page === 1) {
    body = `<div class="cards">${t.cards.map(([head,desc],i)=>`<article>${icon(['grid','box','shirt','chip'][i])}<h2>${head}</h2><p>${desc}</p></article>`).join('')}</div>`;
    button = link(t.nav[2],route(lang,2));
  } else if (page === 2) {
    body = `<ol>${t.steps.map(([head,desc],i)=>`<li><b>0${i+1}</b><div><h2>${head}</h2><p>${desc}</p></div></li>`).join('')}</ol>`;
    button = download(t);
  } else {
    body = `<div class="questions">${t.faq.map(([q,a])=>`<details name="faq"><summary>${q}${icon('plus')}</summary><p>${a}</p></details>`).join('')}</div>`;
    button = link(t.support,github + '/issues');
  }
  return `<main class="wrap inside">
    <div class="heading"><div class="kicker">✦ &nbsp; Astra Launcher</div><h1>${title}</h1><p>${[null,t.featureIntro,t.guideIntro,t.helpIntro][page]}</p>${button}</div>
    ${body}
  </main>`;
}

function render(lang,page) {
  const t = locales[lang];
  const title = t.titles[page] + (page ? ' · Astra Launcher' : '');
  const url = origin + route(lang,page);
  const description = t.descriptions[page];
  const structuredData = page === 3 ? `
  <script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: t.faq.map(([question, answer]) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer }
    }))
  }).replace(/</g, '\\u003c')}</script>` : '';
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="theme-color" content="#0d091d">
  <meta name="description" content="${description}">
  <link rel="canonical" href="${url}">
  ${[...languages,'x-default'].map(code=>`<link rel="alternate" hreflang="${code}" href="${origin + route(code === 'x-default'?'en':code,page)}">`).join('\n  ')}
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:image" content="${origin}/assets/valley.png">
  <meta property="og:url" content="${url}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="${({ en:'en_US', uk:'uk_UA', de:'de_DE' })[lang]}">
  ${structuredData}
  <link rel="icon" href="/assets/astra.png">
  <link rel="preload" as="font" type="font/ttf" href="/assets/Onest.ttf" crossorigin>
  <link rel="stylesheet" href="/styles.css">
  <script defer src="/site.js"></script>
  ${page === 0 ? '<script type="module" src="/island.js"></script>' : ''}
</head>
<body class="${page ? 'subpage' : 'home'}">
  <div class="sky" aria-hidden="true"><canvas id="stars"></canvas><div class="horizon"></div></div>
  ${header(t,lang,page)}
  ${page ? inner(t,lang,page) : home(t,lang)}
  <footer class="wrap"><p>${t.disclaimer}</p><div><a href="${github}/releases" target="_blank" rel="noopener noreferrer">${t.releases} ${icon('external')}</a><a href="${github}/issues" target="_blank" rel="noopener noreferrer">${t.support} ${icon('external')}</a></div></footer>
</body>
</html>
`;
}

let entries = '';
const lastmod = new Date().toISOString().slice(0,10);
for (const lang of languages) {
  for (const page of routes.keys()) {
    const pathname = route(lang,page);
    const dir = new URL(pathname.slice(1) + (page ? '/' : ''), output);
    await mkdir(dir,{recursive:true});
    await writeFile(new URL('index.html',dir),render(lang,page).replace(/^ +$/gm, ""));
    entries += `  <url><loc>${origin + pathname}</loc><lastmod>${lastmod}</lastmod></url>\n`;
  }
}
await writeFile(new URL('sitemap.xml',output), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}</urlset>\n`);
await writeFile(new URL('robots.txt',output), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
