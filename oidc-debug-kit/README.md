# OIDC Debug Kit

Panneau de diagnostic **OAuth2 / OpenID Connect / JWT** pour une application **Angular** qui utilise **`angular-oauth2-oidc`**. Il se branche en deux lignes, observe ce que fait la bibliothèque (événements, requêtes HTTP, stockage, tokens) et explique, règle par règle, pourquoi un login, un refresh ou un appel d'API échoue.

- **Installation pas à pas** : `INSTALL.md` (à la racine du zip).
- **Cette page** : la référence (fonctionnalités, API, options, panneaux, règles, confidentialité, limites, contribution).
- Version : voir `version.ts` et `CHANGELOG.md` (à la racine du zip).

## Sommaire

1. À quoi ça sert
2. Fonctionnalités
3. Installation en bref
4. API publique
5. Options de `provideOidcDebugKit`
6. `oidcDebugInterceptor` et `patchFetchXhr`
7. Utiliser `<oidc-debug-panel>` à la main
8. Architecture en 10 lignes
9. Visite guidée : le bandeau et les 7 panneaux
10. Lire un finding
11. Les règles de diagnostic
12. Symptôme : où regarder
13. Confidentialité et masquage
14. Limites connues
15. Contribuer : ajouter une règle, un panneau

---

## 1. À quoi ça sert

`angular-oauth2-oidc` échoue souvent en silence : le bouton de login « ne fait rien », on revient du fournisseur d'identité et on est déconnecté sans message, l'API répond 401 alors que l'utilisateur est connecté. Les causes (issuer, CORS, `redirect_uri`, audience, horloge, rôles, cache JWKS, cookies tiers...) se voient rarement dans la console.

Le kit rassemble au même endroit tout ce qui permet de les trouver :

- ce que la bibliothèque a **configuré** et **appris** du discovery document ;
- les **événements** qu'elle a émis (y compris ceux émis avant le démarrage de l'application) ;
- les **requêtes HTTP** OAuth et vers votre API, avec leur statut et la forme de l'en-tête `Authorization` ;
- les **tokens décodés** (jamais exportés bruts) ;
- des **règles de diagnostic** qui comparent tout cela et disent quoi corriger.

Il est destiné au **développement** et à la **recette**. Hors mode dev d'Angular il ne fait rien, sauf si vous l'activez explicitement (`enabled: true`).

## 2. Fonctionnalités

- Bouton flottant + fenêtre (raccourci `Alt+Shift+O`, touche physique `O` : valable en AZERTY), ou composant `<oidc-debug-panel>` dans une page de votre choix.
- **Bandeau de synthèse** toujours visible dans la fenêtre : état de la session, expiration, erreurs et avertissements, dernier appel OAuth / API, décalage d'horloge estimé.
- **7 panneaux** : Findings, Tokens, Config & discovery, Events, Network, Session, Tools.
- **47 règles de diagnostic** (42 issues du catalogue + 2 règles `API-*` de la version 1.1 sur l'échange de tokens avec l'API + 3 règles `KIT-*` sur l'installation elle-même) ; 20 règles du catalogue (62 au total) ne sont **pas** implémentées : voir la section 11.
- Capture **précoce** des événements de la bibliothèque (elle ne les rejoue pas) et **chronologie qui survit** aux rechargements causés par un login OAuth.
- Récupération automatique du **discovery document** et du **JWKS**, comparaison avec la configuration, sonde CORS / réseau.
- Rapport **masqué** (Markdown ou JSON) copiable ou téléchargeable, pour un ticket.
- Actions : forcer un refresh, vider le stockage OAuth, relancer discovery + JWKS, décoder un JWT collé, voir l'URL d'autorisation **prédite**.
- Extensible : ajouter ses propres règles, panneaux et sondes (`withRule`, `withPanel`, `withProbe`).
- **Ne casse jamais l'application hôte** : toute entrée du kit est protégée (une erreur du kit est avalée, comptée, et le morceau fautif est coupé après 5 échecs ; la règle `KIT-DEGRADED` le signale).

## 3. Installation en bref

Détail complet dans `INSTALL.md`. Résumé :

1. Copiez le dossier `oidc-debug-kit/` dans `src/app/`.
2. Dans `app.config.ts` :

```ts
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { oidcDebugInterceptor, provideOidcDebugKit } from './oidc-debug-kit';

providers: [
  provideHttpClient(withInterceptors([/* vos intercepteurs, */ oidcDebugInterceptor])), // EN DERNIER
  provideOidcDebugKit({ apiUrlPatterns: ['https://api.example.com'], expectedAudience: 'my-api' }),
]
```

Prérequis : `@angular/core` et `@angular/common` 17 ou plus, `rxjs` 7 ou plus, `angular-oauth2-oidc` 15 ou plus, `OAuthService` fourni dans l'injecteur racine. **Vérifié** (applications neuves, vrai login, diagnostics, builds de développement et de production) : Angular 19.2 + `angular-oauth2-oidc` 19.0.0, Angular 18.2 + 18.0.0 et Angular 17.3 + 17.0.2. Angular 17.0 à 17.2, 18.0 et 18.1, 20+ : non testés. Détail et versions exactes : `INSTALL.md`, section 1.

## 4. API publique

Importez **uniquement** depuis le barrel `index.ts` (`import { ... } from './oidc-debug-kit'`) : tout le reste du dossier est interne et peut changer sans préavis.

| Export | Rôle |
|---|---|
| `provideOidcDebugKit(config?, ...features)` | Installe le kit. Renvoie des `EnvironmentProviders` (à placer dans `ApplicationConfig.providers` ou `NgModule.providers`). Voir la section 5. |
| `oidcDebugInterceptor` | Intercepteur HTTP fonctionnel **passif** à placer **en dernier** dans `withInterceptors([...])`. Voir la section 6. |
| `OidcDebugPanelComponent` (`<oidc-debug-panel>`) | Le panneau, utilisable seul dans une page (avec `autoMount: false`). Voir la section 7. |
| `OidcDebugKit` | Petite façade injectable : `isEnabled()`, `open()`, `close()`, `toggle()`, `snapshot()` (vue immuable de tout ce que le kit sait, jamais un token brut, ou `null` si inactif), `exportReport('markdown' \| 'json')` (rapport masqué, chaîne vide si inactif). |
| `withPanel(def)` | Ajoute un onglet (voir la section 15). |
| `withRule(rule)` | Ajoute une règle de diagnostic ; une règle de même `id` qu'une règle intégrée la **remplace**. |
| `withProbe(probe)` | Ajoute une sonde déclenchée à la main, listée dans l'onglet *Tools*. Elle reçoit un `fetch` à liste blanche d'origines. |
| `withoutPanels(...ids)` | Retire des onglets intégrés (`'findings'`, `'tokens'`, `'config'`, `'events'`, `'network'`, `'session'`, `'tools'`). Équivalent : `panels: { exclude: [...] }`. |
| `OIDC_DEBUG_KIT_VERSION` | Version du kit (chaîne, `'1.1.0'` pour cette version). |
| `OIDC_DEBUG_PANELS`, `OIDC_DEBUG_RULES`, `OIDC_DEBUG_PROBES` | Jetons d'injection multi-fournisseurs derrière `withPanel` / `withRule` / `withProbe`. |
| Types | `OidcDebugKitConfig`, `OidcDebugKitFeature`, `DiagnosticRule`, `Finding`, `Severity`, `Confidence`, `DebugSnapshot`, `DebugPanelDef`, `DebugProbe`, `ProbeResult`, `KitFetch`. |

## 5. Options de `provideOidcDebugKit`

Tout est facultatif : `provideOidcDebugKit()` seul est valide. Source : `kit-config.ts`.

| Option | Type | Défaut | Effet |
|---|---|---|---|
| `enabled` | `boolean` | non défini | Non défini : actif seulement en **mode dev** d'Angular (`isDevMode()`) ; un build de production est alors un no-op total. `true` : force l'activation (même en production). `false` : toujours éteint. |
| `autoMount` | `boolean` | `true` | Monte le bouton flottant automatiquement. `false` : utilisez `<oidc-debug-panel>` vous-même. |
| `position` | `'bottom-right' \| 'bottom-left' \| 'top-right' \| 'top-left'` | `'bottom-right'` | Coin du bouton. |
| `initiallyOpen` | `boolean` | `false` | Ouvre la fenêtre au démarrage. (L'état ouvert / fermé et l'onglet courant sont de toute façon mémorisés dans le `localStorage`.) |
| `shortcut` | `string \| null` | `'Alt+Shift+O'` | Raccourci qui ouvre / ferme la fenêtre. `null` : aucun. Compare la touche **physique** (`event.code`, ici `O`) : fonctionne en AZERTY ; `AltGr` (`Ctrl+Alt`) ne le déclenche pas. |
| `theme` | `'auto' \| 'light' \| 'dark'` | `'auto'` | `auto` suit `prefers-color-scheme`. |
| `maxEvents` | `number` | `200` (minimum 20) | Taille de la chronologie. |
| `maxHttpRecords` | `number` | `100` (minimum 10) | Nombre d'appels HTTP gardés. |
| `apiUrlPatterns` | `(string \| RegExp)[]` | `[]` | URLs de **votre** API (préfixe ou expression). Une requête qui porte un en-tête `Authorization` est aussi traitée comme un appel d'API. Les préfixes de type `string` entrent dans la liste blanche d'origines du kit. |
| `rolesClaimPath` | `string` | `'roles'` | Chemin pointé du claim des rôles (`roles`, `realm_access.roles`...). |
| `expectedAudience` | `string \| string[]` | `[]` | Audience(s) que votre API attend dans l'access token (règle `TOK-AUD`). |
| `expectedIssuer` | `string` | non défini | Issuer que votre API attend (règle `TOK-ISS`). |
| `expectedScopes` | `string[]` | `[]` | Scopes que votre API exige (règle `TOK-SCOPE`). |
| `redact` | `'strict' \| 'relaxed'` | `'strict'` | Voir la section 13. `strict` : données personnelles masquées dans les copies / exports. `relaxed` : exportées. Les tokens ne sont **jamais** exportés. |
| `redactClaims` | `string[]` | `[]` | Noms de claims supplémentaires à traiter comme données personnelles. |
| `patchFetchXhr` | `boolean` | `false` | Observe aussi `fetch` et `XMLHttpRequest` bruts. Voir la section 6. |
| `oauthService` | `() => unknown` | non défini | Fabrique qui renvoie votre `OAuthService` quand ce n'est pas le jeton `OAuthService` standard (appelée dans un contexte d'injection). |
| `allowedProbeOrigins` | `string[]` | `[]` | Origines supplémentaires que le kit peut interroger (l'issuer, les endpoints du discovery, `apiUrlPatterns` et les `allowedUrls` de la bibliothèque sont déjà autorisés). |
| `autoDiscovery` | `boolean` | `true` | Récupère le discovery document et le JWKS (deux `GET`, sans identifiants) dès que la bibliothèque est configurée. |
| `interceptorWarningAfterMs` | `number` | `4000` | Délai avant d'afficher `KIT-INTERCEPTOR` (en millisecondes). |
| `noDiscoveryAfterMs` | `number` | `8000` | Délai avant de signaler `CFG-NO-DISCOVERY` (en millisecondes). |
| `libVersion` | `string` | non défini | La bibliothèque n'expose pas sa version à l'exécution : indiquez-la pour qu'elle figure dans les rapports. |
| `panels` | `{ exclude?: string[]; order?: string[] }` | `{}` | `exclude` : ids de panneaux à retirer. `order` : ids à placer en premier, dans cet ordre. |

## 6. `oidcDebugInterceptor` et `patchFetchXhr`

### `oidcDebugInterceptor`

Fonction `HttpInterceptorFn`, à enregistrer **en dernier** : `provideHttpClient(withInterceptors([..., oidcDebugInterceptor]))`. Si vous utilisez aussi `withInterceptorsFromDi()`, placez-le **avant** `withInterceptors(...)` : Angular applique les fonctionnalités dans l'ordre où vous les listez.

Ce qu'il fait : il enregistre chaque requête (méthode, URL masquée, statut, durée, quel token a voyagé dans `Authorization`, champs d'erreur standard des réponses d'erreur, `WWW-Authenticate` sur 401 / 403). Ce qu'il **ne fait pas** : il ne modifie ni la requête ni le flux de réponse (pas de clone, pas de nouvelle tentative, pas de souscription en plus, pas de tâche en attente pour la stabilité de l'application). Il ne lit **aucun en-tête de réponse en cas de succès** (sinon l'`HttpTransferCache` d'Angular afficherait un avertissement `NG02802` en SSR). Quand le kit est inactif (production sans `enabled`, `enabled: false`, serveur), il se réduit à `next(req)`.

S'il manque, le kit ne se tait pas : voir la règle `KIT-INTERCEPTOR`.

### `patchFetchXhr: true` (pour `fetch`, axios, bibliothèques tierces)

Le kit voit par défaut ce qui passe par `HttpClient`. Les appels bruts (`fetch`, `XMLHttpRequest`, donc axios) lui échappent, hormis une trace minimale de Resource Timing (URL, durée, parfois le statut ; ni en-têtes ni corps). Avec `patchFetchXhr: true`, le kit enveloppe `window.fetch` et les méthodes `open` / `send` de `XMLHttpRequest`.

Garanties du code :

- l'original est **toujours** appelé avec les arguments d'origine et sa promesse est renvoyée **inchangée** (le travail du kit se fait sur une branche latérale) ;
- toute erreur du kit est avalée, jamais relancée vers votre code ;
- aucun corps n'est lu, **sauf** les champs JSON d'erreur (`error`, `error_description`, `code`, `message`) des réponses des points de terminaison OAuth (depuis un `clone()`, 4 Ko au maximum) ;
- l'en-tête `Authorization` est réduit à schéma + longueur + type de token ;
- une requête `HttpClient` qui atteint ensuite `fetch` / XHR n'est **pas listée deux fois** ;
- les originaux sont restitués quand le kit est détruit ; si quelqu'un a enveloppé `fetch` après le kit, l'enveloppe du kit devient un simple passe-plat ;
- sans effet côté serveur.

Précautions :

- **modifie deux objets globaux du navigateur**, d'où le choix du « désactivé par défaut » ;
- l'ordre d'empilement compte si d'autres outils enveloppent aussi `fetch` / XHR (monitoring d'erreurs, mocks de requêtes, zone.js) ;
- le patch est posé quand le chunk lourd du kit est chargé (quelques millisecondes après le démarrage) : les toutes premières requêtes ne sont alors vues que par Resource Timing ;
- les propres sondes du kit utilisent le `fetch` natif capturé au démarrage : elles n'apparaissent pas comme des requêtes de votre application.

## 7. Utiliser `<oidc-debug-panel>` à la main

Pour afficher le panneau dans une page (par exemple une route `/debug`) plutôt qu'en bouton flottant :

```ts
provideOidcDebugKit({ autoMount: false, apiUrlPatterns: ['https://api.example.com'] })
```

```ts
import { Component } from '@angular/core';
import { OidcDebugPanelComponent } from '../oidc-debug-kit';

@Component({
  selector: 'app-debug-page',
  standalone: true, // requis en Angular 17 et 18
  imports: [OidcDebugPanelComponent],
  template: `<oidc-debug-panel />`,
})
export class DebugPageComponent {}
```

Le composant occupe 100 % de la hauteur de son parent : donnez-lui un conteneur de hauteur définie. Il est en Shadow DOM : vos CSS globales ne s'y appliquent pas. Quand le kit est inactif, il affiche seulement un message « inactive ». Pour une page rendue côté serveur, ajoutez par précaution `ngSkipHydration` à la balise (le rendu serveur « inactif » diffère du rendu navigateur) ; cette combinaison n'a pas été essayée.

## 8. Architecture en 10 lignes

1. **Découpage léger / lourd** : `core/kit-runtime.ts` (léger, dans le bundle initial) décide de l'activation, tient le store, l'enregistreur HTTP et la capture précoce ; `core/kit-core.ts` (lourd : collecteurs, règles, rapport, sondes, patch) est chargé par `import()` **seulement si le kit est actif**.
2. **Démarrage précoce** : l'initialiseur d'environnement s'abonne à `oauth.events` avant la fin du bootstrap ; la bibliothèque ne rejoue rien.
3. **Rejeu** : le cœur rejoue ensuite les événements bufferisés avec leur **heure réelle**, ainsi que l'état du callback (URL d'arrivée, nonce et vérificateur PKCE présents **avant** que la bibliothèque ne traite l'URL).
4. **Un seul fichier** importe `angular-oauth2-oidc` (`core/oauth-resolve.ts`) ; le reste travaille sur une interface structurelle, ce qui localise les différences entre versions.
5. **Store en signals** : bornes sur les tampons, **jamais de token brut** (la bibliothèque garde les tokens ; le kit garde des vues décodées et des empreintes).
6. **Règles pures** : chaque règle reçoit un `DebugSnapshot` immuable et renvoie 0, 1 ou plusieurs findings ; résultat trié par gravité puis id.
7. **Interface en Shadow DOM** partout (`ViewEncapsulation.ShadowDom`) : aucune fuite de style dans les deux sens.
8. **Vue détachée** : le bouton flottant est créé hors de la zone Angular et **n'est pas attaché à `ApplicationRef`** ; le kit déclenche lui-même son rendu. Une erreur de template n'atteint donc jamais l'`ErrorHandler` de l'hôte, et un événement du kit ne provoque aucun cycle de détection de changements global.
9. **Panneaux chargés à la demande** (`import()` à la première ouverture de l'onglet).
10. **Aucune sortie de données** : voir la section 13.

## 9. Visite guidée : le bandeau et les 7 panneaux

L'interface est en **anglais** ; ce document la décrit en français.

### Le bandeau (en haut de la fenêtre)

- **État** : `ANONYMOUS`, `LOGGED IN`, `EXPIRING` (moins de 25 % de la durée de vie restante), `EXPIRED` ou `REFRESH FAILED`. `REFRESH FAILED` suit le **dernier résultat de refresh** (comme `REF-GRANT` et `REF-DEAD`) : un échec du premier échange du code (URL de callback rejouée, avec ou sans rechargement), un échec de grant inconnu ou un échec plus ancien que le token courant ne l'affichent pas.
- Temps avant expiration de l'access token.
- Compteurs d'erreurs et d'avertissements, et les **3 principaux problèmes** (cliquables : ils ouvrent *Findings*).
- Dernier appel OAuth, dernier appel API, et décalage d'horloge estimé (stockage du token moins son `iat`).

### Les panneaux

| Onglet (id) | Contenu |
|---|---|
| **Findings** (`findings`) | Les findings (section 10), triés par gravité. Pastille = nombre d'erreurs et d'avertissements. Un dépliant « What the browser cannot know » liste ce qu'il faut vérifier ailleurs (logs de l'API, console du fournisseur, onglet Network des DevTools). |
| **Tokens** (`tokens`) | Access token et ID token **décodés** (format JWT / JWE / opaque, en-tête, claims, durées, `kid`, rôles trouvés au chemin configuré et chemins candidats). Signature jamais affichée. Refresh token : seulement longueur, empreinte et nombre de rotations observées. Action « Reveal raw token… » (confirmation, 30 s). |
| **Config & discovery** (`config`) | Configuration effective d'`OAuthService` (secrets jamais copiés), ce que la bibliothèque a appris du discovery, le discovery document récupéré par le kit avec un **tableau de comparaison** (configuré / découvert / statut), le JWKS (kid, kty, use, alg ; jamais le matériel de clé), et la **requête d'autorisation prédite** (URL et paramètres calculés depuis la configuration). Bouton « Re-run discovery + JWKS ». |
| **Events** (`events`) | La chronologie : événements de la bibliothèque (`discovery_document_loaded`, `token_received`...) et observations du kit, avec explication. Filtres (tout, erreurs, bibliothèque, kit). Les entrées restaurées après un rechargement sont marquées « ↻ ». Bouton « Clear timeline ». |
| **Network** (`network`) | Les requêtes vues par le kit : source (`httpclient`, `fetch`, `xhr`, `resource-timing`), type (`discovery`, `jwks`, `token`, `authorize`, `userinfo`, `api`...), statut, durée, forme de `Authorization` (et si le token était **déjà expiré à l'envoi**). Statut 0 : « CORS » ou « serveur injoignable » selon la sonde. Message d'aide si l'intercepteur est absent. |
| **Session** (`session`) | Refresh : mode déduit de la configuration, refresh automatique armé ou non, prochain refresh, dernier résultat. Stockage utilisé et clés présentes (jamais les valeurs : seulement présence, taille, empreinte). Callback : comment la page a été chargée (`code`, `state`, `error` dans l'URL). Environnement (origine, contexte sécurisé, version d'Angular...). |
| **Tools** (`tools`) | Rapport masqué (copier / télécharger, Markdown ou JSON), actions sur la bibliothèque (relancer discovery + JWKS, forcer un refresh, vider le stockage OAuth), décodeur de JWT collé (analyse locale, rien n'est envoyé ni stocké), et vos sondes (`withProbe`). Les actions destructrices demandent une confirmation. |

Accessibilité : chaque zone de code défilante (`<pre>`) est atteignable au clavier (`tabindex="0"`) et porte `role="region"` avec un libellé (par exemple « Predicted authorization URL », « Access token payload (JSON) », « Details of event ... (JSON) », « Decoded header and payload (JSON) »), pour qu'un lecteur d'écran l'annonce ; les titres suivent l'ordre `h2` puis `h3`. Les lecteurs d'écran eux-mêmes n'ont pas été essayés.

## 10. Lire un finding

Un finding est un constat produit par une règle sur ce que le navigateur peut voir. Il comporte :

- une **sévérité** : `error` (✖, quelque chose est cassé), `warning` (▲, suspect ou dangereux), `info` (ℹ, à savoir), `ok` (✔) ;
- l'**identifiant de règle** (`TOK-AUD`...) et un titre ;
- un niveau de **confiance** : `certain` (constaté), `probable` (cause la plus vraisemblable), `hypothesis` (piste à vérifier) ;
- un **détail** (l'explication) et des **preuves** (`evidence` : valeurs observées contre valeurs attendues) ;
- un **hint** : la correction ou la prochaine vérification (« Fix / next step »).

À savoir :

- « Aucune anomalie » ne veut **pas** dire « valide » : le navigateur ne vérifie ni la signature, ni le cache JWKS de l'API, ni ce qui est enregistré chez le fournisseur. La validation réelle est faite par l'API.
- Le **périmètre** (*scope*) d'une règle est ce qu'elle regarde : la configuration (`CFG-*`, `DISC-*`), le retour du fournisseur (`CB-*`), les tokens (`TOK-*`), le refresh et la session (`REF-*`, `SESS-*`), vos appels d'API (`API-*`), l'environnement (`ENV-*`) ou le kit lui-même (`KIT-*`). Une règle qui manque de données (par exemple `TOK-AUD` sans `expectedAudience`) ne devine pas : elle se tait, ou rétrograde son constat (sévérité plus basse, confiance « hypothesis »).
- Une règle qui plante n'interrompt pas les autres : elle devient un finding `info` « Rule X failed to evaluate ».

## 11. Les règles de diagnostic

Le catalogue compte **62 règles**. Le kit en implémente **47** (`BUILTIN_RULES`, comptées dans le code) : **42** du catalogue (`DISC-*` 5, `CFG-*` 5, `CB-*` 7, `TOK-*` 12, `REF-*` 5, `SESS-*` 2, `API-*` 4, `ENV-*` 2) + **2** règles `API-*` ajoutées en 1.1 (`API-ID-ACCEPTED`, `API-401-RECOVERY`, fichier `api-recovery.rules.ts`) + **3** règles `KIT-*` ajoutées par le kit. Sévérité = sévérité par défaut ; certaines règles la modulent selon le cas.

### Implémentées

**`DISC-*` : discovery document et JWKS** (`core/findings/rules/config.rules.ts`)

| Id | Sév. | Détecte |
|---|---|---|
| `DISC-FETCH` | error | Discovery document injoignable (distingue CORS / réseau / statut HTTP) ; avertissement si la bibliothèque a échoué mais pas le kit. |
| `DISC-ISSUER` | error | L'`issuer` configuré diffère de celui du document (explique : slash final, schéma, hôte, port, casse). |
| `DISC-HOST` | error | Des endpoints du discovery ne sont pas sous l'`issuer` (Entra ID, Cognito, Google...) : la validation stricte rejette le document. |
| `DISC-HTTPS` | error | `requireHttps` refuse des URLs `http://` (seul l'hôte `localhost` est exempté par `remoteOnly`, pas `127.0.0.1`). |
| `DISC-JWKS` | error | JWKS indisponible ou vide. |

**`CFG-*` : configuration de la bibliothèque** (`config.rules.ts`)

| Id | Sév. | Détecte |
|---|---|---|
| `CFG-NO-DISCOVERY` | error | `loginUrl` toujours vide : le login attend en silence un discovery jamais chargé. |
| `CFG-RESPONSETYPE` | warning | `responseType` absent ou différent de `code` (flux implicite) ; le fournisseur n'annonce pas `code` (error). |
| `CFG-REDIRECT` | warning | `redirectUri` vide, invalide, d'une autre origine que la page, avec fragment, ou différente de l'URL d'atterrissage. **Angle mort** : la liste des URI enregistrées chez le fournisseur est invisible du navigateur ; un `redirect_uri` non enregistré mène à la page d'erreur du fournisseur et rien n'est visible au retour (voir section 12, symptôme 2). |
| `CFG-SCOPE` | warning | Pas de `openid` dans le scope ; info : pas de refresh token et pas de `offline_access`. |
| `CFG-GUARDS-OFF` | info / warning | Pas de vérification de la signature de l'ID token dans le navigateur (`NullValidationHandler`, le défaut de `provideOAuthClient()`) : **info** avec le flux code ; **warning** avec un flux implicite / hybride, ou si d'autres contrôles sont désactivés (`skipIssuerCheck`, `strictDiscoveryDocumentValidation: false`, `disablePKCE`...). |

**`CB-*` : retour du fournisseur et échange du code** (`callback.rules.ts`)

| Id | Sév. | Détecte |
|---|---|---|
| `CB-ERROR-PARAMS` | error | Le fournisseur a renvoyé `error=...` (avec le dictionnaire des erreurs OAuth). |
| `CB-STATE-MISSING` | error | Callback avec `code` mais sans `state` : la bibliothèque l'ignore en silence. |
| `CB-STATE-MISMATCH` | error | Le `state` ne correspond pas au nonce stocké avant la redirection (origine différente, onglet, mode privé...). |
| `CB-PKCE-MISSING` | error | Callback avec `code` mais sans vérificateur PKCE en stockage. |
| `CB-CODE-REUSE` | error | Le même code d'autorisation envoyé plus d'une fois à `/token` (double initialisation, rechargement à chaud, **URL de callback rejouée après un rechargement**). Le kit retient dans `sessionStorage` (`oidc-debug-kit:codes:v1`) l'empreinte (8 caractères hexadécimaux, non réversible) des 20 derniers codes échangés, jamais le code. |
| `CB-TOKEN-ERROR` | error | L'échange code -> token a été refusé (HTTP 4xx / 5xx). |
| `CB-TOKEN-CORS` | error | `/token` bloqué par CORS, ou sans réponse. |

**`TOK-*` : tokens** (`token.rules.ts`)

| Id | Sév. | Détecte |
|---|---|---|
| `TOK-NONE` | info | Aucun token (warning si ce navigateur était connecté avant). |
| `TOK-OPAQUE` | warning | Access token opaque ou chiffré (JWE) alors que l'API attend un JWT. |
| `TOK-ALG` | error | `alg=none` ; warning : algorithme à secret partagé (HS*) ou hors des algorithmes annoncés. |
| `TOK-KID` | error | `kid` absent du JWKS courant ; warning : token sans `kid` alors que le JWKS a plusieurs clés. |
| `TOK-CLOCK` | warning | Décalage d'horloge entre le navigateur et le fournisseur (error à partir de 300 s) ; token émis « dans le futur ». |
| `TOK-SLACK` | warning | La bibliothèque juge encore valide un access token expiré (`clockSkewInSec`). |
| `TOK-NO-EXP` | error | La bibliothèque ne sait pas quand l'access token expire (pas de `expires_in`). |
| `TOK-AUD` | error | Audience de l'ID token sans `clientId` ; audience de l'access token différente de `expectedAudience` ; ID token envoyé à l'API. Warning : audience qui ressemble à celle par défaut (`clientId`, `account`, Microsoft Graph). |
| `TOK-ISS` | error | L'issuer n'est pas identique entre config, discovery, tokens et `expectedIssuer`. |
| `TOK-SCOPE` | warning | Scopes demandés non accordés ; error : scopes de `expectedScopes` absents du token. |
| `TOK-ROLES` | warning | Aucun rôle au chemin `rolesClaimPath` alors que d'autres claims y ressemblent ; rôles présents dans l'ID token mais pas dans l'access token. |
| `TOK-SIZE` | warning | En-tête `Authorization` de plus de 4 Ko (error au-delà de 8 Ko). |

**`REF-*` : refresh** (`session.rules.ts`)

| Id | Sév. | Détecte |
|---|---|---|
| `REF-NO-RT` | warning | Aucun refresh token reçu alors qu'il était attendu. |
| `REF-GRANT` | error | Refresh token refusé (`invalid_grant`). Seulement si l'échec est bien celui d'un `grant_type=refresh_token` : un échec du premier échange du code (URL de callback rejouée) n'en fait pas partie, même si la bibliothèque émet aussi `token_refresh_error`. Le grant est décidé **une fois**, à la capture de l'événement, d'après la requête `/token` en échec, puis **stocké dans l'événement** (champ `grant`, conservé dans `events:v1`) : un événement restauré après un rechargement, sans grant connu, est `unknown` et n'accuse personne. Le texte d'aide est propre au refresh (token expiré, déjà utilisé, révoqué, session SSO terminée) ; celui d'un échange du code raté (code rejoué, `redirect_uri`, PKCE) apparaît dans `CB-TOKEN-ERROR`, *Events* et *Network*. |
| `REF-NOT-ARMED` | warning | `setupAutomaticSilentRefresh()` n'a jamais été appelé (ou le refresh automatique a été arrêté) alors que le token expire et qu'un refresh token (ou le silent refresh) existe. Si la méthode n'existe pas dans votre version de la bibliothèque, l'état est « inconnu » et rien n'est signalé ; l'événement `token_expires` ne prouve rien (la bibliothèque l'émet seule). |
| `REF-SILENT` | error | Silent refresh (iframe) en échec : `login_required`, délai dépassé, autre échec. |
| `REF-DEAD` | info | Rien n'est planifié après le dernier échec de refresh (la bibliothèque ne réessaie pas). Calculé sur le **dernier résultat de refresh** : un échec suivi d'un succès ou d'un token plus récent est de l'histoire. |

**`SESS-*`, `API-*`, `ENV-*`** (`session.rules.ts`)

| Id | Sév. | Détecte |
|---|---|---|
| `SESS-LOST` | error | Session perdue entre deux visites (ce navigateur était connecté, plus aucun token). |
| `SESS-STORAGE` | info | Où sont les tokens (`sessionStorage`, `localStorage` = warning, mémoire...) et ce que cela implique ; error si le stockage n'est pas inscriptible. |
| `API-NOAUTH` | warning | Appel d'API sans `Authorization` alors que l'utilisateur est connecté (`allowedUrls`, `withInterceptorsFromDi`...). |
| `API-401` | error | L'API a refusé le token. Le kit lit `WWW-Authenticate: Bearer error=..., error_description=...` et le corps JSON (`error`, `error_description`, ou `code` + `message`), extrait la valeur attendue quand le message la cite (« expected: ... »), la compare à `aud` / `iss` du token (audience ou issuer refusés), et pour une mauvaise signature compare le `kid` du token au JWKS du fournisseur. |
| `API-403` | warning | L'API a accepté le token mais refusé la requête (rôles et scopes du token affichés). |
| `API-ID-ACCEPTED` | error | L'API a répondu 2xx (ou 304) à une requête portant l'**ID token** : une API doit le refuser (son audience est le client). Les routes qui répondent aussi 2xx **sans** `Authorization` sont publiques et ignorées ; confiance « certain » si la même route a refusé un autre appel (sans token, ou avec l'access token), « probable » sinon. |
| `API-401-RECOVERY` | error / warning | Ce que la page a fait après un 401, d'après ce que le kit voit : 401 resté **sans réaction** pendant 10 s (ni refresh, ni nouveau token, ni logout, ni rejeu réussi) ; **refresh échoué** après un 401 sans login ni logout ensuite ; **boucle** (la route répond encore 401 alors que le token a été renouvelé) ou **rafale** de 4 appels identiques refusés en 5 s (warning) ; **plusieurs refresh** démarrés à moins de 2 s l'un de l'autre (un par requête au lieu d'un pour toutes ; error si l'un a échoué). Limites : une redirection de la page entière vers le login efface la page et ses enregistrements (donc un « 401 -> login » qui marche ne produit **aucun** finding), et une réaction faite dans la page (navigation du routeur vers votre propre écran de connexion) est invisible : regardez l'écran. |
| `API-CORS` | error | Appel d'API sans réponse lisible (statut 0) : CORS ou réseau selon la sonde. |
| `ENV-MIXED` | error | Page `https` qui appelle des endpoints `http` ; warning : application en `http` sur un hôte autre que `localhost`. |
| `ENV-INSECURE` | warning | Contexte non sécurisé (`crypto.subtle` indisponible). |

**`KIT-*` : santé du kit** (`kit.rules.ts`, hors catalogue)

| Id | Sév. | Détecte |
|---|---|---|
| `KIT-OAUTH-NOT-FOUND` | error | Le kit ne trouve pas votre `OAuthService`. |
| `KIT-INTERCEPTOR` | warning / info | `oidcDebugInterceptor` n'a jamais tourné alors que la bibliothèque a déjà fait des appels HTTP (ou que le navigateur voit des requêtes non suivies) : **warning**, le trafic `HttpClient` n'est pas observé. Avec `patchFetchXhr: true` et du trafic enregistré par le patch : **info** « traffic seen only through the fetch/XHR patch » (le détail de l'en-tête final et du corps de `/token` manque : `CB-CODE-REUSE` et `REF-GRANT` ne distinguent plus refresh et échange du code). |
| `KIT-DEGRADED` | warning | Des parties du kit ont été coupées après des erreurs répétées (l'hôte n'est pas affecté). |

### Non implémentées (20 règles du catalogue)

Ces règles **n'existent pas** dans cette version : leur absence ne veut pas dire « pas de problème ».

| Id | Sujet |
|---|---|
| `DISC-CAPS` | Capacités annoncées par le fournisseur (le **diff** configuré / découvert est affiché dans *Config & discovery*, mais sans règle). |
| `CFG-RECONFIG` | `configure()` appelé plusieurs fois. |
| `CFG-PKCE` | Incohérence PKCE entre configuration et fournisseur. |
| `CB-RETURN-TRUE` | `tryLogin()` retourne `true` sans tokens. |
| `CB-GUARD-EARLY` | Garde de route qui s'exécute avant la fin du login. |
| `CB-REDIRECT-404` | Redirection de retour vers une route inexistante. |
| `CB-SILENT-HTML` | Page de silent refresh absente ou qui démarre toute l'application. |
| `LOGIN-NO-RETURN` | Login parti, jamais revenu. |
| `LOGIN-LOOP` | Boucle de redirections vers le fournisseur. |
| `TOK-LIFETIME` | Durée de vie des tokens aberrante. |
| `TOK-NONCE` | Contrôle du nonce de l'ID token. |
| `TOK-VENDOR` | Particularités propres à un fournisseur (Entra ID, Auth0, Keycloak...). |
| `REF-3PC` | Cookies tiers bloqués (cause fréquente d'un silent refresh qui échoue). |
| `REF-TABS` | Refresh concurrents dans plusieurs onglets. |
| `REF-SHORT` | Durée de vie trop courte par rapport au refresh. |
| `SESS-LOGOUT` | Cohérence du logout (`end_session_endpoint`, `postLogoutRedirectUri`). |
| `API-HEADER-SIZE` | Rejet de l'en-tête trop gros côté API (`TOK-SIZE` couvre la taille côté client). |
| `ENV-CSP` | Politique CSP qui bloque une requête ou une iframe. |
| `ENV-SSR` | Problèmes propres au rendu côté serveur. |
| `ENV-VERSIONS` | Combinaisons de versions connues pour poser problème. |

Le kit n'instrumente **aucune méthode** de la bibliothèque (`configure`, `tryLogin`, `openUri`...) : l'URL d'autorisation affichée est une **prédiction** calculée depuis la configuration. Actions non faites : userinfo, sonde CORS avec / sans token, génération de `curl`, simulation d'expiration, activation de `showDebugInformation` à chaud.

## 12. Symptôme : où regarder

Seules les pistes **réellement implémentées** sont citées.

| # | Symptôme | Où regarder |
|---|---|---|
| 1 | Le bouton de login ne fait rien, la page est figée | `CFG-NO-DISCOVERY`, `DISC-FETCH`, `DISC-JWKS` ; onglets *Events* et *Network* |
| 2 | Page d'erreur du fournisseur : « invalid redirect_uri » | `CFG-REDIRECT` ; la requête d'autorisation **prédite** dans *Config & discovery*. **Angle mort connu** : un `redirect_uri` non enregistré fait afficher au fournisseur sa propre page d'erreur, l'utilisateur ne revient jamais dans l'application et le kit ne voit rien au retour. Comparez à la main `redirectUri` avec la liste du fournisseur (caractère pour caractère) et lisez la page du fournisseur. |
| 3 | Retour du fournisseur puis déconnecté, sans erreur visible | `CB-STATE-MISSING`, `CB-STATE-MISMATCH`, `CB-PKCE-MISSING`, `CB-TOKEN-ERROR` ; chronologie (*Events*, persistée) ; *Session* > Callback |
| 4 | `invalid_grant` sur `/token` | `CB-TOKEN-ERROR`, `CB-CODE-REUSE`, `CB-PKCE-MISSING`, `REF-GRANT` ; explication de l'erreur dans *Events* / *Findings* |
| 5 | Erreur « CORS policy » (discovery, token, API) | `DISC-FETCH`, `DISC-JWKS`, `CB-TOKEN-CORS`, `API-CORS` (la sonde dit « CORS » ou « injoignable ») |
| 6 | `invalid issuer in discovery document` / `discovery_document_validation_error` | `DISC-ISSUER`, `DISC-HOST`, `DISC-HTTPS`, `TOK-ISS` |
| 7 | Boucle de redirections vers le fournisseur | pas de règle dédiée (`LOGIN-LOOP` n'existe pas) ; pistes : `TOK-SLACK`, `TOK-CLOCK`, `CB-*`, `SESS-LOST` |
| 8 | API : 401 alors que l'utilisateur est connecté | `API-401`, `TOK-AUD`, `TOK-ISS`, `TOK-KID`, `TOK-CLOCK`, `API-NOAUTH` ; onglet *Network* |
| 8b | Le site se fige ou boucle après un 401 ; l'API accepte le mauvais token | `API-401-RECOVERY` (aucune réaction, refresh échoué, boucle, refresh simultanés), `API-ID-ACCEPTED`, `REF-DEAD` |
| 9 | API : 403 | `API-403`, `TOK-ROLES`, `TOK-SCOPE` |
| 10 | Pas d'en-tête `Authorization` sur les appels API | `API-NOAUTH` (`allowedUrls`, `withInterceptorsFromDi`, URL hors liste) ; *Network* |
| 11 | Déconnecté après quelques minutes, token expiré non renouvelé | `REF-NOT-ARMED`, `REF-NO-RT`, `REF-GRANT`, `TOK-SLACK`, `REF-DEAD` |
| 12 | Silent refresh (iframe) KO en recette, OK en local | `REF-SILENT` seulement : les règles `REF-3PC`, `CB-SILENT-HTML` et `ENV-CSP` n'existent pas (cookies tiers et CSP sont à vérifier à la main) |
| 13 | Déconnecté au rechargement ou dans un nouvel onglet | `SESS-LOST`, `SESS-STORAGE` |
| 14 | Rôles ou permissions vides, menus ou gardes refusés | `TOK-ROLES` (chemins candidats) ; onglet *Tokens* |
| 15 | « Token not active », « issued in the future », « Token has expired » dès le login ; ou en-tête trop gros (400 / 431 / 502) | `TOK-CLOCK`, `TOK-SIZE` (`API-HEADER-SIZE` n'existe pas) |

## 13. Confidentialité et masquage

**Rien ne quitte le navigateur.** Pas de télémétrie, pas d'analytique, pas d'envoi de rapport. Le rapport est **copié** (presse-papiers) ou **téléchargé** (fichier) seulement quand vous cliquez.

### Les seuls appels réseau du kit

- Deux `GET` (discovery document, puis JWKS) vers **votre propre fournisseur**, plus des sondes `no-cors` de joignabilité (pour distinguer CORS de réseau) et les sondes que **vous** déclenchez (`withProbe`). Tous passent par un `fetch` à **liste blanche d'origines** : l'issuer, les endpoints du discovery, les préfixes de `apiUrlPatterns`, les `allowedUrls` de la bibliothèque et `allowedProbeOrigins`. Une origine hors liste est refusée.
- `GET` uniquement, `credentials: 'omit'`, `cache: 'no-store'`, avec le `fetch` natif capturé au démarrage : ni intercepteur de votre application, ni Bearer ajouté.
- Les deux actions qui provoquent du trafic **de votre application** (« Force a refresh », qui consomme un refresh token à rotation, et « Clear OAuth storage ») demandent une confirmation.
- Le kit ne lit jamais de corps de requête ou de réponse, sauf : les champs de paramètres d'une requête `/token` (type de grant, empreinte du code, présence du vérificateur, `redirect_uri`, `client_id`, `scope`), et les champs d'erreur standard (`error`, `error_description`, `code`, `message`) des réponses d'erreur.

### Niveaux de masquage (`redact`)

| | `strict` (défaut) | `relaxed` |
|---|---|---|
| Access token et ID token bruts | **Jamais exportés** | **Jamais exportés** |
| Refresh token, `code_verifier`, `client_secret`, mots de passe | **Jamais exportés** (seulement longueur et empreinte : `(len=43, fp=1a2b3c4d)`) | **Jamais exportés** |
| `code`, `state`, `nonce`, `session_state` | **Au plus 3 caractères + la longueur** (`abc…(len=43)`), à l'écran **et** dans les exports ; moins de caractères pour une valeur courte (au plus le tiers de sa longueur) | idem |
| Claims à caractère personnel (`email`, `name`, `given_name`, `family_name`, `preferred_username`, `phone_number`, `address`, `birthdate`, `picture`... et `redactClaims`) | Masqués dans les copies et exports | **Inclus** dans les copies et exports |
| `sub`, `oid`, `sid` | Raccourcis à 8 caractères dans les exports | idem |

Aucun niveau ne permet d'exporter un token brut. Le masquage passe par **un seul point** (`core/redact/redactor.ts`) ; le rapport subit en plus un dernier filet : toute chaîne qui ressemble à un JWT est remplacée (`[jwt len=...]`), `Bearer xxx` devient `Bearer [masked]`, et les valeurs des paramètres sensibles (`code`, `state`, `nonce`, `session_state`, `id_token_hint`, `access_token`, `id_token`, `refresh_token`, `code_verifier`, `client_secret`...) sont masquées, y compris dans les URLs.

### À l'écran

- L'onglet *Tokens* affiche les claims décodés **en clair, données personnelles comprises** (c'est l'objet du diagnostic). Ils sont masqués dans les exports (en `strict`), pas à l'écran.
- La signature n'est jamais affichée. Le refresh token n'est jamais affiché (longueur, empreinte, rotations).
- **« Reveal raw token… »** affiche un token brut **30 secondes** après confirmation, et propose alors « Copy raw token » : c'est une action volontaire ; cette valeur n'est jamais exportée par le rapport.

### Ce que le rapport contient quand même

Origine et chemin de la page (paramètres sensibles masqués), version d'Angular, `user agent`, langue, fuseau horaire, configuration d'`OAuthService` (sans secret), discovery document et clés publiques du JWKS (kid, type, algorithme), claims décodés (personnels masqués en `strict`), clés de stockage présentes avec leur taille, dernières requêtes HTTP (URLs masquées). **Relisez-le avant de l'envoyer en dehors de votre organisation.**

### Ce que le kit écrit dans le navigateur

- `sessionStorage` : `oidc-debug-kit:events:v1` (chronologie bornée par `maxEvents`, déjà masquée, jamais de token ; chaque événement `token_refresh_error` y porte le champ `grant`, voir `REF-GRANT`) et `oidc-debug-kit:codes:v1` (empreintes des 20 derniers codes d'autorisation échangés, jamais un code) ;
- `localStorage` : `oidc-debug-kit:wasLoggedIn` (marqueur « ce navigateur était connecté », pour `SESS-LOST` / `TOK-NONE`) et `oidc-debug-kit:ui` (fenêtre ouverte ou non, onglet courant).

Tous les accès sont protégés par `try/catch` : un stockage bloqué ne gêne pas le kit.

## 14. Limites connues

- **Versions** : vérifiées par une recette dans une application neuve (vrai login, diagnostics, builds de développement et de production) : Angular **19.2** + `angular-oauth2-oidc` 19.0.0, Angular **18.2** + 18.0.0 et Angular **17.3** + 17.0.2 (versions exactes : `INSTALL.md`, section 1). **Non testés** : Angular 17.0 à 17.2, 18.0 et 18.1, 20 et plus, `angular-oauth2-oidc` 15 et 16, les hôtes **NgModule**, le mode **zoneless**, le **SSR**, Safari, Firefox, les lecteurs d'écran et les fournisseurs réels (Keycloak, Entra ID, Auth0).
- **Angle mort : `redirect_uri` non enregistré.** Le fournisseur affiche sa propre page d'erreur et l'utilisateur ne revient jamais dans l'application : le kit ne voit rien au retour (voir `CFG-REDIRECT` et la section 12, symptôme 2).
- **Une seule instance d'`OAuthService`** (un seul fournisseur d'identité par page). Elle est cherchée **une fois**, au démarrage, dans l'injecteur racine : après correction, rechargez la page.
- **Horodatages en UTC** (`AAAA-MM-JJ HH:MM:SSZ`) dans l'interface et les rapports ; attention à la comparaison avec vos logs en heure locale.
- **`configure()` n'émet aucun événement** : le kit surveille la bibliothèque pendant les 30 premières secondes pour détecter sa configuration. Si votre application la configure plus tard, relancez « Re-run discovery + JWKS » (onglet *Tools* ou *Config & discovery*).
- **Ce que le navigateur ne peut pas savoir** (rappelé dans *Findings*) : la validation interne de l'API (issuer, audience, JWKS et son cache, tolérance d'horloge), les URI et origines CORS enregistrées chez le fournisseur, la requête CORS `OPTIONS` (preflight), l'état de la session SSO, le contenu d'un token opaque, le réglage réel des cookies tiers.
- **Silent refresh** : l'iframe est une navigation de document, invisible pour tout intercepteur ; le kit en voit seulement la trace via Resource Timing.
- **Journaux de la bibliothèque** (`showDebugInformation`) non capturés. L'URL d'autorisation affichée est une prédiction.
- Deux champs **protégés** de la bibliothèque sont lus par prudence défensive (`_storage`, `automaticRefreshSubscription`) : en cas d'absence, le kit affiche « inconnu » au lieu d'échouer.
- **SSR** : le kit ne fait rien côté serveur (aucun accès à `window`, au stockage ou à `OAuthService`). L'interface n'existe que dans le navigateur.
- Un `<dialog>` modal ou un élément `popover` de votre page se place au-dessus du kit.
- Interface **en anglais** uniquement.
- Aucun jeton, mais le panneau affiche des données personnelles : à n'activer qu'en développement ou en recette (voir `INSTALL.md`, section 11).
- **Licence** : non définie à ce jour.

## 15. Contribuer : ajouter une règle, un panneau

Les fichiers cités sont relatifs à ce dossier. Les tests (`*.spec.ts`) et l'aide `testing/` ne sont **pas** dans le zip : ils vivent dans le dépôt source du kit, où l'on contribue.

### Ajouter une règle de diagnostic

**Sans toucher au kit** (dans votre application) :

```ts
import { provideOidcDebugKit, withRule, type DiagnosticRule } from './oidc-debug-kit';

const maRegle: DiagnosticRule = {
  id: 'APP-MON-CAS',
  category: 'app',
  severity: 'warning',
  evaluate: (snapshot) =>
    snapshot.tokens.access && snapshot.tokens.access.scopes.length === 0
      ? { ruleId: 'APP-MON-CAS', severity: 'warning', title: 'Access token sans aucun scope', hint: 'Demandez au moins un scope applicatif.' }
      : null,
};

provideOidcDebugKit({}, withRule(maRegle));
```

**Dans le kit** (règle intégrée) :

1. Choisissez le fichier de la famille dans `core/findings/rules/` : `config.rules.ts` (`DISC-*`, `CFG-*`), `callback.rules.ts` (`CB-*`), `token.rules.ts` (`TOK-*`), `session.rules.ts` (`REF-*`, `SESS-*`, `API-*`, `ENV-*`), `kit.rules.ts` (`KIT-*`).
2. Ajoutez une entrée au tableau exporté de ce fichier avec les aides de `core/findings/rules/helpers.ts` : `rule(id, category, severity, (snapshot) => ...)` et `finding(ruleId, severity, title, { detail, evidence, hint, confidence })`.
3. Si vous créez un **nouveau fichier**, enregistrez son tableau dans `BUILTIN_RULES` de `core/findings/findings-engine.ts`.
4. Contrat : la règle est **pure et synchrone** (même `DebugSnapshot`, même résultat ; le temps vient de `snapshot.now`, jamais de `Date.now()`), renvoie `null`, un finding ou un tableau de findings, et **ne devine pas** : sans donnée, elle se tait. Donnez des **preuves** (`evidence`) et un niveau de **confiance**.
5. Dans le dépôt source : ajoutez un test dans le `*.rules.spec.ts` de la famille, avec `makeSnapshot()` de `testing/snapshot-factory.ts` ; vérifiez le cas sain (aucun finding) et chaque cas fautif. Mettez à jour la section 11 de ce fichier.

Les modèles de données (`DebugSnapshot`, `Finding`, `DiagnosticRule`) sont dans `core/state/model.ts`.

### Ajouter un panneau

**Sans toucher au kit** :

```ts
provideOidcDebugKit({}, withPanel({
  id: 'mon-panneau',
  title: 'Mon panneau',
  order: 80,                       // les panneaux intégrés vont de 10 à 70
  load: () => import('./mon-panneau.component').then((m) => m.MonPanneauComponent),
}));
```

Le composant est **standalone** et en `ViewEncapsulation.ShadowDom` (un composant `Emulated` dans un parent Shadow DOM perd ses styles). Il peut injecter la façade `OidcDebugKit` (`snapshot()`) pour lire les données. Le cas d'un panneau statique est couvert par un test du dépôt source ; le rafraîchissement automatique d'un panneau dynamique personnalisé n'a pas été vérifié.

**Dans le kit** :

1. Créez `panels/<id>/<id>.panel.ts` : composant standalone, `ChangeDetectionStrategy.OnPush`, `ViewEncapsulation.ShadowDom`, `styles: [STYLES_BASE]` (de `ui/styles.ts`), qui lit `inject(KitRuntime)` (`store.snapshot()`, `findings()`).
2. Déclarez-le dans `BUILTIN_PANELS` de `panels/builtin-panels.ts` : `{ id, title, order, load: () => import('./<id>/<id>.panel').then(...), badge?: (snapshot, findings) => ... }`. Le chargement paresseux est obligatoire : le panneau n'est téléchargé qu'à la première ouverture.
3. Contraintes : aucun import hors de ce dossier (sauf `@angular/core`, `@angular/common`, `@angular/common/http`, `@angular/platform-browser`, `rxjs`, `angular-oauth2-oidc`) ; **seul** `core/oauth-resolve.ts` importe `angular-oauth2-oidc` ; tout `@Component` est en Shadow DOM. Le dépôt source vérifie ces trois points par un test sur le zip.
4. Aucune donnée sensible : un panneau lit le snapshot (qui ne contient jamais de token brut) ; tout ce qui sort (copie, export) passe par `core/redact/redactor.ts`.

### Versionner

`version.ts` est la source unique (`OIDC_DEBUG_KIT_VERSION`) ; la première entrée de `CHANGELOG.md` doit lui être égale (vérifié par un test). Changer `OidcDebugKitConfig` ou les contrats d'extension (`DiagnosticRule`, `DebugPanelDef`, `DebugProbe`) = version **majeure**.

Contrôles du dépôt source avant de publier un zip (dans `front/`) : `npm run kit:typecheck` (TypeScript du dépôt, templates compris), `npm run kit:typecheck:ts54` et `npm run kit:typecheck:ts52` (`tsc` 5.4 et 5.2 via `npx`, réseau la première fois : types du code seulement, ni templates ni exécution ; ils attrapent ce que TypeScript 5.5 tolère et que 5.2 à 5.4 refusent, comme l'erreur `TS2345`), puis `npm run kit:test`. Ces scripts ne sont pas dans le zip.
