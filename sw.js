/* Fikisha — service worker : ouverture rapide, fonctionnement hors ligne de l'interface,
   et notifications reçues même quand l'application est fermée. */
const VERSION = 'fikisha-2026-10-21d';
const FICHIERS = ['./', './index.html', './logo-192.png', './logo-512.png', './apple-touch-icon.png', './manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(FICHIERS.map(f => c.add(f).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(cles => Promise.all(cles.filter(k => k !== VERSION && !Object.values(CACHES).some(([n]) => n === k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Pages de l'appli : réseau d'abord (toujours la dernière version), copie locale si pas de connexion
// Économie de données (comme WhatsApp) : ce qui ne change pas est gardé sur le téléphone
// - photos (profil, status), morceaux de carte, polices et bibliothèques : téléchargés une seule fois
// - styles de carte : copie locale tout de suite, mise à jour discrète en arrière-plan
const CACHES = { medias: ['moto-medias-1', 500], carte: ['moto-carte-1', 3000], libs: ['moto-libs-1', 120] };
function rangement(url) {
  if (/\/storage\/v1\/object\/public\//.test(url.pathname) && !/\.(mp4|webm|mov|3gp|m4v)$/i.test(url.pathname)) return CACHES.medias;
  if (/(^|\.)tile\.openstreetmap\.org$|arcgisonline\.com$|^tiles\.openfreemap\.org$/.test(url.hostname)) return CACHES.carte;
  if (/^(unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname)) return CACHES.libs;
  return null;
}
async function ranger(nom, max) {   // garde le cache sous sa taille maximale (les plus anciens partent d'abord)
  const c = await caches.open(nom), cles = await c.keys();
  if (cles.length > max) await Promise.all(cles.slice(0, cles.length - max).map(k => c.delete(k)));
}
let rangements = 0;
async function depuisCache(r, [nom, max], fraicheur) {
  const c = await caches.open(nom), deja = await c.match(r.url);
  const reseau = () => fetch(r.url, { mode: 'cors', credentials: 'omit' }).then(rep => {
    if (rep.ok) { c.put(r.url, rep.clone()); if (++rangements % 50 === 0) ranger(nom, max); }
    return rep;
  });
  if (deja) { if (fraicheur) reseau().catch(() => null); return deja; }   // déjà sur le téléphone : aucune donnée consommée
  return reseau().catch(() => fetch(r));
}
self.addEventListener('fetch', e => {
  const r = e.request, url = new URL(r.url);
  if (r.method !== 'GET') return;
  if (url.origin !== location.origin) {
    const rg = rangement(url);
    if (rg && !r.headers.has('range')) e.respondWith(depuisCache(r, rg, /\.json$|\/styles\/|\/planet$/.test(url.pathname)));
    return;
  }
  if (r.mode === 'navigate' || url.pathname.endsWith('.html')) {
    e.respondWith(fetch(r).then(rep => { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(r, copie)); return rep; })
      .catch(() => caches.match(r, { ignoreSearch: true }).then(x => x || caches.match('./index.html'))));
  } else if (/\.(png|json)$/.test(url.pathname)) {
    e.respondWith(caches.match(r).then(x => x || fetch(r).then(rep => { const copie = rep.clone(); caches.open(VERSION).then(c => c.put(r, copie)); return rep; })));
  }
});

// Base Fikisha : pour répondre à une commande directement depuis la notification (clé publique uniquement)
const BASE = 'https://lvqcrvmdudccypztejek.supabase.co', CLE_PUBLIQUE = 'sb_publishable_QIS4SKUPW23dOooiIMKPIg_s2FIemAS';
// Vibration « sonnerie » : longues rafales, comme un téléphone qui sonne
const SONNERIE = [900, 400, 900, 400, 900, 900, 900, 400, 900, 400, 900];

// Notification reçue (même appli fermée)
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { titre: 'Fikisha', corps: e.data ? e.data.text() : '' }; }
  const x = d.donnees || {};
  if (x.type === 'appel') {
    // Appel entrant : déjà expiré → on ne sonne pas
    if (x.expire && x.expire < Date.now()) return;
    // si l'appli est ouverte, elle affiche son propre écran d'appel avec la sonnerie
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.forEach(c => c.postMessage({ type: 'appel', offre: x.offre })));
    // Une seule notification par course (elle reste affichée jusqu'à la réponse ou l'expiration)
    e.waitUntil(montrerAppel(d, x).then(() => fermerAExpiration(d, x)));
    return;
  }
  e.waitUntil(self.registration.showNotification(d.titre || 'Fikisha', {
    body: d.corps || '', tag: d.tag || 'moto', renotify: true,
    icon: './logo-192.png', vibrate: [200, 100, 200],
    data: { url: self.registration.scope }
  }));
});

function montrerAppel(d, x) {
  const secondes = x.expire ? Math.max(1, Math.round((x.expire - Date.now()) / 1000)) : 30;
  return self.registration.showNotification('📞 ' + (d.titre || 'Nouvelle course'), {
    body: (d.corps || '') + `\nRépondez dans ${secondes} s`, tag: d.tag || 'offre', renotify: true,
    icon: './logo-192.png', badge: './logo-192.png', vibrate: SONNERIE, requireInteraction: true, silent: false,
    timestamp: Date.now(),
    actions: [{ action: 'accepter', title: '✅ Accepter' }, { action: 'refuser', title: '✖ Refuser' }],
    data: { url: self.registration.scope, appel: x }
  });
}
// À l'expiration, la notification d'appel disparaît d'elle-même (le chauffeur ne peut plus accepter)
async function fermerAExpiration(d, x) {
  const reste = (x.expire || 0) - Date.now();
  if (reste <= 0 || reste > 120000) return;
  await new Promise(r => setTimeout(r, reste));
  (await self.registration.getNotifications({ tag: d.tag || 'offre' })).forEach(n => n.close());
}

function ouvrirAppli(suffixe = '') {
  const cible = self.registration.scope; // chaque module est un site à part : on ouvre sa page d'accueil
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(liste => {
    const ouverte = liste.find(c => c.url.startsWith(cible));
    if (ouverte) { ouverte.postMessage({ type: 'rafraichir' }); return ouverte.focus(); }
    return self.clients.openWindow(cible + suffixe);
  });
}
async function repondre(appel, accepte) {
  const r = await fetch(`${BASE}/rest/v1/rpc/repondre_offre_jeton`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: CLE_PUBLIQUE, Authorization: `Bearer ${CLE_PUBLIQUE}`, 'Content-Profile': 'moto_express' },
    body: JSON.stringify({ p_offre: appel.offre, p_jeton: appel.jeton, p_accepte: accepte })
  });
  if (!r.ok) { let m = 'Cette commande n’est plus disponible.'; try { m = (await r.json()).message || m; } catch (_) {} throw new Error(m); }
}
// Toucher la notification ou un de ses boutons
self.addEventListener('notificationclick', e => {
  const n = e.notification, appel = n.data && n.data.appel;
  n.close();
  if (appel && (e.action === 'accepter' || e.action === 'refuser')) {
    const accepte = e.action === 'accepter';
    e.waitUntil(repondre(appel, accepte)
      .then(() => accepte ? ouvrirAppli('?mission=1')
        : self.registration.showNotification('Commande refusée', { body: 'Elle part au chauffeur suivant.', tag: 'refus', icon: './logo-192.png', silent: true }))
      .catch(err => self.registration.showNotification('Commande non disponible', { body: err.message, tag: 'refus', icon: './logo-192.png' })));
    return;
  }
  e.waitUntil(ouvrirAppli());
});
