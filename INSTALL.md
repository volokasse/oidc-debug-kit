# OIDC Debug Kit : guide d'installation

Ce guide vous mène d'un **projet Angular neuf** à un **panneau de diagnostic OAuth2 / OIDC qui fonctionne**, en une vingtaine de minutes. Il suppose que vous n'avez jamais vu le kit.

À la fin, vous aurez :

- un bouton flottant **OIDC Debug** dans votre application (en mode dev uniquement) ;
- un bandeau de synthèse (état de la session, expiration, erreurs) et 7 onglets (findings, tokens, configuration, événements, réseau, session, outils) ;
- la possibilité de copier un rapport masqué (aucun token) à coller dans un ticket.

Le kit n'envoie rien hors de votre navigateur et ne modifie aucun fichier de votre projet en dehors des deux lignes que vous ajoutez.

## Sommaire

1. Prérequis et versions
2. Créer un projet Angular neuf (si vous n'en avez pas)
3. Configurer `angular-oauth2-oidc` (exemple minimal)
4. Installer le kit : copier le dossier
5. Installer le kit : les 2 lignes
6. Variante : projet Angular à base de NgModule
7. Lancer et vérifier ce que vous devez voir
8. Vérifier l'installation avec `verify-install.mjs`
9. Checklist de première utilisation
10. Réglages utiles
11. Activer le kit dans un build non dev (recette)
12. Désinstaller
13. Dépannage

Pour la référence complète (options, panneaux, règles de diagnostic, confidentialité), voir `oidc-debug-kit/README.md`.

---

## 1. Prérequis et versions

| Élément | Exigé par le kit | Réellement testé |
|---|---|---|
| Angular | **17.0 ou plus** (composants standalone, signals, `@if` / `@for`) | **19.2**, **18.2** et **17.3** (vérifiés dans des applications neuves, voir ci-dessous) |
| `angular-oauth2-oidc` | **15 ou plus** | **19.0.0** (avec Angular 19.2), **18.0.0** (avec 18.2), **17.0.2** (avec 17.3) |
| `rxjs` | 7 ou plus | 7.8 (7.8.2 avec Angular 17.3) |
| TypeScript | 5.2 ou plus | 5.7.3 (Angular 19.2), 5.5.4 (18.2), 5.4.5 (17.3) ; types du code du kit aussi contrôlés en 5.4 et 5.2 |
| Node.js | celui que demande votre version d'Angular (pour Angular 19 : Node 20 LTS ou plus récent) | Node 24 |

> **Honnêteté sur les versions** : ce qui a réellement été vérifié, dans des **applications Angular neuves** créées avec ce guide, avec un **vrai login** et le panneau de diagnostic, en build de développement **et** de production.
>
> | Angular | CLI | TypeScript | `angular-oauth2-oidc` |
> |---|---|---|---|
> | 19.2.x | 19.2.27 | 5.7.3 | 19.0.0 |
> | 18.2.14 | 18.2.21 | 5.5.4 | 18.0.0 |
> | 17.3.12 | 17.3.17 | 5.4.5 | 17.0.2 (avec `rxjs` 7.8.2) |
>
> - **Angular 19.2** : en plus, tests automatisés et une recette d'environ 25 pannes diagnostiquées correctement, aucun token dans les exports, désinstallation propre (même empreinte du bundle qu'avant l'installation).
> - **Angular 18.2 et 17.3** : login réel, diagnostics et builds vérifiés par une recette dans une application neuve. Une erreur de compilation propre à TypeScript < 5.5 (`TS2345`) avait été trouvée avec Angular 17 puis corrigée.
> - **Avertissement de Node 24** : les CLI d'Angular 17 et 18 affichent un avertissement « version de Node non supportée » sous Node 24. Il n'a pas empêché les builds ni l'exécution vérifiés ; sur votre machine, préférez la version de Node que demande votre Angular.
> - **Contrôle de types TypeScript 5.2 et 5.4** : les scripts `kit:typecheck:ts52` et `kit:typecheck:ts54` du dépôt source du kit (hors zip) compilent le code TypeScript du kit avec ces versions. Ils ne vérifient ni les templates ni l'exécution.
> - **Non testés** : Angular 17.0 à 17.2, 18.0 et 18.1, 20 et plus, `angular-oauth2-oidc` 15 et 16, hôtes **NgModule**, mode **zoneless**, **SSR**, Safari et Firefox, lecteurs d'écran, fournisseurs réels (Keycloak, Entra ID, Auth0). Si vous essayez, dites-nous ce qui se passe.

Ce que le kit attend de votre application :

- `OAuthService` fourni dans l'**injecteur racine** : `provideOAuthClient()` (ou `OAuthModule.forRoot()`), avec `provideHttpClient()` ;
- **une seule** instance d'`OAuthService` (un seul fournisseur d'identité dans la page) ;
- les appels HTTP de votre application passent par `HttpClient` (sinon, voir l'option `patchFetchXhr` en section 10).

Le kit ne dépend d'aucune autre bibliothèque : seulement `@angular/core`, `@angular/common`, `rxjs` et `angular-oauth2-oidc`, que votre projet a déjà.

---

## 2. Créer un projet Angular neuf (si vous n'en avez pas)

Passez directement à la section 4 si vous avez déjà une application Angular qui utilise `angular-oauth2-oidc`.

**PowerShell ou bash** (les commandes sont identiques) :

```bash
npx @angular/cli@19 new mon-appli --style=css --routing=false --ssr=false --skip-git --skip-tests --defaults
cd mon-appli
npm install angular-oauth2-oidc@19
```

- Pour essayer une autre version vérifiée, remplacez `@19` par `@18` ou `@17` dans les deux commandes (Angular 18.2 avec `angular-oauth2-oidc@18`, 17.3 avec `angular-oauth2-oidc@17`).
- `--ssr=false` : projet sans rendu côté serveur (le plus simple pour un premier essai ; voir la section 13 pour le SSR).
- `--skip-tests` : ne génère pas de fichiers de test (le kit n'en a pas besoin).
- Le projet généré est **standalone** (pas de NgModule). Pour un projet NgModule, voir la section 6.

Vérifiez que le projet compile avant d'y toucher :

```bash
npx ng build
```

---

## 3. Configurer `angular-oauth2-oidc` (exemple minimal)

Cette section crée une configuration OAuth minimale pour avoir quelque chose à diagnostiquer. Si votre application est déjà configurée, ignorez-la.

Vous avez besoin, chez votre fournisseur d'identité (Keycloak, Entra ID, Auth0, Okta, Cognito...) :

- d'un **client public** (« SPA ») utilisant le flux **Authorization Code + PKCE** ;
- de l'URL de l'application enregistrée comme **redirect URI** : `http://localhost:<port>/`, où `<port>` est le port affiché par `ng serve` ;
- de la même origine autorisée pour **CORS** (« Web origins » chez Keycloak, « Allowed Web Origins » chez Auth0...).

Dans cet exemple, les valeurs sont **fictives** : remplacez `issuer`, `clientId` et l'URL de l'API par les vôtres.

### 3.1 `src/app/app.config.ts` (remplacez tout le fichier)

```ts
import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { provideOAuthClient } from 'angular-oauth2-oidc';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),

    // HttpClient. `withInterceptorsFromDi()` est nécessaire pour que la bibliothèque ajoute elle-même
    // l'en-tête Authorization aux URLs listées dans `allowedUrls` ci-dessous.
    provideHttpClient(withInterceptorsFromDi()),

    // OAuthService + ses dépendances, dans l'injecteur racine.
    provideOAuthClient({
      resourceServer: {
        allowedUrls: ['https://api.example.com'],
        sendAccessToken: true,
      },
    }),
  ],
};
```

### 3.2 `src/app/app.component.ts` (remplacez tout le fichier)

```ts
import { Component, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { AuthConfig, OAuthService } from 'angular-oauth2-oidc';

const authConfig: AuthConfig = {
  issuer: 'https://idp.example.com/realms/demo', // l'URL de votre fournisseur (sans /.well-known/...)
  clientId: 'my-spa',                            // le client public enregistré chez lui
  redirectUri: window.location.origin + '/',     // doit être enregistrée à l'identique
  responseType: 'code',                          // Authorization Code + PKCE
  scope: 'openid profile email offline_access',
  showDebugInformation: true,
};

@Component({
  selector: 'app-root',
  standalone: true, // indispensable en Angular 17 et 18 (par défaut : NgModule) ; redondant, donc inoffensif, en 19 et plus
  template: `
    <h1>Mon application</h1>
    <button type="button" (click)="login()">Se connecter</button>
    <button type="button" (click)="logout()">Se déconnecter</button>
    <button type="button" (click)="callApi()">Appeler l'API</button>
    <pre>{{ result }}</pre>
  `,
})
export class AppComponent {
  private readonly oauth = inject(OAuthService);
  private readonly http = inject(HttpClient);
  protected result = '';

  constructor() {
    this.oauth.configure(authConfig);
    // Charge le discovery document, puis traite le retour du fournisseur (?code=...) s'il y en a un.
    void this.oauth.loadDiscoveryDocumentAndTryLogin().then(() => {
      // Renouvelle l'access token tout seul (à 75 % de sa durée de vie). À appeler à CHAQUE chargement de page :
      // sans cet appel, le kit affiche l'avertissement REF-NOT-ARMED quelques secondes après un login (section 7).
      this.oauth.setupAutomaticSilentRefresh();
    });
  }

  protected login(): void {
    this.oauth.initCodeFlow();
  }

  protected logout(): void {
    this.oauth.logOut();
  }

  protected callApi(): void {
    this.http.get('https://api.example.com/me').subscribe({
      next: (body) => (this.result = JSON.stringify(body, null, 2)),
      error: (error) => (this.result = `Erreur HTTP ${error.status}`),
    });
  }
}
```

> Pour Angular 20 et plus, les fichiers générés s'appellent `app.ts` et la classe `App` : adaptez les noms.
>
> **Fichiers devenus inutiles** : avec les options de la section 2 (`--skip-tests`, `--routing=false`), il n'y a ni `app.component.spec.ts` ni `app.routes.ts`. Seuls restent le gabarit généré `app.component.html` (le composant ci-dessus a son propre gabarit en ligne) et un `app.component.css` vide : ils ne sont plus utilisés et restent sans effet sur le build ; vous pouvez les supprimer. Si vous avez créé le projet avec d'autres options, `app.component.spec.ts` et `app.routes.ts` peuvent exister aussi : supprimez-les, ou adaptez le `.spec.ts` si vous lancez `ng test`.
>
> **Angular 17 et 18 : `standalone: true`** (par défaut `false` avant Angular 19). Tout composant, directive ou pipe que vous écrivez ou adaptez doit déclarer `standalone: true`, sinon le compilateur le traite comme un composant de NgModule. C'est déjà fait dans l'exemple ci-dessus ; sans effet en Angular 19 et plus.

Vérifiez que tout compile encore :

```bash
npx ng build
```

---

## 4. Installer le kit : copier le dossier

Le fichier servi s'appelle `oidc-debug-kit.zip` (URL stable `.../downloads/oidc-debug-kit.zip`). Un **navigateur** l'enregistre sous `oidc-debug-kit-<version>.zip` (en-tête `Content-Disposition`, ou attribut `download` du bouton) ; avec **curl**, `Invoke-WebRequest` ou « Enregistrer le lien sous... », le nom reste `oidc-debug-kit.zip`. Pour choisir le nom vous-même :

```powershell
Invoke-WebRequest -Uri <URL-du-site>/downloads/oidc-debug-kit.zip -OutFile .\oidc-debug-kit.zip
```

```bash
curl -fSL -o oidc-debug-kit.zip <URL-du-site>/downloads/oidc-debug-kit.zip
```

Le zip contient :

```text
oidc-debug-kit/        <- le kit (à copier dans votre projet)
INSTALL.md             <- ce guide
CHANGELOG.md
verify-install.mjs     <- vérification optionnelle (section 8)
```

Dans les commandes ci-dessous, `<zip>` est le nom de votre fichier (`oidc-debug-kit.zip` ou `oidc-debug-kit-<version>.zip`, par exemple `oidc-debug-kit-1.1.0.zip`). Placez-vous **à la racine de votre projet**, avec le zip dans le dossier courant.

### PowerShell (Windows)

```powershell
Expand-Archive -Path .\<zip> -DestinationPath .\kit-tmp
Copy-Item -Recurse .\kit-tmp\oidc-debug-kit .\src\app\oidc-debug-kit
```

### bash (macOS, Linux, Git Bash)

```bash
unzip -q <zip> -d kit-tmp
cp -r kit-tmp/oidc-debug-kit src/app/oidc-debug-kit
```

Résultat attendu : le fichier `src/app/oidc-debug-kit/index.ts` existe.

Le dossier est **autonome** : vous pouvez le placer ailleurs que dans `src/app/` (par exemple `src/app/tools/oidc-debug-kit/`), à condition d'adapter le chemin d'import de la section 5. Ne modifiez pas son contenu.

Gardez `kit-tmp` pour la section 8 (il contient `verify-install.mjs`) ; supprimez-le ensuite.

> **ESLint** : si vos règles de lint gênent sur du code qui n'est pas le vôtre, excluez `src/app/oidc-debug-kit/**` de votre configuration ESLint. Le kit n'impose aucun préfixe de sélecteur : ses composants commencent par `odk-` ou `oidc-debug-`.

---

## 5. Installer le kit : les 2 lignes

Il y a **deux ajouts**, tous deux dans `src/app/app.config.ts` (avec le chemin d'import, c'est trois lignes de code utiles) :

1. `oidcDebugInterceptor` dans `withInterceptors([...])`, **en dernier** de la liste ;
2. `provideOidcDebugKit({...})` dans les providers.

Voici `app.config.ts` complété (les lignes ajoutées sont marquées `// KIT`) :

```ts
import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient, withInterceptors, withInterceptorsFromDi } from '@angular/common/http';
import { provideOAuthClient } from 'angular-oauth2-oidc';
import { oidcDebugInterceptor, provideOidcDebugKit } from './oidc-debug-kit'; // KIT : import

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),

    provideHttpClient(
      withInterceptorsFromDi(),
      // KIT (ligne 1) : EN DERNIER, pour voir l'en-tête Authorization réellement envoyé.
      withInterceptors([/* vos intercepteurs fonctionnels ici, */ oidcDebugInterceptor]),
    ),

    provideOAuthClient({
      resourceServer: {
        allowedUrls: ['https://api.example.com'],
        sendAccessToken: true,
      },
    }),

    // KIT (ligne 2) : actif en mode dev d'Angular ; dans un build de production il ne fait rien.
    provideOidcDebugKit({
      apiUrlPatterns: ['https://api.example.com'], // URLs de VOTRE API
      rolesClaimPath: 'roles',                      // 'realm_access.roles' pour Keycloak
      expectedAudience: 'my-api',                   // l'audience que votre API attend dans l'access token
    }),
  ],
};
```

### Pourquoi « en dernier » ?

L'intercepteur du kit **observe** seulement : il ne modifie ni la requête, ni la réponse. Pour voir l'en-tête `Authorization` tel qu'il part vraiment (avec ou sans Bearer, avec quel token), il doit passer **après** tous les intercepteurs qui l'ajoutent.

- Si vous utilisez `withInterceptorsFromDi()` (intercepteurs à base de classes, dont celui d'`angular-oauth2-oidc`), mettez-le **avant** `withInterceptors([... oidcDebugInterceptor])` comme ci-dessus : Angular exécute les fonctionnalités de `provideHttpClient(...)` dans l'ordre où vous les listez.
- Si votre `provideHttpClient(...)` est ailleurs que dans `app.config.ts`, mettez l'intercepteur là où il se trouve.
- Si vous **oubliez** l'intercepteur, le kit ne reste pas muet : la règle `KIT-INTERCEPTOR` (« Interceptor not registered ») s'affiche (voir la section 13).

### Les 3 options à renseigner en priorité

Toutes les options sont facultatives (`provideOidcDebugKit()` seul est valide), mais ces trois-là rendent le diagnostic précis :

| Option | Sans elle |
|---|---|
| `apiUrlPatterns` : préfixes ou `RegExp` des URLs de votre API | Les appels à votre API sont reconnus seulement s'ils portent un en-tête `Authorization` ; les règles `API-*` sont moins fiables. |
| `expectedAudience` : audience(s) que votre API attend | `TOK-AUD` ne peut pas juger l'access token (il signale seulement les audiences « par défaut » suspectes). |
| `rolesClaimPath` : chemin du claim des rôles | Le chemin par défaut est `roles`. Si vos rôles sont ailleurs, `TOK-ROLES` vous propose les chemins candidats trouvés dans le token. |

La liste complète des options est dans `oidc-debug-kit/README.md`.

---

## 6. Variante : projet Angular à base de NgModule

> **Non testé** : cette variante repose sur la lecture du code et sur le fait qu'Angular accepte les `EnvironmentProviders` dans `NgModule.providers`. Aucun projet NgModule n'a été essayé.

`provideOidcDebugKit(...)` renvoie des `EnvironmentProviders` : on les place dans le tableau `providers` de l'`AppModule` racine. L'intercepteur fonctionnel se déclare avec `provideHttpClient(withInterceptors([...]))` dans le même tableau (à la place de `HttpClientModule`).

```ts
// src/app/app.module.ts (extrait)
import { NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { provideHttpClient, withInterceptors, withInterceptorsFromDi } from '@angular/common/http';
import { OAuthModule } from 'angular-oauth2-oidc';
import { oidcDebugInterceptor, provideOidcDebugKit } from './oidc-debug-kit';

@NgModule({
  declarations: [AppComponent],
  imports: [
    BrowserModule,
    OAuthModule.forRoot({ resourceServer: { allowedUrls: ['https://api.example.com'], sendAccessToken: true } }),
  ],
  providers: [
    provideHttpClient(withInterceptorsFromDi(), withInterceptors([oidcDebugInterceptor])), // KIT (ligne 1)
    provideOidcDebugKit({ apiUrlPatterns: ['https://api.example.com'] }),                 // KIT (ligne 2)
  ],
  bootstrap: [AppComponent],
})
export class AppModule {}
```

Points d'attention :

- **N'importez pas aussi `HttpClientModule`** : deux déclarations de `HttpClient` donnent deux chaînes d'intercepteurs ; le kit ne verrait qu'une partie du trafic (voir « double HttpClient » en section 13).
- `OAuthModule.forRoot()` et `provideOAuthClient()` sont équivalents pour le kit : il lui suffit que `OAuthService` soit disponible dans l'injecteur racine.
- Le kit lui-même est écrit en composants standalone : il n'y a **aucun module du kit** à importer.

---

## 7. Lancer et vérifier ce que vous devez voir

```bash
npx ng serve
```

> **Page blanche avec `NG0203` dans la console ?** Sur un projet neuf sous Windows, `ng serve` peut afficher une page **blanche** : le pré-empaquetage des dépendances (Vite) charge deux copies de `@angular/core`. Ce n'est **pas** le kit : cela arrive aussi **sans** lui. Relancez avec `npx ng serve --prebundle=false` (voir aussi la section 13).

Ouvrez l'URL affichée par `ng serve`. Le mode dev est le défaut de `ng serve` : c'est ce qui active le kit.

**Ce que vous devez voir immédiatement** :

1. Un **bouton rond « OIDC Debug »** en bas à droite de la page. Un petit compteur apparaît à côté quand il y a des erreurs ou des avertissements.
2. En cliquant dessus (ou avec le raccourci **`Alt+Shift+O`**), une fenêtre s'ouvre avec :
   - en haut, le **bandeau de synthèse** : état de la session (`ANONYMOUS`, `LOGGED IN`, `EXPIRING`, `EXPIRED` ou `REFRESH FAILED`), temps avant expiration, nombre d'erreurs et d'avertissements, les 3 principaux problèmes, le dernier appel OAuth et le dernier appel API ;
   - **7 onglets** : *Findings*, *Tokens*, *Config & discovery*, *Events*, *Network*, *Session*, *Tools* ;
   - en pied de fenêtre : « OIDC Debug Kit v&lt;version&gt; ».
3. `Esc` (focus dans la fenêtre ou sur le bouton) ferme la fenêtre ; fermée au clavier, elle rend le focus au bouton.

**Avec l'exemple fictif de la section 3** (le fournisseur `idp.example.com` n'existe pas), le bandeau indique `ANONYMOUS`, et l'onglet *Findings* liste (constaté sur un projet Angular 19.2 neuf, avec ce guide) :

- **`DISC-FETCH` « Discovery document unreachable »** (erreur) : normal, le kit a tenté de lire le discovery document et vous explique pourquoi il a échoué ;
- **`CFG-GUARDS-OFF` « No ID token signature validation in the browser (library default) »** (information) : `provideOAuthClient()` installe par défaut un `NullValidationHandler`, c'est-à-dire que la signature de l'ID token n'est pas vérifiée dans le navigateur (normal avec le flux code : le finding ne compte pas dans le badge) ;
- deux autres informations : `SESS-STORAGE` (où sont les tokens) et `TOK-NONE` (pas de token : vous n'êtes pas connecté).

Le compteur du bouton compte **seulement les erreurs et les avertissements**, jamais les informations : ici il affiche **1** (le seul `DISC-FETCH`). Quand il n'y a ni erreur ni avertissement, le compteur disparaît.

**Avec un vrai fournisseur correctement configuré** (l'onglet *Config & discovery* montre alors `ok` pour le discovery et pour le JWKS), un login réussi avec l'exemple de la section 3 donne **0 erreur et 0 avertissement** : il ne reste que deux informations, `CFG-GUARDS-OFF` (pas de vérification de la signature de l'ID token dans le navigateur, voir ci-dessus) et `SESS-STORAGE`.

> **Si vous retirez `setupAutomaticSilentRefresh()`** de l'exemple, un login réel affiche, environ 5 secondes après le démarrage du kit, l'avertissement **`REF-NOT-ARMED`** (« No automatic refresh is armed ») : rien ne renouvellera l'access token, la session s'arrêtera à son expiration. Le kit ne le signale que s'il existe un moyen de renouveler (un refresh token reçu, ou le silent refresh configuré) et si votre version de la bibliothèque a cette méthode. Si vous renouvelez volontairement à la main, ignorez-le.

> **Raccourci `Alt+Shift+O`** : il repose sur la touche **physique** `O` (`event.code`), donc il marche aussi sur un clavier AZERTY. `AltGr` (= `Ctrl+Alt` sous Windows) ne le déclenche pas. Sous Windows, `Alt+Shift` sert aussi à changer de langue de saisie quand plusieurs claviers sont installés : si le raccourci ne réagit pas, utilisez le bouton, ou changez-le (`shortcut: 'Alt+Shift+K'`, ou `shortcut: null` pour le supprimer).

Vérifiez aussi que le build de production reste propre :

```bash
npx ng build
```

Le build ne doit signaler aucune erreur ni aucun avertissement venant de `oidc-debug-kit/`.

---

## 8. Vérifier l'installation avec `verify-install.mjs`

Optionnel, mais pratique : un script **en lecture seule**, **sans dépendance**, qui contrôle le projet. Il est dans le zip, à côté de ce guide.

```bash
node kit-tmp/verify-install.mjs .
```

Le premier argument est la **racine de votre projet** (le dossier qui contient `package.json`). Sans argument, le dossier courant est utilisé.

PowerShell : la même commande fonctionne telle quelle (`node .\kit-tmp\verify-install.mjs .`).

Ce qu'il contrôle :

| Contrôle | Détail |
|---|---|
| Angular | `@angular/core` dans `package.json`, version majeure 17 ou plus (sinon `FAIL`). Il lit la version **installée** (`node_modules/@angular/core`) et, à défaut, celle de `package.json`, puis la classe : 19.2 « verified (the reference version) » ; 18.2 et 17.3 « verified by a fresh-app acceptance (login + diagnostics) » ; toute autre version « untested (verified: 19.2; 18.2 and 17.3 by fresh-app acceptance; 17.0-17.2, 18.0-18.1 and 20+ untested) ». « Untested » n'est pas un échec (code de sortie 0). |
| `angular-oauth2-oidc` | présent dans `package.json`, version majeure 15 ou plus. |
| Le dossier du kit | un `oidc-debug-kit/version.ts` quelque part sous `src/` ; affiche la version trouvée. |
| Les deux lignes | le texte `provideOidcDebugKit(` et le mot `oidcDebugInterceptor` apparaissent dans vos fichiers `.ts` (hors dossier du kit et hors `*.spec.ts`). |

Exemple de sortie réussie :

```text
ok    Angular 19.2.27 (installed): verified (the reference version)
ok    angular-oauth2-oidc 19
ok    kit 1.1.0 found at <...>/src/app/oidc-debug-kit/version.ts
```

Chaque problème apparaît sur une ligne `FAIL  ...` (sur la sortie d'erreur) et le code de sortie vaut **1** ; il vaut **0** quand tout est bon. Si le projet n'a pas de `package.json`, le script le dit (`No package.json in ...`) et sort avec le code 1.

Limites : il vérifie la **présence** des deux lignes, pas leur **emplacement** (l'intercepteur en dernier, le fournisseur dans l'injecteur racine). Pour cela, regardez le résultat à l'écran (section 7).

Vous pouvez maintenant supprimer `kit-tmp` :

```powershell
Remove-Item -Recurse -Force .\kit-tmp
```

```bash
rm -rf kit-tmp
```

---

## 9. Checklist de première utilisation

Avec un vrai fournisseur d'identité configuré :

1. **Ouvrez le panneau** (bouton ou `Alt+Shift+O`). Avant tout login, l'état est `ANONYMOUS`.
2. Onglet **Config & discovery** : la configuration de `OAuthService` est lue (les secrets ne sont jamais copiés) ; le discovery document et le JWKS ont le statut `ok` ; le tableau de comparaison ne montre aucune ligne `differs`. Sinon, l'onglet *Findings* explique pourquoi (`DISC-*`, `CFG-*`).
3. **Connectez-vous** (votre bouton de login). La page est rechargée plusieurs fois pendant un login OAuth : la chronologie du kit survit à ces rechargements (elle est conservée dans le `sessionStorage`, masquée, jamais de token).
4. Onglet **Events** : vous devez voir, dans l'ordre, des événements comme `discovery_document_loaded` puis `token_received`, y compris ceux émis **avant** le démarrage d'Angular (le kit démarre tôt et les rejoue avec leur heure réelle).
5. Onglet **Tokens** : l'access token et l'ID token sont décodés (en-tête et claims). Vérifiez `iss`, `aud`, `exp`, `scope` et vos rôles (au chemin `rolesClaimPath`). La signature n'est jamais affichée.
6. Appelez votre API (votre bouton « Appeler l'API »). Onglet **Network** : l'appel apparaît avec son statut, sa durée et la forme de l'en-tête `Authorization` (colonne *Authorization* : par exemple « Bearer · access token », soit le schéma et le token concerné ; la longueur du token est dans l'onglet *Tokens*). En cas de 401 ou 403, l'onglet *Findings* contient `API-401` ou `API-403`. `API-ID-ACCEPTED` signale une API qui accepte l'ID token, et `API-401-RECOVERY` une application qui ne réagit pas à un 401 (voir `oidc-debug-kit/README.md`, section 11).
7. Onglet **Findings** : zéro erreur (✖) et zéro avertissement (▲) est l'objectif ; les informations (ℹ) ne comptent pas. Un login sain avec le refresh automatique armé n'affiche que des informations. Si `REF-NOT-ARMED` apparaît, `setupAutomaticSilentRefresh()` n'est pas appelé (section 3.2). Chaque finding donne la cause probable et une piste de correction (`Fix / next step`).
8. Onglet **Tools** : « Copy report (Markdown) » produit un rapport **masqué** à coller dans un ticket.

Si l'onglet *Network* est vide alors que votre application appelle l'API, passez à la section 13 (`KIT-INTERCEPTOR`).

---

## 10. Réglages utiles

Tout se passe dans `provideOidcDebugKit({ ... })`. Les plus utiles (la table complète est dans `oidc-debug-kit/README.md`) :

| Option | Effet |
|---|---|
| `enabled: true` | Force l'activation même hors mode dev (voir section 11). `enabled: false` coupe tout. |
| `autoMount: false` | Pas de bouton flottant : vous placez `<oidc-debug-panel />` dans une de vos pages (voir `README.md` du kit). |
| `patchFetchXhr: true` | Observe aussi les appels `fetch` et `XMLHttpRequest` bruts (axios, bibliothèques tierces). **Désactivé par défaut** : il enveloppe deux fonctions globales du navigateur (restituées à la destruction). |
| `redact: 'relaxed'` | Les données personnelles des claims (e-mail, nom...) sont **incluses** dans le rapport exporté. Par défaut (`'strict'`) elles sont masquées. Les tokens ne sont **jamais** exportés, quelle que soit la valeur. |
| `position` | `'bottom-right'` (défaut), `'bottom-left'`, `'top-right'`, `'top-left'`. |
| `shortcut` | `'Alt+Shift+O'` par défaut (touche physique `O`, voir section 7) ; `null` pour le supprimer. |
| `theme` | `'auto'` (suit le thème du système), `'light'`, `'dark'`. |
| `oauthService: () => ...` | Si votre `OAuthService` est dans un wrapper maison (voir `KIT-OAUTH-NOT-FOUND`, section 13). |

---

## 11. Activer le kit dans un build non dev (recette)

Par défaut, le kit n'est actif que si `isDevMode()` d'Angular est vrai (donc avec `ng serve`). **Un build de production sans `enabled` ne fait strictement rien** : aucun démarrage, aucune injection d'`OAuthService`, aucun élément ajouté à la page, et le code lourd du kit n'est jamais téléchargé.

Pour diagnostiquer un environnement de **recette** ou de pré-production construit en mode production, activez-le explicitement :

```ts
provideOidcDebugKit({
  enabled: true, // à retirer avant la vraie production
  apiUrlPatterns: ['https://api.example.com'],
})
```

> **AVERTISSEMENT DE SÉCURITÉ**
>
> - Avec `enabled: true`, le panneau est présent pour **tous** les utilisateurs de cet environnement : il décode leurs tokens à l'écran, peut afficher un token brut pendant 30 secondes après confirmation, et propose des actions sur la session (forcer un refresh, vider le stockage OAuth).
> - **N'activez jamais le kit en production réelle.** Conditionnez `enabled` à un environnement précis (par exemple une variable de build de votre fichier d'environnement), et ne le publiez pas par erreur.
> - Les rapports exportés sont masqués (aucun token, refresh token, `code`, `state` ni vérificateur PKCE), mais le panneau lui-même affiche les claims décodés, dont les données personnelles.
> - Il n'y a **pas** de drapeau d'activation à l'exécution (pas de `?debug=1`) : l'activation se décide au build, dans le code.

---

## 12. Désinstaller

Le kit ne touche à aucun autre fichier (ni `angular.json`, ni styles, ni polyfills, ni `index.html`) : le retirer est symétrique.

1. Supprimez le dossier `src/app/oidc-debug-kit/` :

   ```powershell
   Remove-Item -Recurse -Force .\src\app\oidc-debug-kit
   ```

   ```bash
   rm -rf src/app/oidc-debug-kit
   ```

2. Dans `app.config.ts` (ou `AppModule`), supprimez :
   - la ligne d'import `import { oidcDebugInterceptor, provideOidcDebugKit } from './oidc-debug-kit';`
   - `oidcDebugInterceptor` de la liste de `withInterceptors([...])` (si la liste devient vide, retirez `withInterceptors`) ;
   - l'appel `provideOidcDebugKit({...})`.
3. Si vous avez utilisé `<oidc-debug-panel />` dans un template, retirez-le (et son import).
4. Vérifiez : `npx ng build` doit passer.

Le navigateur peut garder quelques clés du kit : `oidc-debug-kit:events:v1` et `oidc-debug-kit:codes:v1` (`sessionStorage`), `oidc-debug-kit:wasLoggedIn` et `oidc-debug-kit:ui` (`localStorage`). Elles sont inoffensives (aucun token ni code, seulement des empreintes) ; videz le stockage du site pour les effacer. Une fois le kit retiré, le build doit redonner exactement le même résultat qu'avant son installation (constaté par la recette : même empreinte du bundle).

---

## 13. Dépannage

| Symptôme | Cause probable | Que faire |
|---|---|---|
| **Le bouton « OIDC Debug » n'apparaît pas** | (a) Build de production sans `enabled: true` ; (b) `provideOidcDebugKit` n'est pas dans les providers **racine** (par exemple placé dans les providers d'une route paresseuse) ; (c) `enabled: false` ; (d) `autoMount: false` ; (e) l'application est rendue côté serveur seulement (le kit ne monte rien sur le serveur) ; (f) un `<dialog>` modal ou un popover de votre page recouvre le kit. | Ouvrez les outils de développement et cherchez l'élément `<oidc-debug-root>` : s'il existe, le kit est monté (cas f ou CSS) ; sinon, vérifiez (a) à (d). `ng serve` est en mode dev ; `ng build` (production) ne l'est pas. |
| **`KIT-INTERCEPTOR` « Interceptor not registered »** (aussi un message dans l'onglet *Network*) | `oidcDebugInterceptor` n'est pas dans `withInterceptors([...])`, ou votre application appelle l'API sans `HttpClient`. Le kit le détecte après quelques secondes (4 s par défaut) quand la bibliothèque a déjà fait des appels HTTP, ou quand le navigateur voit des requêtes `fetch` / XHR vers votre fournisseur ou votre API sans qu'aucun appel `HttpClient` n'ait été vu. | Ajoutez l'intercepteur **en dernier** (section 5). Pour des appels `fetch` / axios bruts, ajoutez `patchFetchXhr: true` (le message devient alors une simple information : « traffic seen only through the fetch/XHR patch »). |
| **`KIT-OAUTH-NOT-FOUND` « The kit cannot find your OAuthService »** | `OAuthService` n'est pas fourni dans l'injecteur racine (module chargé paresseusement, `provideOAuthClient()` placé dans une route), ou `provideHttpClient()` manque (l'erreur d'injection est affichée dans le détail), ou vous utilisez un wrapper. Le kit cherche `OAuthService` une seule fois, au démarrage. | Fournissez `OAuthService` à la racine, puis **rechargez la page**. Avec un wrapper : `provideOidcDebugKit({ oauthService: () => inject(MonAuthService).oauthService })` (la fonction est appelée dans un contexte d'injection). |
| **`DISC-FETCH` « Discovery document unreachable »**, console : « blocked by CORS policy » | Le fournisseur ne renvoie pas `Access-Control-Allow-Origin` pour l'origine de votre application sur `/.well-known/openid-configuration`. Le détail du finding précise s'il s'agit de CORS (le serveur répond à une requête `no-cors`) ou d'un problème réseau (DNS, connexion refusée, mixed content, CSP `connect-src`). | Autorisez l'origine de l'application côté fournisseur (« Web origins » / « Allowed Web Origins » / « Trusted Origins »). Vérifiez aussi le chemin de l'`issuer` (Keycloak : `/realms/<realm>` ; Entra ID : `/<tenant>/v2.0`). |
| **Le discovery est `ok` mais `DISC-ISSUER` ou `DISC-HOST` s'affiche** | L'`issuer` configuré diffère de celui du document (slash final, `http` / `https`, `localhost` / `127.0.0.1`), ou des endpoints ne sont pas sous l'`issuer` (cas d'Entra ID, Cognito, Google). | Le finding donne la différence caractère par caractère. Copiez l'`issuer` du discovery. Ne désactivez pas `strictDiscoveryDocumentValidation` sans comprendre pourquoi. |
| **Onglet *Network* vide, `Authorization` toujours « none »** | Intercepteur absent (voir `KIT-INTERCEPTOR`), ou l'intercepteur du kit n'est **pas le dernier** et un intercepteur placé après lui ajoute le Bearer. | Mettez `oidcDebugInterceptor` en dernier. |
| **Une partie des appels HTTP manque (**double `HttpClient`**)** | Deux `HttpClient` coexistent : `HttpClientModule` importé dans un module **en plus** de `provideHttpClient(...)`, ou un `provideHttpClient(...)` dans une route paresseuse. Chaque instance a sa propre chaîne d'intercepteurs. | Gardez un seul `provideHttpClient(...)` racine. Sinon ajoutez `oidcDebugInterceptor` à chaque chaîne (ou `patchFetchXhr: true`). |
| **Les appels axios / `fetch` ne sont pas listés** | Ils ne passent pas par `HttpClient`. | `patchFetchXhr: true`. Précautions : le patch enveloppe `window.fetch` et `XMLHttpRequest` ; il peut cohabiter mal avec d'autres bibliothèques qui les enveloppent aussi (monitoring d'erreurs, mocks). Voir le `README.md` du kit. |
| **L'onglet *Tokens* dit « No token » alors que vous êtes connecté** | L'application stocke les tokens ailleurs que dans le stockage de `OAuthService` (autre bibliothèque), ou la session a été perdue (voir `SESS-LOST`). | Vérifiez l'onglet *Session* (stockage utilisé et clés présentes). |
| **SSR : erreur « window is not defined », page vide ou différence d'hydratation** | Le kit est conçu pour ne rien faire côté serveur (il teste la plateforme avant d'accéder à `window`, au stockage ou à `OAuthService`) et il charge son interface seulement dans le navigateur. Les erreurs de ce type viennent plus probablement de l'application (code OAuth exécuté côté serveur). Si vous utilisez `<oidc-debug-panel />` dans une page rendue côté serveur, le contenu diffère entre serveur (« inactive ») et navigateur. | Gardez la configuration OAuth dans le navigateur uniquement. Pour `<oidc-debug-panel />`, ajoutez par précaution l'attribut `ngSkipHydration` à la balise. Le montage automatique (`autoMount` par défaut) ajoute déjà `ngSkipHydration` à son élément. **Le SSR avec un projet neuf n'a pas encore été essayé** avec ce guide. |
| **La fenêtre est mal stylée, ou le kit est invisible malgré `<oidc-debug-root>` présent** (ShadowDom / CSP) | Le kit utilise le **Shadow DOM** partout : les CSS globales de votre application ne s'y appliquent pas (voulu), et les siennes ne fuient pas chez vous. Une politique CSP stricte sans `'unsafe-inline'` pour les styles bloque les styles que le Shadow DOM injecte ; le kit n'utilise ni `eval` ni script inline ni ressource externe. Un `<dialog>` modal ou un élément `popover` de la page passe **au-dessus** de tout le reste, kit compris. | Si vous avez une CSP stricte, configurez le nonce d'Angular (`CSP_NONCE` / `ngCspNonce`) et autorisez ce nonce pour `style-src` ; assurez-vous aussi que `connect-src` autorise votre fournisseur (le kit y fait lui-même des `GET` : discovery document et JWKS). Fermez le dialog modal, ou utilisez `<oidc-debug-panel />` dans une page. |
| **Le raccourci `Alt+Shift+O` ne fait rien** | Sous Windows, `Alt+Shift` change de langue de saisie ; `AltGr` ne le déclenche pas (c'est `Ctrl+Alt`) ; ou une extension / votre application intercepte la combinaison. | Utilisez le bouton, ou `shortcut: 'Alt+Shift+K'`, ou `shortcut: null`. |
| **Erreur `NG0203` (« The `EnvironmentInjector` token injection failed ») dans la console, application blanche, avec `ng serve`** (voir l'encadré de la section 7) | Ce n'est pas le kit : l'erreur est apparue aussi sur un projet **vierge, sans le kit**, avec Angular 19.2 (CLI 19.2.27, Node 24.15, Windows) et reproduite avec Angular 17.3 (avec `--prebundle=false`, l'application démarre dans les deux cas) ; Angular 18.2 n'a pas été vérifié sur ce point. C'est le pré-empaquetage des dépendances du serveur de développement (Vite) qui charge deux copies de `@angular/core`. | Lancez `npx ng serve --prebundle=false` (contournement vérifié), ou redémarrez `ng serve` après avoir supprimé le cache `.angular/cache`. |
| **Erreurs TypeScript de compilation dans `oidc-debug-kit/`** | Version d'Angular ou de TypeScript hors de la plage (Angular < 17, TypeScript < 5.2), ou fichiers du kit modifiés / incomplets. | Relancez `node kit-tmp/verify-install.mjs .`, recopiez le dossier depuis le zip d'origine. Si une version « non testée » de la section 1 pose problème : notez la version d'Angular, de TypeScript et le message. |
| **`REF-NOT-ARMED` « No automatic refresh is armed » après un login** | `setupAutomaticSilentRefresh()` n'a jamais été appelé sur ce chargement de page (la souscription n'est pas conservée d'un chargement à l'autre), ou le refresh automatique a été arrêté (`stopAutomaticRefresh()`). | Appelez `oauthService.setupAutomaticSilentRefresh()` après `loadDiscoveryDocumentAndTryLogin()`, à **chaque** chargement de page (section 3.2), pas seulement au retour du fournisseur. |
| **Rien ne se passe après le login (`CFG-NO-DISCOVERY`)** | Le discovery document n'a jamais été chargé : le login attend en silence. | Appelez `loadDiscoveryDocument()` (ou `loadDiscoveryDocumentAndTryLogin()`) et attendez sa fin avant d'appeler `initCodeFlow()`. |
| **Retour du fournisseur puis déconnecté, sans erreur** | `state`, nonce ou vérificateur PKCE perdus (autre origine entre départ et retour : `localhost` / `127.0.0.1`, `www`, `http` / `https`), ou échange du code refusé. | Onglet *Findings* : `CB-STATE-MISSING`, `CB-STATE-MISMATCH`, `CB-PKCE-MISSING`, `CB-TOKEN-ERROR`. La chronologie (*Events*) survit au rechargement. |

Besoin d'un diagnostic partagé ? Onglet **Tools** : copiez le rapport (Markdown ou JSON), il est masqué.
